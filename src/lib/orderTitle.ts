import type { ItemRecord, OrderRecord } from '../types/domain';

type OrderTitleOrderLike = Pick<OrderRecord, 'merchant'> & { title?: string };
type OrderTitleItemLike = Pick<ItemRecord, 'name' | 'quantity'> & {
  category?: string;
  variant?: string;
  size?: string;
  decision?: ItemRecord['decision'];
};

const CATEGORY_RULES: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /\b(cleat|cleats|shoe|shoes|sneaker|sneakers|boot|boots|sandal|sandals|loafer|slipper|trainer|running shoe|fg\/ag|fg|ag|tf)\b/i, label: 'Shoes' },
  { pattern: /\b(short|shorts)\b/i, label: 'Shorts' },
  { pattern: /\b(pant|pants|chino|chinos|jean|jeans|trouser|trousers|jogger|joggers|legging|leggings|tight|tights)\b/i, label: 'Pants' },
  { pattern: /\b(polo|polos)\b/i, label: 'Polo' },
  { pattern: /\b(sweater|hoodie|pullover|sweatshirt|fleece|cardigan|knit|quarter\s*zip)\b/i, label: 'Sweater' },
  { pattern: /\b(jacket|coat|parka|vest|windbreaker|blazer|outerwear)\b/i, label: 'Outerwear' },
  { pattern: /\b(tee|tees|t-shirt|tshirt|tank|singlet|shirt|shirts|top|tops|jersey|base\s*layer|crew)\b/i, label: 'Tops' },
  { pattern: /\b(dress|skirt|romper|jumpsuit)\b/i, label: 'Dress' },
  { pattern: /\b(sock|socks|hat|cap|beanie|glove|gloves|belt|scarf|bag|backpack|duffel)\b/i, label: 'Accessories' },
];

export function inferItemCategory(item: Pick<OrderTitleItemLike, 'category' | 'name'>): string {
  const explicit = (item.category ?? '').trim();
  if (explicit) return explicit;

  const name = (item.name ?? '').trim();
  for (const rule of CATEGORY_RULES) {
    if (rule.pattern.test(name)) {
      return rule.label;
    }
  }
  return 'Items';
}

function normalizeKey(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

function uniquePreservingOrder(values: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const key = normalizeKey(trimmed);
    if (!seen.has(key)) {
      seen.add(key);
      out.push(trimmed);
    }
  }
  return out;
}

/**
 * Deterministic static order title generator:
 * - No items: `merchant`
 * - Single unique product (1 row or multiple sizes/variants):
 *     `merchant | product | attribute`
 * - Multiple distinct products:
 *     `merchant | category1 xN | category2 xM` (top 3 categories by quantity)
 */
export function generateOrderTitle(
  order: Pick<OrderTitleOrderLike, 'merchant'>,
  items: OrderTitleItemLike[],
): string {
  const merchant = order.merchant.trim();
  const prefix = merchant || 'Order';

  const nonEmptyItems = items.filter((it) => it.name.trim());
  if (nonEmptyItems.length === 0) return prefix;

  const activeItems = nonEmptyItems.filter((it) => it.decision !== 'cancelled');
  const pool = activeItems.length > 0 ? activeItems : nonEmptyItems;

  const distinctProductNames = uniquePreservingOrder(pool.map((it) => it.name));

  // Single product (either 1 row or multiple sizes/variants of the exact same product)
  if (distinctProductNames.length === 1) {
    const productName = distinctProductNames[0];
    const totalUnits = pool.reduce((sum, it) => sum + Math.max(1, Number(it.quantity) || 1), 0);
    const variants = uniquePreservingOrder(pool.map((it) => it.variant ?? ''));
    const sizes = uniquePreservingOrder(pool.map((it) => it.size ?? ''));

    const attrParts: string[] = [];
    if (variants.length === 1) {
      attrParts.push(variants[0]);
    } else if (variants.length === 2) {
      attrParts.push(variants.join(' / '));
    } else if (variants.length > 2) {
      attrParts.push(`${variants.length} colors`);
    }

    if (sizes.length > 0 && sizes.length <= 3) {
      attrParts.push(sizes.join(' / '));
    } else if (sizes.length > 3) {
      attrParts.push(`x${totalUnits}`);
    }

    if (attrParts.length === 0 && totalUnits > 1) {
      attrParts.push(`x${totalUnits}`);
    } else if (pool.length === 1 && totalUnits > 1 && !attrParts.some((p) => p === `x${totalUnits}`)) {
      attrParts.push(`x${totalUnits}`);
    }

    const attr = attrParts.join(' · ');
    return attr ? `${prefix} | ${productName} | ${attr}` : `${prefix} | ${productName}`;
  }

  // Multiple distinct products -> group by category (or static keyword fallback)
  const categoryBuckets = new Map<string, { label: string; qty: number }>();
  for (const it of pool) {
    const catLabel = inferItemCategory(it);
    const key = normalizeKey(catLabel);
    const qty = Math.max(1, Number(it.quantity) || 1);
    const existing = categoryBuckets.get(key);
    if (existing) {
      existing.qty += qty;
    } else {
      categoryBuckets.set(key, { label: catLabel, qty });
    }
  }

  const sorted = Array.from(categoryBuckets.values()).sort((a, b) => {
    if (b.qty !== a.qty) return b.qty - a.qty;
    return a.label.localeCompare(b.label);
  });

  const top = sorted.slice(0, 3);
  const segments = top.map((b) => `${b.label} x${b.qty}`);
  if (sorted.length > 3) {
    const restQty = sorted.slice(3).reduce((sum, b) => sum + b.qty, 0);
    segments.push(`+${restQty}`);
  }

  return `${prefix} | ${segments.join(' | ')}`;
}

/**
 * Returns the custom order title if user set one, otherwise falls back to the static auto-generated title.
 */
export function getOrderDisplayTitle(
  order: OrderTitleOrderLike,
  items: OrderTitleItemLike[],
): string {
  const custom = (order.title ?? '').trim();
  if (custom) return custom;
  return generateOrderTitle(order, items);
}

/**
 * Compact item preview for a single shipment or return row (helps distinguish parcels of the same order).
 */
export function summarizeScopedItems(items: OrderTitleItemLike[]): string {
  if (items.length === 0) return '';
  const distinctNames = uniquePreservingOrder(items.map((it) => it.name));
  const totalUnits = items.reduce((sum, it) => sum + Math.max(1, Number(it.quantity) || 1), 0);

  if (distinctNames.length === 1) {
    const sizes = uniquePreservingOrder(items.map((it) => it.size ?? ''));
    const sizeHint = sizes.length > 0 && sizes.length <= 3 ? ` (${sizes.join('/')})` : '';
    const qtyHint = totalUnits > 1 && sizes.length <= 1 ? ` ×${totalUnits}` : '';
    return `${distinctNames[0]}${sizeHint}${qtyHint}`;
  }

  const first = distinctNames[0];
  const restUnits = totalUnits - Math.max(1, Number(items[0].quantity) || 1);
  return restUnits > 0 ? `${first} +${restUnits}` : first;
}
