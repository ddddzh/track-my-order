import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const create = ((createState?: unknown) => {
    if (typeof createState !== 'function') {
      return (actual.create as (s?: unknown) => unknown)(createState);
    }
    const api = actual.createStore(createState as never);
    const patchedApi = { ...api, getServerState: api.getState };
    const useBoundStore = (selector?: (state: unknown) => unknown) =>
      actual.useStore(patchedApi as never, selector as never);
    return Object.assign(useBoundStore, api);
  }) as typeof actual.create;
  return { ...actual, create };
});
import type {
  DatabaseSnapshot,
  EntityRecord,
  ItemRecord,
  OrderRecord,
  ReturnRecord,
  ShipmentRecord,
  WorkspaceDescriptor,
} from '../../types/domain';
import { useI18nStore } from '../../i18n';
import { useAppStore } from '../../store/useAppStore';
import {
  buildEntityMap,
  createDefaultMeta,
  normalizeEntityName,
} from '../google/schema';
import { getOrderDisplayTitle } from '../orderTitle';
import { buildActionInbox, classifyOrdersForView, deriveOrderSummary } from '../statusEngine';
import App from '../../App';
import { AppShell } from '../../components/layout/AppShell';
import { RefundConfirmSheet } from '../../components/forms/RefundConfirmSheet';
import { ReturnDetailSheet } from '../../components/orders/ReturnDetailSheet';
import { ShipmentDetailSheet } from '../../components/orders/ShipmentDetailSheet';
import { SheetModal } from '../../components/ui/SheetModal';
import { WorkspaceDeleteModal } from '../../components/workspace/WorkspaceActionModals';
import { saveWorkspaceCacheBundle } from '../snapshotCache';
import {
  getOrdersViewSessionState,
  resetOrdersViewSessionState,
  setOrdersViewSessionState,
} from '../viewSessionState';
import {
  OrdersView,
  buildCanonicalOrderTitle,
  hasDisplayableOrderAmount,
  matchesOrderSearch,
  resolveSectionCollapsed,
  selectOrderRowTracking,
} from '../../components/views/OrdersView';
import {
  OrderDetailSheet,
  deriveOrderDetailLifecycle,
} from '../../components/orders/OrderDetailSheet';

const REPO_ROOT = resolve(__dirname, '../../..');

// Reference date: 2026-12-12 12:00:00 UTC (same local calendar day 2026-12-12)
const NOW_MS = Date.UTC(2026, 11, 12, 12, 0, 0);

function hasNestedNativeButton(html: string): boolean {
  let depth = 0;
  const tagRe = /<\/?button\b[^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = tagRe.exec(html)) !== null) {
    const token = match[0];
    if (token.startsWith('</')) {
      depth = Math.max(0, depth - 1);
    } else {
      depth += 1;
      if (depth > 1) return true;
    }
  }
  return false;
}

const TEST_WORKSPACE: WorkspaceDescriptor = {
  id: 'ws_test_1',
  name: 'Test Orders DB',
  mode: 'google',
  canEdit: true,
  isOwner: true,
  rootFolderId: 'folder_test_1',
  lastOpenedAt: '2026-12-12T00:00:00Z',
};

function makeEntity(
  entity_id: string,
  entity_type: EntityRecord['entity_type'],
  name: string,
): EntityRecord {
  return {
    entity_id,
    entity_type,
    name,
    normalized_name: normalizeEntityName(name),
    status: 'active',
    notes: '',
    default_return_window_days: null,
    default_return_window_anchor: '',
    card_issuer: '',
    card_product: '',
    card_last_digits: '',
    card_holder: '',
    created_at: '2026-11-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
  };
}

function makeOrder(overrides: Partial<OrderRecord> = {}): OrderRecord {
  return {
    order_id: 'ord_1',
    merchant: 'nike.com',
    merchant_id: '',
    title: '',
    order_number: 'ORD-9999',
    order_date: '2026-12-01',
    total_amount: 120,
    card: 'Amex Gold',
    payment_card_id: '',
    status_override: '',
    return_window_days: 30,
    return_window_anchor: 'delivery',
    return_deadline: '',
    attachments_folder_id: '',
    notes: '',
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
    ...overrides,
  };
}

function makeItem(overrides: Partial<ItemRecord> = {}): ItemRecord {
  return {
    item_id: 'itm_1',
    order_id: 'ord_1',
    category: 'Tops',
    name: 'Dri-FIT Tee',
    variant: 'Black',
    sku: 'SKU-100',
    size: 'L',
    quantity: 1,
    unit_price: 60,
    image_url: '',
    shipment_id: '',
    decision: 'undecided',
    return_id: '',
    notes: '',
    updated_at: '2026-12-01T00:00:00Z',
    ...overrides,
  };
}

function makeShipment(overrides: Partial<ShipmentRecord> = {}): ShipmentRecord {
  return {
    shipment_id: 'shp_1',
    order_id: 'ord_1',
    label: 'Parcel 1',
    carrier: 'UPS',
    carrier_id: '',
    tracking_number: '1Z999AA10123456784',
    tracking_url: '',
    status: 'shipped',
    ship_date: '2026-12-02',
    deliver_date: '',
    notes: '',
    updated_at: '2026-12-02T00:00:00Z',
    ...overrides,
  };
}

function makeReturn(overrides: Partial<ReturnRecord> = {}): ReturnRecord {
  return {
    return_id: 'ret_1',
    order_id: 'ord_1',
    return_method: 'mail',
    rma_number: 'RMA-555',
    carrier: 'UPS',
    carrier_id: '',
    tracking_number: '',
    tracking_url: '',
    status: 'pending',
    requested_date: '',
    packed_date: '',
    ship_date: '',
    deliver_date: '',
    completed_date: '',
    refunded_date: '',
    refund_amount: null,
    notes: '',
    updated_at: '2026-12-05T00:00:00Z',
    ...overrides,
  };
}

function makeSnapshot(parts: Partial<DatabaseSnapshot> = {}): DatabaseSnapshot {
  return {
    meta: createDefaultMeta(),
    orders: [],
    items: [],
    shipments: [],
    returns: [],
    attachments: [],
    entities: [],
    ...parts,
  };
}

function mountWorkspaceState(
  snapshot: DatabaseSnapshot,
  extra: Partial<ReturnType<typeof useAppStore.getState>> = {},
) {
  useAppStore.setState({
    activeTab: 'orders',
    activeWorkspace: TEST_WORKSPACE,
    snapshot,
    entities: snapshot.entities ?? [],
    selectedOrderId: null,
    orderFocusTarget: null,
    activeShipmentId: null,
    activeReturnId: null,
    newOrderSheetOpen: false,
    shareModalOpen: false,
    busyMessage: null,
    errorMessage: null,
    toastMessage: null,
    sessionExpired: false,
    ...extra,
  });
}

/**
 * Builds a rich multi-section dataset covering:
 * - Deliveries (in transit with canonical carrier & tracking, plus 2nd parcel -> +1)
 * - Keep or Return (delivered undecided, urgent 3d countdown, canonical merchant, unpriced = 0)
 * - Return Drop-off (simultaneous Mail packed w/ tracking that MUST NOT show + In-Store pending, plenty 25d countdown)
 * - Return Processing (mail in_transit w/ canonical carrier & tracking + canonical credit card that MUST show + in_store pending_refund stacked)
 * - Completed <= 7d (partial keep + mail return refunded on 2026-12-10 -> Keep ×1, Refunded ×2)
 * - Archived > 7d in 2026-11 and 2026-10 + undated manual archive
 */
function buildFullScenarioSnapshot(): DatabaseSnapshot {
  const entities: EntityRecord[] = [
    makeEntity('ent_mer_nike', 'merchant', 'Nike Official'),
    makeEntity('ent_mer_ml', 'merchant', 'Marine Layer'),
    makeEntity('ent_mer_soccer', 'merchant', 'Soccer Pro'),
    makeEntity('ent_mer_uniqlo', 'merchant', 'Uniqlo US'),
    makeEntity('ent_crd_sapphire', 'payment_card', 'Chase Sapphire 4242'),
    makeEntity('ent_crd_amex', 'payment_card', 'Amex Platinum 1003'),
    makeEntity('ent_car_ups', 'carrier', 'UPS Ground'),
    makeEntity('ent_car_fedex', 'carrier', 'FedEx Express'),
  ];

  const orders: OrderRecord[] = [
    // 1. Deliveries
    makeOrder({
      order_id: 'ord_deliv',
      merchant: 'nike.com',
      merchant_id: 'ent_mer_nike',
      order_number: 'NK-DELIV-777',
      order_date: '2026-12-08',
      total_amount: 245.5,
      card: 'old-amex',
      payment_card_id: 'ent_crd_amex',
      return_deadline: '2027-01-15',
    }),
    // 2. Keep or Return (unpriced total_amount = 0 -> hidden, urgent 3d left)
    makeOrder({
      order_id: 'ord_decide',
      merchant: 'marine layer',
      merchant_id: 'ent_mer_ml',
      order_number: 'ML-DECIDE-888',
      order_date: '2026-12-03',
      total_amount: 0,
      card: 'old-amex',
      payment_card_id: 'ent_crd_amex',
      return_deadline: '2026-12-15', // +3d -> urgent amber capsule
    }),
    // 3. Return Drop-off (simultaneous Mail packed + In-Store pending, plenty 25d left)
    makeOrder({
      order_id: 'ord_dropoff',
      merchant: 'soccer.com',
      merchant_id: 'ent_mer_soccer',
      order_number: 'SC-DROP-999',
      order_date: '2026-12-02',
      total_amount: 310,
      card: 'old-sapphire',
      payment_card_id: 'ent_crd_sapphire',
      return_deadline: '2027-01-06', // +25d -> plenty green text
    }),
    // 4. Return Processing (simultaneous Mail shipped + In-Store return_completed; card MUST show here!)
    makeOrder({
      order_id: 'ord_proc',
      merchant: 'uniqlo',
      merchant_id: 'ent_mer_uniqlo',
      order_number: 'UQ-PROC-111',
      order_date: '2026-11-28',
      total_amount: 188.25,
      card: 'old-sapphire-raw',
      payment_card_id: 'ent_crd_sapphire',
      return_deadline: '2026-12-10', // expired, but MUST NOT render countdown in Return Processing!
    }),
    // 5. Completed within 7 days (refunded 2026-12-10 -> 2 days old)
    makeOrder({
      order_id: 'ord_comp_recent',
      merchant: 'nike.com',
      merchant_id: 'ent_mer_nike',
      order_number: 'NK-COMP-222',
      order_date: '2026-12-01',
      total_amount: 150,
      card: 'old-amex',
      payment_card_id: 'ent_crd_amex',
      return_deadline: '2026-12-10',
    }),
    // 6. Archived (> 7 days old, 2026-11-20)
    makeOrder({
      order_id: 'ord_arch_nov',
      merchant: 'marine layer',
      merchant_id: 'ent_mer_ml',
      order_number: 'ML-ARCH-333',
      order_date: '2026-11-05',
      total_amount: 95,
      card: 'old-amex',
      payment_card_id: 'ent_crd_amex',
      updated_at: '2026-11-20T12:00:00Z',
    }),
    // 7. Archived (> 7 days old, 2026-10-14)
    makeOrder({
      order_id: 'ord_arch_oct',
      merchant: 'uniqlo',
      merchant_id: 'ent_mer_uniqlo',
      order_number: 'UQ-ARCH-444',
      order_date: '2026-10-01',
      total_amount: null,
      card: 'old-sapphire',
      payment_card_id: 'ent_crd_sapphire',
      status_override: 'cancelled',
      updated_at: '2026-10-14T12:00:00Z',
    }),
  ];

  const shipments: ShipmentRecord[] = [
    makeShipment({
      shipment_id: 'shp_deliv_1',
      order_id: 'ord_deliv',
      carrier: 'UPS',
      carrier_id: 'ent_car_ups',
      tracking_number: '1Z999AA10123456784',
      status: 'shipped',
    }),
    makeShipment({
      shipment_id: 'shp_deliv_2',
      order_id: 'ord_deliv',
      carrier: 'FedEx',
      carrier_id: 'ent_car_fedex',
      tracking_number: '794644790132',
      status: 'shipped',
    }),
    makeShipment({
      shipment_id: 'shp_decide_1',
      order_id: 'ord_decide',
      carrier: 'UPS',
      carrier_id: 'ent_car_ups',
      tracking_number: '1ZDECIDE0000001111',
      status: 'delivered',
      deliver_date: '2026-12-06',
    }),
    makeShipment({
      shipment_id: 'shp_dropoff_1',
      order_id: 'ord_dropoff',
      carrier: 'UPS',
      carrier_id: 'ent_car_ups',
      tracking_number: '1ZDROPFWD000002222',
      status: 'delivered',
      deliver_date: '2026-12-04',
    }),
    makeShipment({
      shipment_id: 'shp_proc_1',
      order_id: 'ord_proc',
      carrier: 'UPS',
      carrier_id: 'ent_car_ups',
      tracking_number: '1ZPROCFWD000003333',
      status: 'delivered',
      deliver_date: '2026-12-01',
    }),
    makeShipment({
      shipment_id: 'shp_comp_1',
      order_id: 'ord_comp_recent',
      status: 'delivered',
      deliver_date: '2026-12-05',
    }),
    makeShipment({
      shipment_id: 'shp_arch_nov',
      order_id: 'ord_arch_nov',
      status: 'delivered',
      deliver_date: '2026-11-10',
    }),
  ];

  const returns: ReturnRecord[] = [
    // Simultaneous Mail (packed, WITH tracking that MUST NOT show in Return Drop-off!) + In-Store (pending)
    makeReturn({
      return_id: 'ret_drop_mail',
      order_id: 'ord_dropoff',
      return_method: 'mail',
      status: 'packed',
      carrier: 'UPS',
      carrier_id: 'ent_car_ups',
      tracking_number: '1ZDROPMAIL99998888',
      rma_number: 'RMA-DROP-01',
    }),
    makeReturn({
      return_id: 'ret_drop_store',
      order_id: 'ord_dropoff',
      return_method: 'in_store',
      status: 'pending',
    }),
    // Simultaneous Mail (shipped, WITH tracking that MUST show in Return Processing) + In-Store (return_completed)
    makeReturn({
      return_id: 'ret_proc_mail',
      order_id: 'ord_proc',
      return_method: 'mail',
      status: 'shipped',
      carrier: 'FedEx',
      carrier_id: 'ent_car_fedex',
      tracking_number: '9999888877776666',
      rma_number: 'RMA-PROC-02',
    }),
    makeReturn({
      return_id: 'ret_proc_store',
      order_id: 'ord_proc',
      return_method: 'in_store',
      status: 'return_completed',
    }),
    // Recent completed partial return refunded 2026-12-10
    makeReturn({
      return_id: 'ret_comp_mail',
      order_id: 'ord_comp_recent',
      return_method: 'mail',
      status: 'refunded',
      refunded_date: '2026-12-10',
      refund_amount: 100,
    }),
  ];

  const items: ItemRecord[] = [
    // Deliveries: 2 in transit + 1 unshipped
    makeItem({
      item_id: 'itm_deliv_1',
      order_id: 'ord_deliv',
      name: 'Pegasus 41',
      quantity: 2,
      shipment_id: 'shp_deliv_1',
      decision: 'undecided',
    }),
    makeItem({
      item_id: 'itm_deliv_2',
      order_id: 'ord_deliv',
      name: 'Tempo Shorts',
      quantity: 1,
      shipment_id: '',
      decision: 'undecided',
    }),
    // Keep or Return: single-item unsplit (totalUnits === 1 -> NO redundant unit chip!)
    makeItem({
      item_id: 'itm_decide_1',
      order_id: 'ord_decide',
      name: 'Afternoon Hoodie',
      quantity: 1,
      shipment_id: 'shp_decide_1',
      decision: 'undecided',
    }),
    // Return Drop-off: 1 mail + 1 in-store
    makeItem({
      item_id: 'itm_drop_1',
      order_id: 'ord_dropoff',
      name: 'Cleats FG',
      quantity: 1,
      shipment_id: 'shp_dropoff_1',
      decision: 'return',
      return_id: 'ret_drop_mail',
    }),
    makeItem({
      item_id: 'itm_drop_2',
      order_id: 'ord_dropoff',
      name: 'Shin Guards',
      quantity: 1,
      shipment_id: 'shp_dropoff_1',
      decision: 'return',
      return_id: 'ret_drop_store',
    }),
    // Return Processing: 1 mail + 1 in-store
    makeItem({
      item_id: 'itm_proc_1',
      order_id: 'ord_proc',
      name: 'Cashmere Sweater',
      quantity: 1,
      shipment_id: 'shp_proc_1',
      decision: 'return',
      return_id: 'ret_proc_mail',
    }),
    makeItem({
      item_id: 'itm_proc_2',
      order_id: 'ord_proc',
      name: 'Heattech Crew',
      quantity: 1,
      shipment_id: 'shp_proc_1',
      decision: 'return',
      return_id: 'ret_proc_store',
    }),
    // Recent Completed: 1 keep + 2 refunded (Mail Return outcome + Keep ×1, Refunded ×2)
    makeItem({
      item_id: 'itm_comp_1',
      order_id: 'ord_comp_recent',
      name: 'Tech Fleece',
      quantity: 1,
      shipment_id: 'shp_comp_1',
      decision: 'keep',
    }),
    makeItem({
      item_id: 'itm_comp_2',
      order_id: 'ord_comp_recent',
      name: 'Tech Fleece',
      quantity: 2,
      shipment_id: 'shp_comp_1',
      decision: 'return',
      return_id: 'ret_comp_mail',
    }),
    // Archived Nov: kept
    makeItem({
      item_id: 'itm_arch_nov_1',
      order_id: 'ord_arch_nov',
      name: 'Selvedge Overshirt',
      quantity: 1,
      shipment_id: 'shp_arch_nov',
      decision: 'keep',
      updated_at: '2026-11-20T12:00:00Z',
    }),
    // Archived Oct: cancelled
    makeItem({
      item_id: 'itm_arch_oct_1',
      order_id: 'ord_arch_oct',
      name: 'Linen Shirt',
      quantity: 1,
      decision: 'cancelled',
      updated_at: '2026-10-14T12:00:00Z',
    }),
  ];

  return makeSnapshot({ orders, items, shipments, returns, entities });
}

afterEach(() => {
  resetOrdersViewSessionState();
  useI18nStore.getState().setLocale('en');
  useAppStore.setState({
    activeTab: 'inbox',
    activeWorkspace: null,
    snapshot: null,
    entities: [],
    selectedOrderId: null,
    orderFocusTarget: null,
  });
});

describe('3-Tab AppShell & App Routing (no Refunds tab, deduplicated badgeCount)', () => {
  it('renders strictly 3 tabs (Inbox | Orders | Settings) on desktop and mobile grid-cols-3 with deduplicated inbox.badgeCount', () => {
    const snap = buildFullScenarioSnapshot();
    const expectedInbox = buildActionInbox(
      snap.orders,
      snap.items,
      snap.shipments,
      snap.returns,
      NOW_MS,
      'en',
      snap.entities,
    );
    // ord_decide is in BOTH expiring_soon AND keep_or_return, so badgeCount must deduplicate it!
    expect(expectedInbox.sections.expiring_soon.length).toBe(1);
    expect(expectedInbox.hasUrgent).toBe(true);
    const naiveSum =
      expectedInbox.sections.expiring_soon.length +
      expectedInbox.sections.keep_or_return.length +
      expectedInbox.sections.return_dropoff.length +
      expectedInbox.sections.unshipped.length +
      expectedInbox.sections.in_transit.length +
      expectedInbox.returnProcessingEntries.length;
    expect(expectedInbox.badgeCount).toBeLessThan(naiveSum);

    mountWorkspaceState(snap, { activeTab: 'orders' });
    const html = renderToStaticMarkup(
      createElement(AppShell, {
        nowMs: NOW_MS,
        children: createElement('div', null, 'Body'),
      }),
    );

    // Strictly 3 desktop tabs and 3 mobile tabs
    const desktopTabs = html.match(/data-nav-tab="[^"]+"/g) ?? [];
    const mobileTabs = html.match(/data-mobile-nav-tab="[^"]+"/g) ?? [];
    expect(desktopTabs).toEqual([
      'data-nav-tab="inbox"',
      'data-nav-tab="orders"',
      'data-nav-tab="settings"',
    ]);
    expect(mobileTabs).toEqual([
      'data-mobile-nav-tab="inbox"',
      'data-mobile-nav-tab="orders"',
      'data-mobile-nav-tab="settings"',
    ]);

    // Zero Refunds tab anywhere
    expect(html).not.toContain('data-nav-tab="refunds"');
    expect(html).not.toContain('Returns &amp; Refunds');
    expect(html).not.toContain('>Refunds<');

    // Mobile tabbar is 3-column grid (NOT grid-cols-4)
    expect(html).toContain('grid-cols-3');
    expect(html).not.toContain('grid-cols-4');

    // Deduplicated Inbox badge count & urgent red pill
    expect(html).toContain(
      `data-nav-badge="inbox" data-nav-badge-urgent="true" class="rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums bg-[#FF3B30] text-white">${expectedInbox.badgeCount}<`,
    );
    expect(html).toContain(
      `data-mobile-nav-badge="inbox" data-mobile-nav-badge-urgent="true"`,
    );

    // Normal-sized + New Order button present, no count subtitle next to page title
    expect(html).toContain('New Order');
    expect(html).not.toContain('recent ·');
    expect(hasNestedNativeButton(html)).toBe(false);
  });

  it('removes RefundsView completely from App.tsx and safely falls back to Inbox if activeTab is legacy "refunds"', () => {
    const appSource = readFileSync(resolve(REPO_ROOT, 'src/App.tsx'), 'utf8');
    const shellSource = readFileSync(
      resolve(REPO_ROOT, 'src/components/layout/AppShell.tsx'),
      'utf8',
    );
    expect(appSource).not.toContain('RefundsView');
    expect(appSource).not.toContain("'refunds'");
    expect(shellSource).not.toContain('refunds');

    const snap = buildFullScenarioSnapshot();
    mountWorkspaceState(snap, { activeTab: 'refunds' });
    const html = renderToStaticMarkup(createElement(App));
    // Falls back to Inbox tab highlight and renders InboxView (not RefundsView)
    expect(html).toContain('data-nav-tab="inbox" aria-current="page"');
    expect(html).not.toContain('Pending Refunds (USD)');
  });
});

describe('OrdersView: J1 search-only, 5 A3 sections, empty 0 skeleton, F1 collapse & search auto-expand', () => {
  it('renders NO redundant header subtitle, NO filter pills, NO select dropdowns, and ALL 5 A3 sections including empty 0 skeletons', () => {
    // Only put 1 order in Deliveries so the other 4 sections are empty (count === 0)
    const snap = makeSnapshot({
      orders: [
        makeOrder({
          order_id: 'ord_only_deliv',
          merchant: 'nike.com',
          total_amount: 99,
        }),
      ],
      items: [makeItem({ item_id: 'itm_d1', order_id: 'ord_only_deliv', shipment_id: '' })],
    });
    mountWorkspaceState(snap);

    const html = renderToStaticMarkup(createElement(OrdersView, { nowMs: NOW_MS }));

    // Top bar: title present, NO redundant count subtitle, normal-sized + New Order button kept
    expect(html).toContain('>All Orders<');
    expect(html).toContain('New Order');
    expect(html).not.toContain('total order');
    expect(html).not.toContain('tap any order');

    // J1: Search input ONLY — zero status filter pills and zero <select> dropdowns
    expect(html).toContain('type="search"');
    expect(html).not.toContain('<select');
    expect(html).not.toContain('>To Decide<');
    expect(html).not.toContain('>All Cards<');

    // All 5 sections present in exact order
    const blocks = html.match(/data-orders-section-block="[^"]+"/g) ?? [];
    expect(blocks).toEqual([
      'data-orders-section-block="deliveries"',
      'data-orders-section-block="keep_or_return"',
      'data-orders-section-block="return_dropoff"',
      'data-orders-section-block="return_processing"',
      'data-orders-section-block="completed"',
    ]);

    // 1 non-empty section + 4 empty 0 skeletons (SectionHeaderA3 single-line empty skeleton, nothing on right)
    const emptyHeaders = html.match(/data-a3-section-header="true" data-a3-tone="[^"]+" data-a3-empty="true"/g) ?? [];
    expect(emptyHeaders).toHaveLength(4);
    expect(html).not.toContain('All clear');
    expect(html).not.toContain('✓');
    // Only 1 ios-card rendered (for Deliveries; empty sections render NO empty card box)
    const cards = html.match(/class="ios-card /g) ?? [];
    expect(cards).toHaveLength(1);
    expect(hasNestedNativeButton(html)).toBe(false);
  });

  it('supports F1 section collapse in default view and auto-expands matching sections when search query is non-empty', () => {
    const snap = buildFullScenarioSnapshot();
    mountWorkspaceState(snap);

    // Helper logic verification
    expect(resolveSectionCollapsed('deliveries', false, { deliveries: true }, {})).toBe(true);
    expect(resolveSectionCollapsed('deliveries', true, { deliveries: true }, {})).toBe(false);
    expect(resolveSectionCollapsed('deliveries', true, { deliveries: true }, { deliveries: true })).toBe(true);

    // Default view with `deliveries` collapsed hides its order row and shows aria-expanded="false"
    const collapsedHtml = renderToStaticMarkup(
      createElement(OrdersView, {
        nowMs: NOW_MS,
        initialCollapsedSections: { deliveries: true },
      }),
    );
    expect(collapsedHtml).toContain('aria-expanded="false" aria-controls="orders-section-deliveries"');
    expect(collapsedHtml).not.toContain('data-testid="order-row-ord_deliv"');
    expect(collapsedHtml).toContain('data-testid="order-row-ord_decide"');

    // Searching by canonical entity name ("Nike Official") auto-expands previously collapsed `deliveries`
    // and also matches recent completed `ord_comp_recent`, hiding non-matching sections
    const searchHtml = renderToStaticMarkup(
      createElement(OrdersView, {
        nowMs: NOW_MS,
        initialCollapsedSections: { deliveries: true, completed: true },
        initialQuery: 'Nike Official',
      }),
    );
    expect(searchHtml).toContain('aria-expanded="true" aria-controls="orders-section-deliveries"');
    expect(searchHtml).toContain('data-testid="order-row-ord_deliv"');
    expect(searchHtml).toContain('data-testid="order-row-ord_comp_recent"');
    expect(searchHtml).not.toContain('data-orders-section-block="keep_or_return"');
    expect(searchHtml).not.toContain('data-testid="order-row-ord_decide"');
  });

  it('matches canonical merchant, canonical payment card, canonical carrier, item names, tracking, RMA, and order number in J1 search', () => {
    const snap = buildFullScenarioSnapshot();
    const entityMap = buildEntityMap(snap.entities ?? []);
    const classified = classifyOrdersForView(
      snap.orders,
      snap.items,
      snap.shipments,
      snap.returns,
      { nowMs: NOW_MS, locale: 'en', entities: snap.entities },
    );

    const procEntry = classified.sections.return_processing[0];
    const delivEntry = classified.sections.deliveries[0];
    const dropEntry = classified.sections.return_dropoff[0];

    expect(matchesOrderSearch(procEntry, 'Uniqlo US', entityMap)).toBe(true); // canonical merchant
    expect(matchesOrderSearch(procEntry, 'Chase Sapphire 4242', entityMap)).toBe(true); // canonical card
    expect(matchesOrderSearch(procEntry, 'FedEx Express', entityMap)).toBe(true); // canonical return carrier
    expect(matchesOrderSearch(procEntry, 'RMA-PROC-02', entityMap)).toBe(true); // RMA
    expect(matchesOrderSearch(procEntry, 'UQ-PROC-111', entityMap)).toBe(true); // order #
    expect(matchesOrderSearch(delivEntry, 'UPS Ground', entityMap)).toBe(true); // canonical shipment carrier
    expect(matchesOrderSearch(delivEntry, '794644790132', entityMap)).toBe(true); // 2nd shipment tracking
    expect(matchesOrderSearch(dropEntry, 'Shin Guards', entityMap)).toBe(true); // item name
    expect(matchesOrderSearch(procEntry, 'nonexistent-xyz', entityMap)).toBe(false);
  });
});

describe('OrdersView: R3d field pruning, LD1+S1 fixed-column alignment & S5a countdown gating', () => {
  it('enforces R3d field pruning: card ONLY in Return Processing, tracking NEVER in Return Drop-off, no Amount TBD / dates / order# / nested button', () => {
    const snap = buildFullScenarioSnapshot();
    mountWorkspaceState(snap);

    const html = renderToStaticMarkup(createElement(OrdersView, { nowMs: NOW_MS }));

    // Zero nested <button>, zero tap to review, zero role="status", zero Amount TBD
    expect(hasNestedNativeButton(html)).toBe(false);
    expect(html).not.toContain('tap to review');
    expect(html).not.toContain('role="status"');
    expect(html).not.toContain('Amount TBD');
    expect(html).not.toContain('$0.00');

    // Removed order dates, order numbers, items · parcels boilerplate
    expect(html).not.toContain('NK-DELIV-777');
    expect(html).not.toContain('ML-DECIDE-888');
    expect(html).not.toContain('SC-DROP-999');
    expect(html).not.toContain('UQ-PROC-111');
    expect(html).not.toContain('2026-12-08');
    expect(html).not.toContain('2026-12-03');
    expect(html).not.toContain('parcels');

    // Canonical merchant names shown
    expect(html).toContain('Nike Official');
    expect(html).toContain('Marine Layer');
    expect(html).toContain('Soccer Pro');
    expect(html).toContain('Uniqlo US');

    // Extract per-row markup slices to assert strict per-section rules!
    const getRowSlice = (orderId: string) => {
      const start = html.indexOf(`data-testid="order-row-${orderId}"`);
      expect(start).toBeGreaterThan(-1);
      const next = html.indexOf('data-testid="order-row-', start + 10);
      return next === -1 ? html.slice(start) : html.slice(start, next);
    };

    const delivRow = getRowSlice('ord_deliv');
    const decideRow = getRowSlice('ord_decide');
    const dropoffRow = getRowSlice('ord_dropoff');
    const procRow = getRowSlice('ord_proc');
    const compRow = getRowSlice('ord_comp_recent');

    // 1. Deliveries: 2-step truck stepper, truncated U4b tracking with canonical carrier + (+1), UnitChipsC1, NO card, NO S5a countdown
    expect(delivRow).toContain('data-ld1-icon="truck"');
    expect(delivRow).toContain('md:w-[196px]');
    expect(delivRow).toContain('data-u4b-tracking="true"');
    expect(delivRow).toContain('UPS Ground');
    expect(delivRow).toContain('1Z999…6784');
    expect(delivRow).toContain('data-tracking-extra-count="1"');
    expect(delivRow).toContain('data-c1-chip="in_transit"');
    expect(delivRow).toContain('data-c1-chip="unshipped"');
    expect(delivRow).toContain('$245.50');
    expect(delivRow).not.toContain('data-order-card="true"');
    expect(delivRow).not.toContain('data-s5a-countdown="true"');

    // 2. Keep or Return: empty 0-step status column, single-item -> uniform Pending ×1 chip, total_amount=0 -> NO amount, urgent S5a countdown (3d left), NO tracking, NO card
    expect(decideRow).toContain('data-orders-section="keep_or_return" data-status-empty="true"');
    expect(decideRow).not.toContain('data-ld1-stepper="true"');
    expect(decideRow).toContain('data-c1-chip="pending"');
    expect(decideRow).toContain('×1');
    expect(decideRow).not.toContain('data-order-amount="true"');
    expect(decideRow).not.toContain('data-u4b-tracking="true"');
    expect(decideRow).not.toContain('data-order-card="true"');
    expect(decideRow).toContain('data-s5a-countdown="true" data-s5a-tier="urgent"');
    expect(decideRow).toContain('3d left');

    // 3. Return Drop-off: stacked Mail (parcel_box, NEVER mail envelope) ABOVE Store (storefront S1), plenty S5a countdown (25d left), NEVER tracking (even though packed return has tracking!), NEVER card
    const dropMailIdx = dropoffRow.indexOf('data-ld1-channel="mail_return"');
    const dropStoreIdx = dropoffRow.indexOf('data-ld1-channel="in_store_return"');
    expect(dropMailIdx).toBeGreaterThan(-1);
    expect(dropStoreIdx).toBeGreaterThan(dropMailIdx);
    expect(dropoffRow).toContain('data-ld1-icon="parcel_box"');
    expect(dropoffRow).toContain('data-ld1-icon="storefront"');
    expect(dropoffRow).not.toContain('lucide-mail');
    expect(dropoffRow).not.toContain('data-u4b-tracking="true"');
    expect(dropoffRow).not.toContain('1ZDRO');
    expect(dropoffRow).not.toContain('data-order-card="true"');
    expect(dropoffRow).toContain('data-s5a-countdown="true" data-s5a-tier="plenty"');
    expect(dropoffRow).toContain('25d left');
    expect(dropoffRow).toContain('$310.00');

    // 4. Return Processing: stacked Mail ABOVE Store, truncated U4b tracking with canonical FedEx Express, canonical Credit Card with monochrome SVG, NO S5a countdown even though deadline passed!
    const procMailIdx = procRow.indexOf('data-ld1-channel="mail_return"');
    const procStoreIdx = procRow.indexOf('data-ld1-channel="in_store_return"');
    expect(procMailIdx).toBeGreaterThan(-1);
    expect(procStoreIdx).toBeGreaterThan(procMailIdx);
    expect(procRow).toContain('data-u4b-tracking="true"');
    expect(procRow).toContain('FedEx Express');
    expect(procRow).toContain('99998…6666');
    expect(procRow).toContain('data-order-card="true"');
    expect(procRow).toContain('Chase Sapphire 4242');
    expect(procRow).toContain('lucide-credit-card');
    expect(procRow).not.toContain('data-s5a-countdown="true"');

    // 5. Completed (<= 7d): CompletedOutcomeTag (`Mail Return`), UnitChipsC1 (`Keep ×1`, `Refunded ×2`), NO stepper rail, NO tracking, NO card, NO countdown
    expect(compRow).toContain('data-completed-outcome="mail_return"');
    expect(compRow).not.toContain('data-ld1-rail');
    expect(compRow).toContain('data-c1-chip="keep"');
    expect(compRow).toContain('data-c1-chip="refunded"');
    expect(compRow).not.toContain('Kept');
    expect(compRow).not.toContain('data-u4b-tracking="true"');
    expect(compRow).not.toContain('data-order-card="true"');
    expect(compRow).not.toContain('data-s5a-countdown="true"');

    // Unit helper direct guards
    expect(hasDisplayableOrderAmount(0)).toBe(false);
    expect(hasDisplayableOrderAmount(null)).toBe(false);
    expect(hasDisplayableOrderAmount(Number.NaN)).toBe(false);
    expect(hasDisplayableOrderAmount(12.5)).toBe(true);

    const entityMap = buildEntityMap(snap.entities ?? []);
    expect(
      selectOrderRowTracking(
        'return_dropoff',
        snap.shipments,
        snap.returns,
        entityMap,
      ),
    ).toBeNull();
    expect(
      selectOrderRowTracking('completed', snap.shipments, snap.returns, entityMap),
    ).toBeNull();
  });

  it('preserves non-empty custom titles verbatim (no merchant doubling after persistRenameEntity) while updating auto-generated titles with canonical merchant', () => {
    const nikeGroup = {
      groupKey: 'entity:ent_mer_nike',
      entityId: 'ent_mer_nike',
      displayName: 'Nike Official',
      isLinked: true,
    };
    const amazonUsGroup = {
      groupKey: 'entity:ent_mer_amz',
      entityId: 'ent_mer_amz',
      displayName: 'Amazon US',
      isLinked: true,
    };
    const shoeItem = makeItem({ name: 'Pegasus 41', variant: 'Black', size: '10' });
    const airpodsItem = makeItem({ name: 'AirPods Pro', variant: '', size: '' });

    // 1. Empty title (auto-generated): picks up canonical merchant both on stale snapshot and real rename path
    expect(
      buildCanonicalOrderTitle(
        makeOrder({ merchant: 'nike.com', title: '' }),
        [shoeItem],
        nikeGroup,
      ),
    ).toBe('Nike Official | Pegasus 41 | Black · 10');

    // Real persistUpdateEntity rename path: order.merchant equals the renamed entity name
    expect(
      buildCanonicalOrderTitle(
        makeOrder({
          merchant: 'Amazon US',
          merchant_id: 'ent_mer_amz',
          title: '',
        }),
        [airpodsItem],
        amazonUsGroup,
      ),
    ).toBe('Amazon US | AirPods Pro');

    // 2. Non-empty custom titles are returned verbatim — consistent with getOrderDisplayTitle, NEVER doubled
    const renamedWithSavedTitle = makeOrder({
      merchant: 'Amazon US',
      merchant_id: 'ent_mer_amz',
      title: 'Amazon | AirPods',
    });
    expect(buildCanonicalOrderTitle(renamedWithSavedTitle, [airpodsItem], amazonUsGroup)).toBe(
      'Amazon | AirPods',
    );
    expect(buildCanonicalOrderTitle(renamedWithSavedTitle, [airpodsItem], amazonUsGroup)).toBe(
      getOrderDisplayTitle(renamedWithSavedTitle, [airpodsItem]),
    );

    const winterHaul = makeOrder({ merchant: 'Nike Official', title: 'Winter Haul' });
    expect(buildCanonicalOrderTitle(winterHaul, [shoeItem], nikeGroup)).toBe('Winter Haul');
    expect(buildCanonicalOrderTitle(winterHaul, [shoeItem], nikeGroup)).toBe(
      getOrderDisplayTitle(winterHaul, [shoeItem]),
    );

    const airMaxTitle = makeOrder({ merchant: 'Nike', title: 'Nike Air Max 90' });
    expect(
      buildCanonicalOrderTitle(airMaxTitle, [shoeItem], {
        ...nikeGroup,
        displayName: 'Nike',
      }),
    ).toBe('Nike Air Max 90');
  });
});

describe('OrdersView: E5b footer link & Standalone Archive sub-view (YYYY-MM descending)', () => {
  it('hides >7d completed orders into E5b footer link and renders standalone Archive sub-view grouped by YYYY-MM descending', () => {
    const snap = buildFullScenarioSnapshot();
    mountWorkspaceState(snap);

    // Main view shows E5b centered gray underlined link for the 2 archived orders (> 7 days old)
    const mainHtml = renderToStaticMarkup(createElement(OrdersView, { nowMs: NOW_MS }));
    expect(mainHtml).toContain('data-orders-archive-link="true"');
    expect(mainHtml).toContain('View 2 archived orders ›');
    expect(mainHtml).toContain('hover:text-[#007AFF]');
    expect(mainHtml).toContain('underline');
    expect(mainHtml).not.toContain('data-testid="order-row-ord_arch_nov"');
    expect(mainHtml).not.toContain('data-testid="order-row-ord_arch_oct"');

    // Standalone Archive sub-view
    const archiveHtml = renderToStaticMarkup(
      createElement(OrdersView, { nowMs: NOW_MS, initialSubView: 'archive' }),
    );
    expect(archiveHtml).toContain('data-orders-subview="archive"');
    expect(archiveHtml).toContain('data-archive-back="true"');
    expect(archiveHtml).toContain('>Orders<');
    expect(archiveHtml).toContain('>Archive<');
    expect(archiveHtml).toContain('type="search"');

    // Descending YYYY-MM month grouping via groupArchivedByMonth & SectionHeaderA3
    const novIdx = archiveHtml.indexOf('data-archive-month="2026-11"');
    const octIdx = archiveHtml.indexOf('data-archive-month="2026-10"');
    expect(novIdx).toBeGreaterThan(-1);
    expect(octIdx).toBeGreaterThan(novIdx);
    expect(archiveHtml).toContain('>2026-11<');
    expect(archiveHtml).toContain('>2026-10<');

    // Pruned Completed rows inside Archive (canonical merchant, CompletedOutcomeTag, NO card, NO tracking, NO order#)
    expect(archiveHtml).toContain('Marine Layer');
    expect(archiveHtml).toContain('Uniqlo US');
    expect(archiveHtml).toContain('data-completed-outcome="keep_all"');
    expect(archiveHtml).toContain('data-completed-outcome="cancelled"');
    expect(archiveHtml).not.toContain('ML-ARCH-333');
    expect(archiveHtml).not.toContain('UQ-ARCH-444');
    expect(archiveHtml).not.toContain('data-order-card="true"');
    expect(archiveHtml).not.toContain('data-u4b-tracking="true"');
    expect(archiveHtml).not.toContain('Amount TBD');
    expect(hasNestedNativeButton(archiveHtml)).toBe(false);

    // Chinese locale check for E5b link, Archive header & back button
    useI18nStore.getState().setLocale('zh-CN');
    const zhMainHtml = renderToStaticMarkup(createElement(OrdersView, { nowMs: NOW_MS }));
    expect(zhMainHtml).toContain('查看 2 笔已归档订单 ›');
    expect(zhMainHtml).toContain('>配送中<');
    expect(zhMainHtml).toContain('>决定留退<');
    expect(zhMainHtml).toContain('>退货待寄<');
    expect(zhMainHtml).toContain('>退货处理中<');
    expect(zhMainHtml).toContain('>已完成<');

    const zhArchiveHtml = renderToStaticMarkup(
      createElement(OrdersView, { nowMs: NOW_MS, initialSubView: 'archive' }),
    );
    expect(zhArchiveHtml).toContain('>归档<');
    expect(zhArchiveHtml).toContain('>订单<');
  });

  it('preserves Archive sub-view, search queries, and collapsed sections across tab switches (unmount/remount), OrderDetailSheet open/close, and isolates per workspace', () => {
    const snap = buildFullScenarioSnapshot();
    mountWorkspaceState(snap, { activeTab: 'orders' });

    // 1. Persist Archive sub-view + archive query + collapsed sections in workspace session state
    setOrdersViewSessionState(TEST_WORKSPACE.id, {
      subView: 'archive',
      archiveQuery: 'Selvedge',
      query: 'Nike Official',
      collapsedSections: { deliveries: true },
      collapsedArchiveMonths: { '2026-10': true },
    });
    expect(getOrdersViewSessionState(TEST_WORKSPACE.id)?.subView).toBe('archive');

    // 2. Switch away to Inbox (unmounts OrdersView inside App)
    useAppStore.getState().setActiveTab('inbox');
    const inboxAppHtml = renderToStaticMarkup(createElement(App));
    expect(inboxAppHtml).not.toContain('data-orders-subview=');
    expect(inboxAppHtml).toContain('data-nav-tab="inbox" aria-current="page"');

    // 3. Switch back to Orders (remounts OrdersView inside App with NO initial* props!)
    useAppStore.getState().setActiveTab('orders');
    const remountedArchiveAppHtml = renderToStaticMarkup(createElement(App));
    expect(remountedArchiveAppHtml).toContain('data-orders-subview="archive"');
    expect(remountedArchiveAppHtml).toContain('value="Selvedge"');
    expect(remountedArchiveAppHtml).toContain('data-testid="order-row-ord_arch_nov"');
    expect(remountedArchiveAppHtml).not.toContain('data-testid="order-row-ord_arch_oct"');

    // 4. Open & close OrderDetailSheet while in Archive -> Archive sub-view stays intact
    useAppStore.getState().openOrderDetail('ord_arch_nov');
    const withDetailHtml = renderToStaticMarkup(createElement(App));
    expect(withDetailHtml).toContain('data-orders-subview="archive"');
    expect(withDetailHtml).toContain('ML-ARCH-333');

    useAppStore.getState().setSelectedOrderId(null);
    const afterCloseDetailHtml = renderToStaticMarkup(createElement(App));
    expect(afterCloseDetailHtml).toContain('data-orders-subview="archive"');
    expect(afterCloseDetailHtml).not.toContain('ML-ARCH-333');

    // 5. Return to main Orders with deliveries collapsed (and cleared query), switch Orders -> Settings -> Orders -> collapsed state restored
    setOrdersViewSessionState(TEST_WORKSPACE.id, { subView: 'main', query: '' });
    useAppStore.getState().setActiveTab('settings');
    const settingsHtml = renderToStaticMarkup(createElement(App));
    expect(settingsHtml).not.toContain('data-orders-subview=');

    useAppStore.getState().setActiveTab('orders');
    const remountedMainHtml = renderToStaticMarkup(createElement(App));
    expect(remountedMainHtml).toContain('data-orders-subview="main"');
    expect(remountedMainHtml).toContain(
      'aria-expanded="false" aria-controls="orders-section-deliveries"',
    );
    expect(remountedMainHtml).not.toContain('data-testid="order-row-ord_deliv"');

    // 6. Switching to a different workspace isolates session state cleanly (starts on main with expanded sections)
    mountWorkspaceState(snap, {
      activeTab: 'orders',
      activeWorkspace: { ...TEST_WORKSPACE, id: 'ws_other_2', name: 'Other DB' },
    });
    const otherWsHtml = renderToStaticMarkup(createElement(App));
    expect(otherWsHtml).toContain('data-orders-subview="main"');
    expect(otherWsHtml).toContain(
      'aria-expanded="true" aria-controls="orders-section-deliveries"',
    );
    expect(otherWsHtml).toContain('data-testid="order-row-ord_deliv"');
  });

  it('supports Archive search auto-expand, undated archive bucket, and hides TrackingLinkWithCopy when no tracking exists', () => {
    const snap = buildFullScenarioSnapshot();
    // Add an undated manually archived order & a Deliveries order with no tracking number
    snap.orders.push(
      makeOrder({
        order_id: 'ord_arch_undated',
        merchant: 'Legacy Shop',
        order_date: '',
        created_at: '',
        updated_at: '',
        status_override: 'archived',
        total_amount: null,
      }),
      makeOrder({
        order_id: 'ord_deliv_notrack',
        merchant: 'Plain Shop',
        order_date: '2026-12-11',
        total_amount: 42,
      }),
    );
    snap.items.push(
      makeItem({
        item_id: 'itm_notrack',
        order_id: 'ord_deliv_notrack',
        name: 'Plain Cap',
        shipment_id: '',
        decision: 'undecided',
      }),
    );
    mountWorkspaceState(snap);

    // 1. Deliveries order without tracking renders NO TrackingLinkWithCopy and NO "No tracking #"
    const mainHtml = renderToStaticMarkup(createElement(OrdersView, { nowMs: NOW_MS }));
    const noTrackStart = mainHtml.indexOf('data-testid="order-row-ord_deliv_notrack"');
    const noTrackNext = mainHtml.indexOf('data-testid="order-row-', noTrackStart + 10);
    const noTrackSlice =
      noTrackNext === -1 ? mainHtml.slice(noTrackStart) : mainHtml.slice(noTrackStart, noTrackNext);
    expect(noTrackSlice).not.toContain('data-u4b-tracking="true"');
    expect(noTrackSlice).not.toContain('No tracking');

    // 2. Main search matching ONLY an archived order surfaces the E5b link for that matching archive entry
    const mainArchSearchHtml = renderToStaticMarkup(
      createElement(OrdersView, { nowMs: NOW_MS, initialQuery: 'Selvedge Overshirt' }),
    );
    expect(mainArchSearchHtml).toContain('No matching orders found');
    expect(mainArchSearchHtml).toContain('View 1 archived order ›');

    // 3. Archive renders undated bucket AFTER dated months and auto-expands collapsed month on search
    const archAllHtml = renderToStaticMarkup(
      createElement(OrdersView, { nowMs: NOW_MS, initialSubView: 'archive' }),
    );
    const octIdx = archAllHtml.indexOf('data-archive-month="2026-10"');
    const undatedIdx = archAllHtml.indexOf('data-archive-month="undated"');
    expect(octIdx).toBeGreaterThan(-1);
    expect(undatedIdx).toBeGreaterThan(octIdx);
    expect(archAllHtml).toContain('>Undated<');

    const archSearchHtml = renderToStaticMarkup(
      createElement(OrdersView, {
        nowMs: NOW_MS,
        initialSubView: 'archive',
        initialCollapsedArchiveMonths: { '2026-11': true },
        initialArchiveQuery: 'Selvedge',
      }),
    );
    expect(archSearchHtml).toContain('aria-expanded="true" aria-controls="archive-month-2026-11"');
    expect(archSearchHtml).toContain('data-testid="order-row-ord_arch_nov"');
    expect(archSearchHtml).not.toContain('data-archive-month="2026-10"');
  });
});

describe('OrderDetailSheet: unshipped unit count fix, canonical entities & S5a countdown gating', () => {
  it('excludes items marked keep/return or bound in ReturnItems from unshipped counts (matching summary.unshippedUnits)', () => {
    const order = makeOrder({ order_id: 'ord_unship_fix', merchant: 'nike.com' });
    const ret = makeReturn({ return_id: 'ret_bound_1', order_id: 'ord_unship_fix', status: 'pending' });

    const items: ItemRecord[] = [
      // No shipment_id, marked keep -> NOT unshipped!
      makeItem({ item_id: 'itm_k', order_id: 'ord_unship_fix', shipment_id: '', decision: 'keep', quantity: 2 }),
      // No shipment_id, marked return (unfiled) -> NOT unshipped!
      makeItem({ item_id: 'itm_r_unfiled', order_id: 'ord_unship_fix', shipment_id: '', decision: 'return', quantity: 1 }),
      // No shipment_id, stale decision='undecided' BUT bound to existing ReturnRecord -> NOT unshipped!
      makeItem({
        item_id: 'itm_r_bound',
        order_id: 'ord_unship_fix',
        shipment_id: '',
        decision: 'undecided',
        return_id: 'ret_bound_1',
        quantity: 3,
      }),
    ];

    const summary = deriveOrderSummary(order, items, [], [ret], 'en');
    const lifecycle = deriveOrderDetailLifecycle(items, [], [ret]);

    expect(summary.unshippedUnits).toBe(0);
    expect(lifecycle.unshippedItems).toHaveLength(0);
    expect(lifecycle.unassignedUnshippedUnits).toBe(0);
    expect(lifecycle.keptItems.map((i) => i.item_id)).toEqual(['itm_k']);
    expect(lifecycle.unfiledReturnItems.map((i) => i.item_id)).toEqual(['itm_r_unfiled']);
    expect(lifecycle.activeReturnGroups[0].items.map((i) => i.item_id)).toEqual(['itm_r_bound']);

    // Rendered OrderDetailSheet MUST NOT render the Add Parcel unshipped badge (no stale "0" badge!)
    const snap = makeSnapshot({ orders: [order], items, shipments: [], returns: [ret] });
    mountWorkspaceState(snap, { selectedOrderId: 'ord_unship_fix' });
    const html = renderToStaticMarkup(createElement(OrderDetailSheet, { nowMs: NOW_MS }));
    expect(html).not.toContain('data-detail-unshipped-badge="true"');

    // Now add a genuinely undecided unshipped item (qty=2): badge & lifecycle MUST count exactly 2!
    const genuineUnshipped = makeItem({
      item_id: 'itm_u',
      order_id: 'ord_unship_fix',
      shipment_id: '',
      decision: 'undecided',
      quantity: 2,
    });
    const itemsWithUnshipped = [...items, genuineUnshipped];
    const summary2 = deriveOrderSummary(order, itemsWithUnshipped, [], [ret], 'en');
    const lifecycle2 = deriveOrderDetailLifecycle(itemsWithUnshipped, [], [ret]);
    expect(summary2.unshippedUnits).toBe(2);
    expect(lifecycle2.unassignedUnshippedUnits).toBe(2);

    const snap2 = makeSnapshot({
      orders: [order],
      items: itemsWithUnshipped,
      shipments: [],
      returns: [ret],
    });
    mountWorkspaceState(snap2, { selectedOrderId: 'ord_unship_fix' });
    const html2 = renderToStaticMarkup(createElement(OrderDetailSheet, { nowMs: NOW_MS }));
    expect(html2).toContain('data-detail-unshipped-badge="true"');
    expect(html2).toContain('>2<');
    // Unshipped card header shows Add Parcel button directly without duplicating "Unshipped" prefix
    expect(html2).not.toContain('data-status-action-prefix="true">Unshipped<');
  });

  it('renders Keep All in To Decide card without duplicating the To Decide status prefix', () => {
    const order = makeOrder({ order_id: 'ord_keep_all_hdr', merchant: 'adidas.com' });
    const shp = makeShipment({
      shipment_id: 'shp_ka_1',
      order_id: 'ord_keep_all_hdr',
      status: 'delivered',
      deliver_date: '2026-12-01',
    });
    const items = [
      makeItem({
        item_id: 'itm_ka_1',
        order_id: 'ord_keep_all_hdr',
        name: 'Adizero Tee',
        size: 'L',
        shipment_id: 'shp_ka_1',
        decision: 'undecided',
      }),
      makeItem({
        item_id: 'itm_ka_2',
        order_id: 'ord_keep_all_hdr',
        name: 'Adizero Tee',
        size: 'XL',
        shipment_id: 'shp_ka_1',
        decision: 'undecided',
      }),
    ];
    const snap = makeSnapshot({ orders: [order], items, shipments: [shp], returns: [] });
    mountWorkspaceState(snap, { selectedOrderId: 'ord_keep_all_hdr' });
    const html = renderToStaticMarkup(createElement(OrderDetailSheet, { nowMs: NOW_MS }));

    expect(html).toContain('>Keep All<');
    expect(html).not.toContain('data-status-action-prefix="true">To Decide<');
    // "To Decide" appears once in the card header strip (not duplicated next to Keep All)
    expect(html.match(/>To Decide</g)?.length).toBe(1);
    // Order header renders Delivered and Decide as two independent tags (never merged with middot)
    expect(html.match(/data-order-status-tag="true"/g)).toHaveLength(2);
    expect(html).toContain('>Delivered<');
    expect(html).toContain('>Decide<');
    expect(html).not.toContain('Delivered · Decide');
  });

  it('displays canonical merchant, payment card, shipment carrier & return carrier names and gates header countdown via ReturnCountdownS5a', () => {
    const snap = buildFullScenarioSnapshot();

    // 1. Order needing return action (ord_dropoff: plenty 25d left) -> shows canonical names + S5a countdown + Package icon (no Mail envelope)
    mountWorkspaceState(snap, { selectedOrderId: 'ord_dropoff' });
    const dropoffHtml = renderToStaticMarkup(createElement(OrderDetailSheet, { nowMs: NOW_MS }));
    expect(dropoffHtml).toContain('Soccer Pro'); // canonical merchant
    expect(dropoffHtml).toContain('Chase Sapphire 4242'); // canonical card
    expect(dropoffHtml).toContain('UPS Ground'); // canonical shipment & return carrier
    expect(dropoffHtml).toContain('data-s5a-countdown="true" data-s5a-tier="plenty"');
    expect(dropoffHtml).toContain('25d left');
    expect(dropoffHtml).toContain('data-detail-window-banner="true"');
    expect(dropoffHtml).toContain('lucide-package');
    expect(dropoffHtml).not.toContain('lucide-mail');

    // 2. Order in Return Processing (ord_proc: already mailed back, expired deadline) -> shows canonical FedEx Express + Chase Sapphire 4242, AND gates countdown OFF!
    mountWorkspaceState(snap, { selectedOrderId: 'ord_proc' });
    const procHtml = renderToStaticMarkup(createElement(OrderDetailSheet, { nowMs: NOW_MS }));
    expect(procHtml).toContain('Uniqlo US'); // canonical merchant
    expect(procHtml).toContain('Chase Sapphire 4242'); // canonical card
    expect(procHtml).toContain('FedEx Express'); // canonical return carrier
    expect(procHtml).toContain('UPS Ground'); // canonical shipment carrier
    expect(procHtml).not.toContain('data-s5a-countdown="true"');
    expect(procHtml).not.toContain('data-detail-window-banner="true"');
  });

  it('disables SheetModal close trigger while dismissDisabled is active and resets nested OrderDetailSheet modals on order switch', () => {
    const lockedModalHtml = renderToStaticMarkup(
      createElement(SheetModal, {
        open: true,
        onClose: () => {},
        title: 'Saving Return',
        dismissDisabled: true,
        children: createElement('div', null, 'Modal body'),
      }),
    );
    expect(lockedModalHtml).toMatch(/<button[^>]*aria-label="Close"[^>]*disabled/);
    expect(lockedModalHtml).toContain('role="dialog"');
    expect(lockedModalHtml).toContain('aria-modal="true"');
    expect(hasNestedNativeButton(lockedModalHtml)).toBe(false);

    const detailHookSource = readFileSync(
      resolve(REPO_ROOT, 'src/components/orders/detail/useOrderDetailSheet.ts'),
      'utf8',
    );
    expect(detailHookSource).toContain('setEditOrderOpen(false);');
    expect(detailHookSource).toContain('setItemSheetState({ open: false, editing: null });');
    expect(detailHookSource).toContain('setShipmentSheetState({ open: false, editing: null });');
    expect(detailHookSource).toContain('setReturnSheetState({ open: false, editing: null });');
  });

  it('resolves canonical entity names in ReturnDetailSheet, ShipmentDetailSheet, and RefundConfirmSheet and warns on cached unsynced non-active trash', async () => {
    const snap = buildFullScenarioSnapshot();
    const targetReturn = snap.returns.find((r) => r.order_id === 'ord_proc')!;
    const targetShipment = snap.shipments.find((s) => s.order_id === 'ord_proc')!;
    const targetOrder = snap.orders.find((o) => o.order_id === 'ord_proc')!;

    mountWorkspaceState(snap, {
      selectedOrderId: null,
      activeReturnId: targetReturn.return_id,
    });
    const returnDetailHtml = renderToStaticMarkup(createElement(ReturnDetailSheet));
    expect(returnDetailHtml).toContain('Uniqlo US');
    expect(returnDetailHtml).toContain('Chase Sapphire 4242');
    expect(returnDetailHtml).toContain('FedEx Express');

    mountWorkspaceState(snap, {
      selectedOrderId: null,
      activeReturnId: null,
      activeShipmentId: targetShipment.shipment_id,
    });
    const shipmentDetailHtml = renderToStaticMarkup(createElement(ShipmentDetailSheet));
    expect(shipmentDetailHtml).toContain('Uniqlo US');
    expect(shipmentDetailHtml).toContain('UPS Ground');

    const refundSheetHtml = renderToStaticMarkup(
      createElement(RefundConfirmSheet, {
        open: true,
        onClose: () => {},
        order: targetOrder,
        ret: targetReturn,
      }),
    );
    expect(refundSheetHtml).toContain('Chase Sapphire 4242');
    expect(refundSheetHtml).toContain('Uniqlo US');

    // Non-active offline-dirty workspace cached in index displays data-trash-unsynced-warning on WorkspaceDeleteModal
    const nonActiveDirtyWs: WorkspaceDescriptor = {
      ...TEST_WORKSPACE,
      id: 'ws_cached_dirty_2',
      name: 'Offline Dirty DB',
    };
    await saveWorkspaceCacheBundle(
      {
        version: 1,
        accountEmail: 'tester@gmail.com',
        workspace: nonActiveDirtyWs,
        baseSnapshot: snap,
        localSnapshot: snap,
        syncMeta: { splitLineage: {}, pendingDriveOps: [], pendingAttachmentCount: 3 },
        lastSyncedAt: '2026-12-12T00:00:00Z',
        revision: 9,
      },
      { isClean: false, hasUnsyncedChanges: true, unsyncedCount: 3, staySignedIn: true },
    );
    useAppStore.setState({
      activeWorkspace: null,
      userProfile: { email: 'tester@gmail.com', name: 'Tester' },
      unsyncedCount: 0,
    });
    const deleteModalHtml = renderToStaticMarkup(
      createElement(WorkspaceDeleteModal, {
        workspace: nonActiveDirtyWs,
        mode: 'trash',
        onClose: () => {},
      }),
    );
    expect(deleteModalHtml).toContain('data-trash-unsynced-warning="true"');
    expect(deleteModalHtml).toContain('3 unsynced local changes');
  });
});
