import type {
  ItemDecision,
  ItemRecord,
  OrderRecord,
  ReturnMethod,
  ReturnRecord,
  ReturnStatus,
  ReturnWindowAnchor,
  ShipmentRecord,
  ShipmentStatus,
} from '../types/domain';
import { cleanPlaceholder, detectCarrier, normalizeTrackingUrl } from './carrier';
import { parseSizeTokens, splitVariantAndSku } from './itemParser';
import { isValidIsoDate } from './returnWindow';
import { fmt, getDict } from '../i18n';

export interface ParsedImportItem {
  tempId: string;
  category: string;
  name: string;
  variant: string;
  sku: string;
  size: string;
  quantity: number;
  shipmentTempId: string;
  decision: ItemDecision;
  returnTempId: string;
}

export interface ParsedImportShipment {
  tempId: string;
  label: string;
  carrier: string;
  tracking_number: string;
  tracking_url: string;
  status: ShipmentStatus;
  ship_date: string;
  deliver_date: string;
  notes: string;
}

export interface ParsedImportReturn {
  tempId: string;
  return_method: ReturnMethod;
  carrier: string;
  tracking_number: string;
  tracking_url: string;
  status: ReturnStatus;
  ship_date: string;
  deliver_date: string;
  refund_amount: number | null;
  notes: string;
}

export interface ParsedMarkdownOrder {
  merchant: string;
  title?: string;
  order_number: string;
  order_date: string;
  total_amount: number | null;
  card: string;
  return_window_days: number | null;
  return_window_anchor: ReturnWindowAnchor;
  return_deadline: string;
  notes: string;
  items: ParsedImportItem[];
  shipments: ParsedImportShipment[];
  returns: ParsedImportReturn[];
  notices: string[];
}

interface BulletNode {
  indent: number;
  text: string;
  children: BulletNode[];
}

interface RawLeafItem {
  name: string;
  variant: string;
  sku: string;
  size: string;
  quantity: number;
}

/**
 * Cleans partial manual date placeholders such as "2026-1", "2026-12-0", "2026-0", "2026-11-2" or "?".
 * Only strictly valid YYYY-MM-DD calendar dates survive.
 */
export function parseCleanDate(raw: string | undefined, notices?: string[], label?: string): string {
  const cleaned = cleanPlaceholder(raw);
  if (!cleaned) return '';
  if (isValidIsoDate(cleaned)) {
    return cleaned;
  }
  // Normalize single-digit month/day only if both look intentional? Wait: "2026-11-2" in Example 1 & 4
  // was an incomplete placeholder (2026-11-2x) and "2026-12-0" was (2026-12-0x), so we MUST treat
  // non-YYYY-MM-DD strings as incomplete placeholders and clear them!
  if (notices && label) {
    notices.push(fmt(getDict().forms.markdownImport.noticePartialDate, { label, raw: cleaned }));
  }
  return '';
}

function parseAmount(raw: string | undefined): number | null {
  const cleaned = cleanPlaceholder(raw).replace(/[$,\s]/g, '');
  if (!cleaned) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

function parseBulletTree(lines: string[]): BulletNode[] {
  const roots: BulletNode[] = [];
  const stack: BulletNode[] = [];

  for (const rawLine of lines) {
    const match = rawLine.match(/^(\s*)[-*+]\s+(.+)$/);
    if (!match) continue;
    const indent = match[1].replace(/\t/g, '  ').length;
    const text = match[2].trim();
    if (!text) continue;

    const node: BulletNode = { indent, text, children: [] };

    while (stack.length > 0 && stack[stack.length - 1].indent >= indent) {
      stack.pop();
    }

    if (stack.length === 0) {
      roots.push(node);
    } else {
      stack[stack.length - 1].children.push(node);
    }
    stack.push(node);
  }

  return roots;
}

function flattenItemTree(lines: string[]): RawLeafItem[] {
  const tree = parseBulletTree(lines);
  const out: RawLeafItem[] = [];

  for (const prod of tree) {
    const prodName = cleanPlaceholder(prod.text);
    if (!prodName) continue;

    if (prod.children.length === 0) {
      out.push({ name: prodName, variant: '', sku: '', size: '', quantity: 1 });
      continue;
    }

    for (const child of prod.children) {
      if (child.children.length > 0) {
        // 3-level tree: Product -> Variant (+ optional SKU) -> Size (*qty)
        const { variant, sku } = splitVariantAndSku(cleanPlaceholder(child.text));
        for (const grand of child.children) {
          const grandClean = cleanPlaceholder(grand.text);
          if (!grandClean) continue;
          const tokens = parseSizeTokens(grandClean);
          for (const tok of tokens) {
            out.push({
              name: prodName,
              variant,
              sku,
              size: tok.size,
              quantity: tok.quantity,
            });
          }
        }
      } else {
        // 2-level tree: Product -> Size (*qty) (e.g. Soccer.com cleats: 9.5, 10, 10.5)
        const childClean = cleanPlaceholder(child.text);
        if (!childClean) continue;
        const tokens = parseSizeTokens(childClean);
        for (const tok of tokens) {
          out.push({
            name: prodName,
            variant: '',
            sku: '',
            size: tok.size,
            quantity: tok.quantity,
          });
        }
      }
    }
  }

  return out;
}

interface MarkdownSection {
  title: string;
  lines: string[];
}

function splitByHeadingLevel(lines: string[], level: 1 | 2 | 3): { preamble: string[]; sections: MarkdownSection[] } {
  const prefix = '#'.repeat(level);
  const regex = new RegExp(`^${prefix}\\s+(.+?)\\s*$`);
  const preamble: string[] = [];
  const sections: MarkdownSection[] = [];
  let current: MarkdownSection | null = null;

  for (const line of lines) {
    const trimmed = line.trim();
    const match = trimmed.match(regex);
    // Make sure "## " doesn't match "### "
    const isExactLevel = match && !trimmed.startsWith(`${prefix}#`);
    if (isExactLevel && match) {
      current = { title: match[1].trim(), lines: [] };
      sections.push(current);
    } else if (current) {
      current.lines.push(line);
    } else {
      preamble.push(line);
    }
  }

  return { preamble, sections };
}

function firstValueLine(lines: string[]): string {
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    // Strip leading bullet if user wrote "- value"
    const cleaned = trimmed.replace(/^[-*+]\s+/, '').trim();
    if (cleaned) return cleaned;
  }
  return '';
}

function looksLikeUrl(line: string): boolean {
  const t = line.trim();
  if (/^https?:\/\//i.test(t)) return true;
  if (/^[a-z0-9.-]+\.(com|net|org|co|us|io)\//i.test(t)) return true;
  return false;
}

function itemMatchKey(item: Pick<RawLeafItem, 'name' | 'variant' | 'sku' | 'size'>): string {
  return [item.name, item.variant, item.sku, item.size]
    .map((s) => (s ?? '').trim().toLowerCase().replace(/\s+/g, ' '))
    .join('||');
}

function parseSingleOrderMarkdown(blockText: string, orderIdx: number): ParsedMarkdownOrder | null {
  const allLines = blockText.replace(/\r\n/g, '\n').split('\n');
  const { sections: h1Sections } = splitByHeadingLevel(allLines, 1);

  const orderSec = h1Sections.find((s) => /^order\b/i.test(s.title));
  if (!orderSec) return null;

  const shippingSec = h1Sections.find((s) => /^shipping\b/i.test(s.title));
  const returnSec = h1Sections.find((s) => /^return\b/i.test(s.title));

  const notices: string[] = [];

  // 1. Parse # Order
  const { sections: orderH2 } = splitByHeadingLevel(orderSec.lines, 2);
  let merchant = '';
  let title = '';
  let orderNumber = '';
  let orderDate = '';
  let totalAmount: number | null = null;
  let card = '';
  let rawOrderItems: RawLeafItem[] = [];

  for (const sec of orderH2) {
    const t = sec.title.toLowerCase();
    if (t.includes('merchant') || t.includes('商家')) {
      merchant = cleanPlaceholder(firstValueLine(sec.lines));
    } else if (t === 'title' || t === 'name' || t.includes('订单名称')) {
      title = cleanPlaceholder(firstValueLine(sec.lines));
    } else if (t.includes('order number') || t.includes('order #') || t.includes('订单号')) {
      orderNumber = cleanPlaceholder(firstValueLine(sec.lines));
    } else if (t === 'date' || t.includes('order date') || t.includes('日期')) {
      orderDate = parseCleanDate(
        firstValueLine(sec.lines),
        notices,
        getDict().forms.markdownImport.dateOrder,
      );
    } else if (t.includes('item') || t.includes('商品')) {
      rawOrderItems = flattenItemTree(sec.lines);
    } else if (t.includes('purchase') || t.includes('payment') || t.includes('付款')) {
      const tree = parseBulletTree(sec.lines);
      for (const node of tree) {
        const key = node.text.toLowerCase();
        if (key.startsWith('amount')) {
          const inlineVal = node.text.replace(/^amount\s*[:：]?\s*/i, '').trim();
          const val = inlineVal || node.children[0]?.text || '';
          totalAmount = parseAmount(val);
        } else if (key.startsWith('card')) {
          const inlineVal = node.text.replace(/^card\s*[:：]?\s*/i, '').trim();
          const val = inlineVal || node.children[0]?.text || '';
          card = cleanPlaceholder(val);
        }
      }
    }
  }

  let itemCounter = 0;
  const items: ParsedImportItem[] = rawOrderItems.map((raw) => ({
    tempId: `imp_itm_${orderIdx}_${++itemCounter}`,
    category: '',
    name: raw.name,
    variant: raw.variant,
    sku: raw.sku,
    size: raw.size,
    quantity: raw.quantity,
    shipmentTempId: '',
    decision: 'undecided',
    returnTempId: '',
  }));

  // Helper to bind shipment leaf items to unassigned order items (supports Split-on-Demand!)
  const bindShipmentLeaf = (leaf: RawLeafItem, shipmentTempId: string) => {
    const exactKey = itemMatchKey(leaf);
    let remaining = leaf.quantity;

    // Pass 1: exact match on unassigned item
    for (let i = 0; i < items.length && remaining > 0; i++) {
      const candidate = items[i];
      if (candidate.shipmentTempId) continue;
      if (itemMatchKey(candidate) === exactKey) {
        if (candidate.quantity > remaining) {
          // Split candidate!
          const leftover: ParsedImportItem = {
            ...candidate,
            tempId: `imp_itm_${orderIdx}_${++itemCounter}`,
            quantity: candidate.quantity - remaining,
            shipmentTempId: '',
          };
          candidate.quantity = remaining;
          candidate.shipmentTempId = shipmentTempId;
          items.splice(i + 1, 0, leftover);
          remaining = 0;
        } else {
          candidate.shipmentTempId = shipmentTempId;
          remaining -= candidate.quantity;
        }
      }
    }

    // Pass 2: looser match (name + size ignoring variant/sku formatting)
    if (remaining > 0) {
      const looseKey = `${leaf.name.toLowerCase()}||${leaf.size.toLowerCase()}`;
      for (let i = 0; i < items.length && remaining > 0; i++) {
        const candidate = items[i];
        if (candidate.shipmentTempId) continue;
        const candLoose = `${candidate.name.toLowerCase()}||${candidate.size.toLowerCase()}`;
        if (candLoose === looseKey) {
          candidate.shipmentTempId = shipmentTempId;
          remaining -= candidate.quantity;
        }
      }
    }

    // Pass 3: item existed in Shipment but not in # Order -> add it cleanly with notice
    if (remaining > 0) {
      items.push({
        tempId: `imp_itm_${orderIdx}_${++itemCounter}`,
        category: '',
        name: leaf.name,
        variant: leaf.variant,
        sku: leaf.sku,
        size: leaf.size,
        quantity: remaining,
        shipmentTempId,
        decision: 'undecided',
        returnTempId: '',
      });
      notices.push(
        fmt(getDict().forms.markdownImport.noticeUnlistedItem, {
          name: leaf.name,
          size: leaf.size || '-',
        }),
      );
    }
  };

  // 2. Parse # Shipping (both Multi-Shipment `## Shipment N` and Single-Shipment flat format!)
  const shipments: ParsedImportShipment[] = [];
  if (shippingSec) {
    const { sections: shipH2 } = splitByHeadingLevel(shippingSec.lines, 2);
    const multiShipmentSections = shipH2.filter((s) => /^shipment\b/i.test(s.title));

    if (multiShipmentSections.length > 0) {
      multiShipmentSections.forEach((sec, idx) => {
        const { sections: h3 } = splitByHeadingLevel(sec.lines, 3);
        let trackingNumber = '';
        let trackingUrl = '';
        let shipDate = '';
        let deliverDate = '';
        let leafItems: RawLeafItem[] = [];

        for (const sub of h3) {
          const st = sub.title.toLowerCase();
          if (st.includes('item')) {
            leafItems = flattenItemTree(sub.lines);
          } else if (st.includes('tracking link') || st.includes('link')) {
            trackingUrl = normalizeTrackingUrl(firstValueLine(sub.lines));
          } else if (st.includes('tracking')) {
            for (const rawLine of sub.lines) {
              const line = cleanPlaceholder(rawLine);
              if (!line) continue;
              if (looksLikeUrl(line)) {
                trackingUrl = normalizeTrackingUrl(line);
              } else if (!trackingNumber) {
                trackingNumber = line;
              }
            }
          } else if (st.includes('ship date')) {
            shipDate = parseCleanDate(
              firstValueLine(sub.lines),
              notices,
              `${sec.title} ${getDict().forms.markdownImport.dateShip}`,
            );
          } else if (
            st.includes('deliver') ||
            st.includes('received')
          ) {
            deliverDate = parseCleanDate(
              firstValueLine(sub.lines),
              notices,
              `${sec.title} ${getDict().forms.markdownImport.dateDeliver}`,
            );
          }
        }

        const hasData = Boolean(
          trackingNumber || trackingUrl || shipDate || deliverDate || leafItems.length > 0,
        );
        if (!hasData) return;

        const shpTempId = `imp_shp_${orderIdx}_${idx + 1}`;
        const status: ShipmentStatus = deliverDate
          ? 'delivered'
          : shipDate || trackingNumber || trackingUrl
            ? 'shipped'
            : 'pending';

        shipments.push({
          tempId: shpTempId,
          label: sec.title.trim() || `Shipment ${idx + 1}`,
          carrier: detectCarrier(trackingNumber, trackingUrl),
          tracking_number: trackingNumber,
          tracking_url: trackingUrl,
          status,
          ship_date: shipDate,
          deliver_date: deliverDate,
          notes: '',
        });

        for (const leaf of leafItems) {
          bindShipmentLeaf(leaf, shpTempId);
        }
      });
    } else {
      // Single-shipment flat format (Examples 2 & 3)
      let trackingNumber = '';
      let trackingUrl = '';
      let shipDate = '';
      let deliverDate = '';

      for (const sec of shipH2) {
        const st = sec.title.toLowerCase();
        if (st.includes('tracking link') || st.includes('link')) {
          trackingUrl = normalizeTrackingUrl(firstValueLine(sec.lines));
        } else if (st.includes('tracking')) {
          for (const rawLine of sec.lines) {
            const line = cleanPlaceholder(rawLine);
            if (!line) continue;
            if (looksLikeUrl(line)) {
              trackingUrl = normalizeTrackingUrl(line);
            } else if (!trackingNumber) {
              trackingNumber = line;
            }
          }
        } else if (st.includes('ship date')) {
          shipDate = parseCleanDate(
            firstValueLine(sec.lines),
            notices,
            getDict().forms.markdownImport.dateShip,
          );
        } else if (st.includes('received') || st.includes('deliver')) {
          deliverDate = parseCleanDate(
            firstValueLine(sec.lines),
            notices,
            getDict().forms.markdownImport.dateDeliver,
          );
        }
      }

      if (trackingNumber || trackingUrl || shipDate || deliverDate) {
        const shpTempId = `imp_shp_${orderIdx}_1`;
        const status: ShipmentStatus = deliverDate
          ? 'delivered'
          : shipDate || trackingNumber || trackingUrl
            ? 'shipped'
            : 'pending';

        shipments.push({
          tempId: shpTempId,
          label: 'Shipment 1',
          carrier: detectCarrier(trackingNumber, trackingUrl),
          tracking_number: trackingNumber,
          tracking_url: trackingUrl,
          status,
          ship_date: shipDate,
          deliver_date: deliverDate,
          notes: '',
        });

        // Single shipment binds all order items
        for (const item of items) {
          item.shipmentTempId = shpTempId;
        }
      }
    }
  }

  // 3. Parse # Return (including Nike Example 4 return window policy!)
  let returnWindowDays: number | null = null;
  let returnWindowAnchor: ReturnWindowAnchor = '';
  let returnDeadline = '';
  const returns: ParsedImportReturn[] = [];

  if (returnSec) {
    const { preamble, sections: retH2 } = splitByHeadingLevel(returnSec.lines, 2);

    // Check preamble for "Return window is 60 days after order/shipment/delivery"
    for (const line of preamble) {
      const winMatch = line.match(
        /return\s+window\s+is\s+(\d+)\s*days?\s*(?:after|from)\s*(order|shipment|ship|delivery|deliver)/i,
      );
      if (winMatch) {
        returnWindowDays = parseInt(winMatch[1], 10);
        const rawAnchor = winMatch[2].toLowerCase();
        if (rawAnchor.startsWith('order')) returnWindowAnchor = 'order';
        else if (rawAnchor.startsWith('ship')) returnWindowAnchor = 'shipment';
        else returnWindowAnchor = 'delivery';
      }
    }

    // Check preamble bullets for any explicitly filled "N days: YYYY-MM-DD"
    const preambleTree = parseBulletTree(preamble);
    for (const group of preambleTree) {
      const gKey = group.text.toLowerCase();
      for (const sub of group.children) {
        const m = sub.text.match(/^N\s+days\s*[:：]\s*(.+)$/i);
        if (m) {
          const validDeadline = parseCleanDate(m[1]);
          if (validDeadline) {
            returnDeadline = validDeadline;
            if (!returnWindowAnchor) {
              if (gKey.includes('order')) returnWindowAnchor = 'order';
              else if (gKey.includes('ship')) returnWindowAnchor = 'shipment';
              else if (gKey.includes('deliver')) returnWindowAnchor = 'delivery';
            }
          }
        }
      }
    }

    let retTracking = '';
    let retUrl = '';
    let retShipDate = '';
    let retDeliverDate = '';

    for (const sec of retH2) {
      const st = sec.title.toLowerCase();
      if (st.includes('link')) {
        retUrl = normalizeTrackingUrl(firstValueLine(sec.lines));
      } else if (st.includes('tracking')) {
        for (const rawLine of sec.lines) {
          const line = cleanPlaceholder(rawLine);
          if (!line) continue;
          if (looksLikeUrl(line)) retUrl = normalizeTrackingUrl(line);
          else if (!retTracking) retTracking = line;
        }
      } else if (st.includes('ship date')) {
        retShipDate = parseCleanDate(
          firstValueLine(sec.lines),
          notices,
          getDict().forms.markdownImport.dateReturnShip,
        );
      } else if (st.includes('deliver') || st.includes('received')) {
        retDeliverDate = parseCleanDate(
          firstValueLine(sec.lines),
          notices,
          getDict().forms.markdownImport.dateReturnDeliver,
        );
      }
    }

    if (retTracking || retUrl || retShipDate || retDeliverDate) {
      const retTempId = `imp_ret_${orderIdx}_1`;
      const retStatus: ReturnStatus = retDeliverDate
        ? 'delivered'
        : retShipDate || retTracking || retUrl
          ? 'shipped'
          : 'pending';

      returns.push({
        tempId: retTempId,
        return_method: 'mail',
        carrier: detectCarrier(retTracking, retUrl),
        tracking_number: retTracking,
        tracking_url: retUrl,
        status: retStatus,
        ship_date: retShipDate,
        deliver_date: retDeliverDate,
        refund_amount: null,
        notes: '',
      });

      // Default mark items as return bound to this return (user can toggle partial items in preview!)
      for (const item of items) {
        item.decision = 'return';
        item.returnTempId = retTempId;
      }
    }
  }

  // Skip completely empty template blocks (all `?`)
  if (!merchant && !orderNumber && items.length === 0) {
    return null;
  }

  return {
    merchant: merchant || getDict().app.unknownMerchant,
    title,
    order_number: orderNumber,
    order_date: orderDate,
    total_amount: totalAmount,
    card,
    return_window_days: returnWindowDays,
    return_window_anchor: returnWindowAnchor,
    return_deadline: returnDeadline,
    notes: '',
    items,
    shipments,
    returns,
    notices,
  };
}

/**
 * Parses one or multiple orders pasted in the user's manual Markdown template format.
 * Automatically splits multiple orders whenever multiple `# Order` blocks appear!
 */
export function parseMarkdownOrders(markdownText: string): ParsedMarkdownOrder[] {
  const normalized = markdownText.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  // Split right before every top-level "# Order" heading
  const blocks = normalized
    .split(/(?=^#\s+Order\b)/im)
    .map((b) => b.trim())
    .filter((b) => /^#\s+Order\b/i.test(b));

  const results: ParsedMarkdownOrder[] = [];
  blocks.forEach((block, idx) => {
    const parsed = parseSingleOrderMarkdown(block, idx + 1);
    if (parsed) results.push(parsed);
  });

  return results;
}

/**
 * Exports an Order + its Items/Shipments/Returns back into the user's clean Markdown format
 * (handy for one-tap clipboard backup or sharing).
 */
export function exportOrderToMarkdown(
  order: OrderRecord,
  items: ItemRecord[],
  shipments: ShipmentRecord[],
  returns: ReturnRecord[],
): string {
  const lines: string[] = [
    '# Order',
    '## Merchant',
    order.merchant || '?',
    ...(order.title ? ['## Title', order.title] : []),
    '## Order Number',
    order.order_number || '?',
    '## Date',
    order.order_date || '?',
    '## Items',
  ];

  // Group items by name -> variant(+sku) -> sizes
  const byName = new Map<string, ItemRecord[]>();
  for (const it of items) {
    const list = byName.get(it.name) ?? [];
    list.push(it);
    byName.set(it.name, list);
  }

  for (const [name, group] of byName.entries()) {
    lines.push(`- ${name}`);
    const hasVariant = group.some((g) => g.variant || g.sku);
    if (!hasVariant) {
      for (const g of group) {
        if (g.size) {
          lines.push(`  - ${g.size}${g.quantity > 1 ? ` *${g.quantity}` : ''}`);
        }
      }
    } else {
      const byVar = new Map<string, ItemRecord[]>();
      for (const g of group) {
        const key = [g.variant, g.sku].filter(Boolean).join(' ') || 'Default';
        const vList = byVar.get(key) ?? [];
        vList.push(g);
        byVar.set(key, vList);
      }
      for (const [varLabel, vGroup] of byVar.entries()) {
        lines.push(`  - ${varLabel}`);
        for (const g of vGroup) {
          const sz = g.size || 'One Size';
          lines.push(`    - ${sz}${g.quantity > 1 ? ` *${g.quantity}` : ''}`);
        }
      }
    }
  }

  lines.push(
    '',
    '## Purchase',
    '- Amount',
    `  - ${order.total_amount !== null ? order.total_amount.toFixed(2) : '?'}`,
    '- Card',
    `  - ${order.card || '?'}`,
    '',
    '# Shipping',
  );

  if (shipments.length === 0) {
    lines.push('## Tracking Number', '?', '## Tracking Link', '?', '## Ship Date', '?', '## Deliver Date', '?');
  } else {
    shipments.forEach((s, idx) => {
      lines.push('', `## ${s.label || `Shipment ${idx + 1}`}`, '### Items');
      const bound = items.filter((i) => i.shipment_id === s.shipment_id);
      for (const it of bound) {
        const desc = [it.name, it.variant, it.sku, it.size].filter(Boolean).join(' · ');
        lines.push(`- ${desc}${it.quantity > 1 ? ` *${it.quantity}` : ''}`);
      }
      lines.push('### Tracking');
      if (s.tracking_number) lines.push(s.tracking_number);
      if (s.tracking_url) lines.push(s.tracking_url);
      if (!s.tracking_number && !s.tracking_url) lines.push('?');
      lines.push('### Ship Date', s.ship_date || '?', '### Deliver Date', s.deliver_date || '?');
    });
  }

  lines.push('', '# Return');
  if (order.return_window_days && order.return_window_anchor) {
    lines.push(
      `Return window is ${order.return_window_days} days after ${order.return_window_anchor}`,
      '',
    );
  }
  if (returns.length === 0) {
    lines.push('## Return Tracking Number', '?', '## Return Tracking Link', '?', '## Ship Date', '?', '## Delivery Date', '?');
  } else {
    const r = returns[0];
    lines.push(
      '## Return Tracking Number',
      r.tracking_number || '?',
      '## Return Tracking Link',
      r.tracking_url || '?',
      '## Ship Date',
      r.ship_date || '?',
      '## Delivery Date',
      r.deliver_date || '?',
    );
  }

  return lines.join('\n');
}
