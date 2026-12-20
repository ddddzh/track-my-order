import { readdirSync, readFileSync } from 'node:fs';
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
import { buildActionInbox, INBOX_SECTION_ORDER } from '../statusEngine';
import App from '../../App';
import {
  getInboxViewSessionState,
  resetInboxViewSessionState,
  toggleInboxInTransitExpanded,
  toggleInboxSectionCollapsed,
} from '../viewSessionState';
import {
  InboxView,
  dispatchInboxActionEffect,
  resolveExpiringSoonQuickAction,
  resolveInTransitQuickAction,
  resolveInboxRowTracking,
  resolveKeepOrReturnQuickAction,
  resolveMobileButtonLayout,
  resolveParcelScopedUnitChips,
  resolveReturnDropoffQuickAction,
  resolveReturnProcessingQuickAction,
  resolveReturnScopedUnitChips,
  resolveUnshippedQuickAction,
  type InboxActionHandlers,
} from '../../components/views/InboxView';

const REPO_ROOT = resolve(__dirname, '../../..');

// Reference date: 2026-12-12 12:00:00 UTC (calendar day 2026-12-12)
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

function extractRowSlice(html: string, testId: string): string {
  const marker = `data-testid="${testId}"`;
  const start = html.indexOf(marker);
  expect(start, `Missing row with ${marker}`).toBeGreaterThan(-1);
  const nextRow = html.indexOf('data-testid="inbox-row-', start + marker.length);
  const nextSection = html.indexOf('<section ', start + marker.length);
  const nextCardGroup = html.indexOf('data-inbox-card-group=', start + marker.length);
  const nextFold = html.indexOf('data-inbox-intransit-fold-toggle=', start + marker.length);
  const candidates = [nextRow, nextSection, nextCardGroup, nextFold].filter((i) => i > start);
  const end = candidates.length > 0 ? Math.min(...candidates) : html.length;
  return html.slice(start, end);
}

function splitDesktopAndMobile(rowHtml: string): { desktop: string; mobile: string } {
  const dIdx = rowHtml.indexOf('data-inbox-row-desktop="true"');
  const mIdx = rowHtml.indexOf('data-inbox-row-mobile="true"');
  expect(dIdx).toBeGreaterThan(-1);
  expect(mIdx).toBeGreaterThan(dIdx);
  return {
    desktop: rowHtml.slice(dIdx, mIdx),
    mobile: rowHtml.slice(mIdx),
  };
}

function extractSectionSlice(html: string, sectionKey: string): string {
  const marker = `data-inbox-section-block="${sectionKey}"`;
  const start = html.indexOf(marker);
  expect(start, `Missing section ${sectionKey}`).toBeGreaterThan(-1);
  const next = html.indexOf('data-inbox-section-block="', start + marker.length);
  return next === -1 ? html.slice(start) : html.slice(start, next);
}

const TEST_WORKSPACE: WorkspaceDescriptor = {
  id: 'ws_inbox_1',
  name: 'Inbox Test DB',
  mode: 'google',
  canEdit: true,
  isOwner: true,
  rootFolderId: 'folder_inbox_1',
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

function mountInboxState(
  snapshot: DatabaseSnapshot,
  extra: Partial<ReturnType<typeof useAppStore.getState>> = {},
) {
  useAppStore.setState({
    activeTab: 'inbox',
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
 * Rich multi-section Inbox dataset covering all 6 C3 sections + edge cases:
 * 1. Expiring Soon:
 *    - `ord_exp_decide`: single-item unsplit delivered undecided, 3d left (also in Keep or Return)
 *    - `ord_exp_dropoff`: active packed Mail return (has tracking that MUST NOT show), 2d overdue (also in Return Drop-off)
 * 2. Keep or Return:
 *    - `ord_exp_decide`: single-item unsplit (uniform `Pending ×1` chip!)
 *    - `ord_keep_multi`: multi-item (Pending ×2, Keep ×1), 25d left, custom title preserved verbatim
 * 3. Return Drop-off:
 *    - `ret_drop_mail` (`ord_exp_dropoff`): Mail packed w/ tracking `1ZDROP000012345678` (MUST NOT render tracking!)
 *    - `ret_drop_store` (`ord_drop_store`): In-Store pending, single-item, 20d left
 *    - `unbound:ord_drop_unbound`: Unbound return items (no ReturnRecord yet)
 * 4. Unshipped:
 *    - `shp_unship_pending` (`ord_unship_1`): pending shipment (with pre-gen tracking that MUST NOT show)
 *    - `unshipped:ord_unship_unassigned`: unassigned order items (no ShipmentRecord yet)
 * 5. In Transit:
 *    - `shp_transit_1` (`ord_transit_1`): canonical carrier `UPS Ground`, tracking `1Z999AA10123456784` -> `1Z999…6784`, multi-item
 *    - `shp_transit_notrack` (`ord_transit_notrack`): single-item, NO tracking
 *    - `shp_transit_decided` (`ord_transit_decided`): ALL items already decided (`keep`) -> MUST BE HIDDEN!
 * 6. Return Processing (grouped by canonical Credit Card entity):
 *    - `ret_proc_mail` (`ord_proc_1`): entity `ent_crd_sapphire` ("Chase Sapphire 4242"), raw card `"Old Chase"`, mail `shipped` w/ canonical carrier `FedEx Express` & tracking `9999888877776666`, refund `$85`
 *    - `ret_proc_store` (`ord_proc_2`): SAME entity `ent_crd_sapphire`, raw card `"Chase Sapphire 4242"`, in-store `return_completed` (with stale tracking that MUST NOT show!), refund `null` -> merges into Chase group (`$85.00+` desktop-only!)
 *    - `ret_proc_unknown` (`ord_proc_unknown`): empty card -> grouped under `No card specified`, refund `null` -> NO `Amount TBD`!
 */
function buildFullInboxSnapshot(): DatabaseSnapshot {
  const entities: EntityRecord[] = [
    makeEntity('ent_mer_nike', 'merchant', 'Nike Official'),
    makeEntity('ent_mer_ml', 'merchant', 'Marine Layer'),
    makeEntity('ent_mer_soccer', 'merchant', 'Soccer Pro'),
    makeEntity('ent_mer_uniqlo', 'merchant', 'Uniqlo US'),
    makeEntity('ent_crd_sapphire', 'payment_card', 'Chase Sapphire 4242'),
    makeEntity('ent_car_ups', 'carrier', 'UPS Ground'),
    makeEntity('ent_car_fedex', 'carrier', 'FedEx Express'),
  ];

  const orders: OrderRecord[] = [
    makeOrder({
      order_id: 'ord_exp_decide',
      merchant: 'old-nike.com',
      merchant_id: 'ent_mer_nike',
      title: '',
      order_number: 'NK-EXP-001',
      order_date: '2026-11-15',
      total_amount: 95.5,
      return_window_days: 30,
      return_window_anchor: 'delivery',
    }),
    makeOrder({
      order_id: 'ord_keep_multi',
      merchant: 'Marine Layer',
      merchant_id: 'ent_mer_ml',
      title: 'Custom Winter Haul',
      order_number: 'ML-KEEP-002',
      order_date: '2026-12-01',
      total_amount: 240,
      return_deadline: '2027-01-06',
    }),
    makeOrder({
      order_id: 'ord_exp_dropoff',
      merchant: 'soccer.com',
      merchant_id: 'ent_mer_soccer',
      title: '',
      order_number: 'SC-DROP-003',
      order_date: '2026-11-01',
      total_amount: 310,
      return_deadline: '2026-12-10', // 2d over
    }),
    makeOrder({
      order_id: 'ord_drop_store',
      merchant: 'Uniqlo US',
      merchant_id: 'ent_mer_uniqlo',
      title: '',
      order_number: 'UQ-STORE-004',
      order_date: '2026-12-01',
      total_amount: 49.9,
      return_deadline: '2027-01-01', // 20d left
    }),
    makeOrder({
      order_id: 'ord_drop_unbound',
      merchant: 'Patagonia',
      title: '',
      order_number: 'PT-UNB-005',
      order_date: '2026-12-01',
      total_amount: 199,
      return_deadline: '2027-01-10',
    }),
    makeOrder({
      order_id: 'ord_unship_1',
      merchant: 'ArcTeryx',
      title: '',
      order_number: 'AT-UNSH-006',
      order_date: '2026-12-10',
      total_amount: 450,
    }),
    makeOrder({
      order_id: 'ord_unship_unassigned',
      merchant: 'Lululemon',
      title: '',
      order_number: 'LL-UNAS-007',
      order_date: '2026-12-11',
      total_amount: 128,
    }),
    makeOrder({
      order_id: 'ord_transit_1',
      merchant: 'nike.com',
      merchant_id: 'ent_mer_nike',
      title: '',
      order_number: 'NK-TRN-008',
      order_date: '2026-12-09',
      total_amount: 215,
    }),
    makeOrder({
      order_id: 'ord_transit_notrack',
      merchant: 'Everlane',
      title: '',
      order_number: 'EV-TRN-009',
      order_date: '2026-12-10',
      total_amount: 88,
    }),
    makeOrder({
      order_id: 'ord_transit_decided',
      merchant: 'Hidden Parcel Co',
      title: 'Hidden Decided Parcel Order',
      order_number: 'HD-TRN-010',
      order_date: '2026-12-08',
      total_amount: 77,
    }),
    makeOrder({
      order_id: 'ord_proc_1',
      merchant: 'uniqlo.com',
      merchant_id: 'ent_mer_uniqlo',
      title: '',
      order_number: 'UQ-PRC-011',
      order_date: '2026-11-20',
      total_amount: 140,
      card: 'Old Chase',
      payment_card_id: 'ent_crd_sapphire',
      return_deadline: '2026-12-01', // expired, MUST NOT show countdown in Return Processing!
    }),
    makeOrder({
      order_id: 'ord_proc_2',
      merchant: 'Marine Layer',
      merchant_id: 'ent_mer_ml',
      title: '',
      order_number: 'ML-PRC-012',
      order_date: '2026-11-22',
      total_amount: 95,
      card: 'Chase Sapphire 4242',
      payment_card_id: 'ent_crd_sapphire',
    }),
    makeOrder({
      order_id: 'ord_proc_unknown',
      merchant: 'Zara',
      title: '',
      order_number: 'ZR-PRC-013',
      order_date: '2026-11-25',
      total_amount: 65,
      card: '',
      payment_card_id: '',
    }),
  ];

  const shipments: ShipmentRecord[] = [
    makeShipment({
      shipment_id: 'shp_exp_decide',
      order_id: 'ord_exp_decide',
      status: 'delivered',
      deliver_date: '2026-11-15', // +30d = 2026-12-15 -> 3d left!
    }),
    makeShipment({
      shipment_id: 'shp_keep_multi',
      order_id: 'ord_keep_multi',
      status: 'delivered',
      deliver_date: '2026-12-05',
    }),
    makeShipment({
      shipment_id: 'shp_unship_pending',
      order_id: 'ord_unship_1',
      status: 'pending',
      carrier: 'UPS',
      tracking_number: '1ZUNSHIP0000111122',
    }),
    makeShipment({
      shipment_id: 'shp_transit_1',
      order_id: 'ord_transit_1',
      status: 'shipped',
      carrier: 'UPS',
      carrier_id: 'ent_car_ups',
      tracking_number: '1Z999AA10123456784',
      ship_date: '2026-12-10',
    }),
    makeShipment({
      shipment_id: 'shp_transit_notrack',
      order_id: 'ord_transit_notrack',
      status: 'shipped',
      carrier: '',
      tracking_number: '',
      tracking_url: '',
      ship_date: '2026-12-11',
    }),
    makeShipment({
      shipment_id: 'shp_transit_decided',
      order_id: 'ord_transit_decided',
      status: 'shipped',
      carrier: 'UPS',
      tracking_number: '1ZHIDDEN0000999999',
      ship_date: '2026-12-09',
    }),
  ];

  const returns: ReturnRecord[] = [
    makeReturn({
      return_id: 'ret_drop_mail',
      order_id: 'ord_exp_dropoff',
      return_method: 'mail',
      status: 'packed',
      carrier: 'UPS',
      carrier_id: 'ent_car_ups',
      tracking_number: '1ZDROP000012345678',
      tracking_url: 'https://www.ups.com/track?tracknum=1ZDROP000012345678',
      refund_amount: 155,
    }),
    makeReturn({
      return_id: 'ret_drop_store',
      order_id: 'ord_drop_store',
      return_method: 'in_store',
      status: 'pending',
      refund_amount: null,
    }),
    makeReturn({
      return_id: 'ret_proc_mail',
      order_id: 'ord_proc_1',
      return_method: 'mail',
      status: 'shipped',
      carrier: 'FedEx',
      carrier_id: 'ent_car_fedex',
      tracking_number: '9999888877776666',
      refund_amount: 85,
    }),
    makeReturn({
      return_id: 'ret_proc_store',
      order_id: 'ord_proc_2',
      return_method: 'in_store',
      status: 'return_completed',
      tracking_number: '1ZSTALEINSTORE9999',
      refund_amount: null,
    }),
    makeReturn({
      return_id: 'ret_proc_unknown',
      order_id: 'ord_proc_unknown',
      return_method: 'mail',
      status: 'delivered',
      tracking_number: '',
      tracking_url: '',
      refund_amount: null,
    }),
  ];

  const items: ItemRecord[] = [
    // Single-item unsplit Keep or Return + Expiring Soon
    makeItem({
      item_id: 'itm_exp_1',
      order_id: 'ord_exp_decide',
      name: 'Pegasus 41',
      variant: 'Volt',
      size: '10',
      shipment_id: 'shp_exp_decide',
      decision: 'undecided',
    }),
    // Multi-item Keep or Return: Pending ×2, Keep ×1
    makeItem({
      item_id: 'itm_km_1',
      order_id: 'ord_keep_multi',
      name: 'Overshirt',
      size: 'L',
      quantity: 2,
      shipment_id: 'shp_keep_multi',
      decision: 'undecided',
    }),
    makeItem({
      item_id: 'itm_km_2',
      order_id: 'ord_keep_multi',
      name: 'Overshirt',
      size: 'M',
      quantity: 1,
      shipment_id: 'shp_keep_multi',
      decision: 'keep',
    }),
    // Expiring Soon + Return Drop-off Mail (multi-item: Return ×2, Keep ×1)
    makeItem({
      item_id: 'itm_ed_1',
      order_id: 'ord_exp_dropoff',
      name: 'Match Cleats',
      quantity: 2,
      decision: 'return',
      return_id: 'ret_drop_mail',
    }),
    makeItem({
      item_id: 'itm_ed_2',
      order_id: 'ord_exp_dropoff',
      name: 'Shin Guards',
      quantity: 1,
      decision: 'keep',
    }),
    // Return Drop-off In-Store (single-item)
    makeItem({
      item_id: 'itm_ds_1',
      order_id: 'ord_drop_store',
      name: 'Merino Crew',
      quantity: 1,
      decision: 'return',
      return_id: 'ret_drop_store',
    }),
    // Return Drop-off Unbound (no ReturnRecord yet)
    makeItem({
      item_id: 'itm_du_1',
      order_id: 'ord_drop_unbound',
      name: 'Nano Puff',
      quantity: 2,
      decision: 'return',
      return_id: '',
    }),
    // Unshipped pending shipment (multi-item)
    makeItem({
      item_id: 'itm_up_1',
      order_id: 'ord_unship_1',
      name: 'Beta Jacket',
      quantity: 2,
      shipment_id: 'shp_unship_pending',
      decision: 'undecided',
    }),
    // Unshipped unassigned order
    makeItem({
      item_id: 'itm_ua_1',
      order_id: 'ord_unship_unassigned',
      name: 'ABC Jogger',
      quantity: 1,
      shipment_id: '',
      decision: 'undecided',
    }),
    // In Transit multi-item (In Transit ×2, Unshipped ×1)
    makeItem({
      item_id: 'itm_tr_1',
      order_id: 'ord_transit_1',
      name: 'Tech Fleece',
      quantity: 2,
      shipment_id: 'shp_transit_1',
      decision: 'undecided',
    }),
    makeItem({
      item_id: 'itm_tr_2',
      order_id: 'ord_transit_1',
      name: 'Crew Socks',
      quantity: 1,
      shipment_id: '',
      decision: 'undecided',
    }),
    // In Transit single-item no tracking
    makeItem({
      item_id: 'itm_tr_nt',
      order_id: 'ord_transit_notrack',
      name: 'Cotton Tee',
      quantity: 1,
      shipment_id: 'shp_transit_notrack',
      decision: 'undecided',
    }),
    // In Transit fully decided parcel -> MUST BE HIDDEN!
    makeItem({
      item_id: 'itm_tr_dec',
      order_id: 'ord_transit_decided',
      name: 'Already Kept Shirt',
      quantity: 1,
      shipment_id: 'shp_transit_decided',
      decision: 'keep',
    }),
    // Return Processing Mail (single-item)
    makeItem({
      item_id: 'itm_pm_1',
      order_id: 'ord_proc_1',
      name: 'Down Vest',
      quantity: 1,
      decision: 'return',
      return_id: 'ret_proc_mail',
    }),
    // Return Processing In-Store (single-item)
    makeItem({
      item_id: 'itm_ps_1',
      order_id: 'ord_proc_2',
      name: 'Knit Polo',
      quantity: 1,
      decision: 'return',
      return_id: 'ret_proc_store',
    }),
    // Return Processing Unknown card (multi-item: Return ×2)
    makeItem({
      item_id: 'itm_pu_1',
      order_id: 'ord_proc_unknown',
      name: 'Linen Shirt',
      quantity: 2,
      decision: 'return',
      return_id: 'ret_proc_unknown',
    }),
  ];

  return makeSnapshot({ orders, items, shipments, returns, entities });
}

function buildManyInTransitSnapshot(parcelCount: number): DatabaseSnapshot {
  const orders: OrderRecord[] = [];
  const items: ItemRecord[] = [];
  const shipments: ShipmentRecord[] = [];

  for (let i = 1; i <= parcelCount; i += 1) {
    const orderId = `ord_tr_${i}`;
    const shpId = `shp_tr_${i}`;
    orders.push(
      makeOrder({
        order_id: orderId,
        merchant: `Shop ${i}`,
        title: `Shop ${i} | Jacket ${i}`,
        order_date: `2026-12-${String(Math.min(28, i)).padStart(2, '0')}`,
      }),
    );
    shipments.push(
      makeShipment({
        shipment_id: shpId,
        order_id: orderId,
        carrier: 'UPS',
        tracking_number: `1Z999AA1012345${String(i).padStart(4, '0')}`,
        status: 'shipped',
      }),
    );
    items.push(
      makeItem({
        item_id: `itm_tr_${i}`,
        order_id: orderId,
        shipment_id: shpId,
        name: `Jacket ${i}`,
        decision: 'undecided',
      }),
    );
  }

  return makeSnapshot({ orders, items, shipments });
}

afterEach(() => {
  useI18nStore.getState().setLocale('en');
  resetInboxViewSessionState();
  useAppStore.setState({
    activeTab: 'inbox',
    activeWorkspace: null,
    snapshot: null,
    entities: [],
    selectedOrderId: null,
    activeShipmentId: null,
    activeReturnId: null,
    busyMessage: null,
  });
});

describe('InboxView: Top Bar, 6 C3 Sections (A3 Headers), Empty 0 Skeletons & R3d Pruning', () => {
  it('renders NO count subtitle/pill next to title, ALL 6 C3 sections in exact order, and empty 0 skeletons with NO All clear/✓/empty box', () => {
    const emptySnap = makeSnapshot();
    mountInboxState(emptySnap);

    const html = renderToStaticMarkup(createElement(InboxView, { nowMs: NOW_MS }));

    // Top bar: title + + New Order kept, redundant subtitle and count pill removed
    expect(html).toContain('>Action Inbox<');
    expect(html).toContain('>New Order<');
    expect(html).not.toContain('Prioritized:');
    expect(html).not.toContain('0 pending');
    // NO "All caught up" / "All clear" / ✓ empty card box
    expect(html).not.toContain('All caught up');
    expect(html).not.toContain('All clear');
    expect(html).not.toContain('✓');

    // Exact 6 C3 section order, all visible with empty 0 single-line skeletons
    const sectionOrder = [
      'expiring_soon',
      'keep_or_return',
      'return_dropoff',
      'unshipped',
      'in_transit',
      'return_processing',
    ] as const;

    let prevIdx = -1;
    for (const key of sectionOrder) {
      const idx = html.indexOf(`data-inbox-section-block="${key}"`);
      expect(idx).toBeGreaterThan(prevIdx);
      prevIdx = idx;

      const slice = extractSectionSlice(html, key);
      expect(slice).toContain(`data-a3-section-header="true" data-a3-tone="${key}" data-a3-empty="true"`);
      expect(slice).toContain('data-a3-count-pill="true" data-a3-empty="true"');
      expect(slice).toContain('>0<');
      expect(slice).not.toContain('data-a3-collapse-chevron="true"');
      expect(slice).not.toContain('ios-card');
    }

    expect(html).toContain('>Expiring Soon<');
    expect(html).toContain('>Keep or Return<');
    expect(html).toContain('>Return Drop-off<');
    expect(html).toContain('>Unshipped<');
    expect(html).toContain('>In Transit<');
    expect(html).toContain('>Return Processing<');
    expect(hasNestedNativeButton(html)).toBe(false);

    // Chinese locale check for all 6 C3 section titles
    useI18nStore.getState().setLocale('zh-CN');
    const zhHtml = renderToStaticMarkup(createElement(InboxView, { nowMs: NOW_MS }));
    expect(zhHtml).toContain('>即将截止<');
    expect(zhHtml).toContain('>决定留退<');
    expect(zhHtml).toContain('>退货待寄<');
    expect(zhHtml).toContain('>待发货<');
    expect(zhHtml).toContain('>运输中<');
    expect(zhHtml).toContain('>退货处理中<');
    expect(zhHtml).not.toContain('所有订单均已处理完毕');
  });

  it('prunes R3d fields, resolves canonical titles, hides fully decided parcels, and guarantees ZERO nested <button>', () => {
    const snap = buildFullInboxSnapshot();
    mountInboxState(snap);

    const html = renderToStaticMarkup(createElement(InboxView, { nowMs: NOW_MS }));

    // Zero nested native <button> across the entire rendered Inbox
    expect(hasNestedNativeButton(html)).toBe(false);

    // Source-level sanity across InboxView and all extracted inbox/* child modules
    const inboxFiles = [
      resolve(REPO_ROOT, 'src/components/views/InboxView.tsx'),
      ...readdirSync(resolve(REPO_ROOT, 'src/components/views/inbox'))
        .filter((f) => /\.(ts|tsx)$/.test(f))
        .map((f) => resolve(REPO_ROOT, 'src/components/views/inbox', f)),
    ];
    for (const filePath of inboxFiles) {
      const source = readFileSync(filePath, 'utf8');
      expect(source).not.toContain('ReturnStatusBadge');
      expect(source).not.toContain('ReturnWindowBadge');
      expect(source).not.toContain('summarizeScopedItems');
      expect(source).not.toContain('formatUsd');
    }

    // Canonical merchant titles (auto-generated) & custom title preserved verbatim
    expect(html).toContain('Nike Official');
    expect(html).toContain('Custom Winter Haul');
    expect(html).toContain('Soccer Pro');
    expect(html).toContain('Uniqlo US');
    expect(html).not.toContain('old-nike.com');
    expect(html).not.toContain('Marine Layer | Custom Winter Haul');

    // R3d pruned fields MUST NOT appear anywhere (note: 2026-12-10 is return_deadline in S5a tooltip only)
    const visibleText = html.replace(/<[^>]+>/g, ' ');
    expect(html).not.toContain('NK-EXP-001');
    expect(html).not.toContain('ML-KEEP-002');
    expect(html).not.toContain('SC-DROP-003');
    expect(html).not.toContain('NK-TRN-008');
    expect(html).not.toContain('UQ-PRC-011');
    expect(html).not.toContain('2026-11-15');
    expect(html).not.toContain('2026-11-20');
    expect(html).not.toContain('2026-12-09');
    expect(visibleText).not.toContain('2026-12-10');
    expect(html).not.toContain('Shipped 2026-');
    expect(html).not.toContain('Amount TBD');
    expect(html).not.toContain('tap to review');
    expect(html).not.toContain('Kept');
    expect(html).not.toContain('lucide-mail');

    // Fully decided in-transit parcel MUST BE HIDDEN!
    expect(html).not.toContain('shp_transit_decided');
    expect(html).not.toContain('Hidden Decided Parcel Order');
    expect(html).not.toContain('1ZHID');
  });
});

describe('InboxView: Decoupled Desktop (196px LD1+S1) vs 375px Mobile LM Layouts & Per-Section Rules', () => {
  it('enforces exact Desktop alignment, Mobile LM Row 1/Row 2 rules, ZERO $ amounts on rows/mobile, and ZERO tracking in Return Drop-off', () => {
    const snap = buildFullInboxSnapshot();
    mountInboxState(snap);

    const html = renderToStaticMarkup(createElement(InboxView, { nowMs: NOW_MS }));

    // Helper: assert ZERO dollar amounts on BOTH desktop and mobile of any row
    const assertRowHasNoDollarAmounts = (rowHtml: string) => {
      expect(rowHtml).not.toMatch(/\$\d/);
      expect(rowHtml).not.toContain('Amount TBD');
    };

    // ------------------------------------------------------------------
    // 1. Keep or Return — Single-item unsplit (`ord_exp_decide`):
    //    - 0-step empty 196px desktop status column
    //    - Uniform `Pending ×1` unit chip
    //    - Urgent 3d S5a countdown
    //    - Green `Keep All` B5-4 button (`inline` desktop, `mobile-1line` w-[96px] min-h-[40px] mobile)
    //    - Mobile Row 1: Title + `›` hugging left, `S5a` exclusively on right
    // ------------------------------------------------------------------
    const keepSingleRow = extractRowSlice(html, 'inbox-row-keep_or_return-ord_exp_decide');
    assertRowHasNoDollarAmounts(keepSingleRow);
    const keepSingle = splitDesktopAndMobile(keepSingleRow);

    expect(keepSingle.desktop).toContain('data-inbox-status-col="true" data-inbox-section="keep_or_return" data-status-empty="true"');
    expect(keepSingle.desktop).toContain('w-[196px] shrink-0');
    expect(keepSingle.desktop).not.toContain('data-ld1-stepper="true"');
    expect(keepSingle.desktop).toContain('data-c1-chip="pending"');
    expect(keepSingle.desktop).toContain('×1');
    expect(keepSingle.desktop).not.toContain('data-u4b-tracking="true"');
    expect(keepSingle.desktop).toContain('data-s5a-countdown="true" data-s5a-tier="urgent"');
    expect(keepSingle.desktop).toContain('3d left');
    expect(keepSingle.desktop).toContain('data-b54-button="true" data-b54-tone="green" data-b54-layout="inline"');
    expect(keepSingle.desktop).toContain('>Keep All<');

    expect(keepSingle.mobile).toContain('data-lm-row="1"');
    expect(keepSingle.mobile).toContain('data-lm-title-group="true"');
    expect(keepSingle.mobile).toContain('data-u2b-chevron="true"');
    expect(keepSingle.mobile).toContain('data-lm-countdown-slot="true"');
    expect(keepSingle.mobile).toContain('3d left');
    // Chevron MUST appear inside title group BEFORE countdown slot (never swapped!)
    expect(keepSingle.mobile.indexOf('data-u2b-chevron="true"')).toBeLessThan(
      keepSingle.mobile.indexOf('data-lm-countdown-slot="true"'),
    );
    expect(keepSingle.mobile).toContain('data-lm-row="2" data-lm-left-lines="1"');
    expect(keepSingle.mobile).toContain('data-c1-chip="pending"');
    expect(keepSingle.mobile).toContain('data-b54-button="true" data-b54-tone="green" data-b54-layout="mobile-1line"');
    expect(keepSingle.mobile).toContain('w-[96px] min-h-[40px]');

    // ------------------------------------------------------------------
    // 2. Keep or Return — Multi-item (`ord_keep_multi`):
    //    - UnitChipsC1 (`Pending ×2`, `Keep ×1`), plenty S5a countdown (25d left), `mobile-1line` button
    // ------------------------------------------------------------------
    const keepMultiRow = extractRowSlice(html, 'inbox-row-keep_or_return-ord_keep_multi');
    assertRowHasNoDollarAmounts(keepMultiRow);
    const keepMulti = splitDesktopAndMobile(keepMultiRow);
    expect(keepMulti.desktop).toContain('data-c1-chip="pending"');
    expect(keepMulti.desktop).toContain('×2');
    expect(keepMulti.desktop).toContain('data-c1-chip="keep"');
    expect(keepMulti.desktop).toContain('×1');
    expect(keepMulti.desktop).toContain('data-s5a-countdown="true" data-s5a-tier="plenty"');
    expect(keepMulti.mobile).toContain('data-lm-row="2" data-lm-left-lines="1"');
    expect(keepMulti.mobile).toContain('data-b54-button="true" data-b54-tone="green" data-b54-layout="mobile-1line"');

    // ------------------------------------------------------------------
    // 3. Expiring Soon — Overdue Drop-off Return (`ord_exp_dropoff`):
    //    - Expired red S5a countdown (`2d over`), Mail Packed stepper (`parcel_box`), purple `Mailed` B5-4 button
    //    - ZERO tracking pill!
    //    - Mobile Row 2 has 2 left lines (stepper + chips) -> `mobile-2line` (`w-[96px] min-h-[45px] self-stretch`)
    // ------------------------------------------------------------------
    const expDropRow = extractRowSlice(html, 'inbox-row-expiring_soon-ord_exp_dropoff');
    assertRowHasNoDollarAmounts(expDropRow);
    const expDrop = splitDesktopAndMobile(expDropRow);
    expect(expDrop.desktop).toContain('data-ld1-icon="parcel_box"');
    expect(expDrop.desktop).toContain('data-c1-chip="return"');
    expect(expDrop.desktop).toContain('data-c1-chip="keep"');
    expect(expDrop.desktop).toContain('data-s5a-countdown="true" data-s5a-tier="expired"');
    expect(expDrop.desktop).toContain('2d over');
    expect(expDrop.desktop).toContain('data-b54-button="true" data-b54-tone="purple" data-b54-layout="inline"');
    expect(expDrop.desktop).toContain('>Mailed<');
    expect(expDrop.desktop).not.toContain('data-u4b-tracking="true"');
    expect(expDrop.desktop).not.toContain('1ZDRO');
    expect(expDrop.mobile).toContain('data-lm-row="2" data-lm-left-lines="2"');
    expect(expDrop.mobile).toContain('data-b54-button="true" data-b54-tone="purple" data-b54-layout="mobile-2line"');
    expect(expDrop.mobile).toContain('w-[96px] min-h-[45px] shrink-0 self-stretch');

    // ------------------------------------------------------------------
    // 4. Return Drop-off — Mail Packed (`ret_drop_mail`), In-Store (`ret_drop_store`), Unbound (`unbound:ord_drop_unbound`):
    //    - ZERO tracking pills across the ENTIRE Return Drop-off section (even though `ret_drop_mail` has tracking!)
    //    - Mail uses `parcel_box`, In-Store uses `storefront` + `data-ld1-rail="single"`
    //    - Purple `Mailed`, `Returned`, `Start Return` buttons
    //    - Return rows scope chips strictly to that return_id (e.g. `ret_drop_mail` shows `Return ×2` without `Keep ×1`)
    // ------------------------------------------------------------------
    const dropoffSection = extractSectionSlice(html, 'return_dropoff');
    expect(dropoffSection).not.toContain('data-u4b-tracking="true"');
    expect(dropoffSection).not.toContain('1ZDRO');
    expect(dropoffSection).not.toContain('lucide-mail');

    const dropMailRow = extractRowSlice(html, 'inbox-row-return_dropoff-ret_drop_mail');
    assertRowHasNoDollarAmounts(dropMailRow);
    expect(dropMailRow).toContain('data-ld1-icon="parcel_box"');
    expect(dropMailRow).toContain('data-c1-chip="return"');
    expect(dropMailRow).toContain('×2');
    expect(dropMailRow).not.toContain('data-c1-chip="keep"');
    expect(dropMailRow).toContain('data-b54-tone="purple"');
    expect(dropMailRow).toContain('>Mailed<');

    const dropStoreRow = extractRowSlice(html, 'inbox-row-return_dropoff-ret_drop_store');
    assertRowHasNoDollarAmounts(dropStoreRow);
    const dropStore = splitDesktopAndMobile(dropStoreRow);
    expect(dropStore.desktop).toContain('data-ld1-icon="storefront"');
    expect(dropStore.desktop).toContain('data-ld1-rail="single"');
    expect(dropStore.desktop).toContain('data-c1-chip="return"');
    expect(dropStore.desktop).toContain('×1');
    expect(dropStore.desktop).toContain('>Returned<');
    // Single-item store drop-off has 2 left lines (stepper + uniform Return ×1 chip) -> `mobile-2line`
    expect(dropStore.mobile).toContain('data-lm-row="2" data-lm-left-lines="2"');
    expect(dropStore.mobile).toContain('data-b54-layout="mobile-2line"');

    const dropUnboundRow = extractRowSlice(html, 'inbox-row-return_dropoff-unbound:ord_drop_unbound');
    assertRowHasNoDollarAmounts(dropUnboundRow);
    expect(dropUnboundRow).toContain('data-c1-chip="return"');
    expect(dropUnboundRow).toContain('data-b54-tone="purple"');
    expect(dropUnboundRow).toContain('>Start Return<');

    // ------------------------------------------------------------------
    // 5. Unshipped — Pending Shipment (`shp_unship_pending`) & Unassigned Order (`unshipped:ord_unship_unassigned`):
    //    - Deliveries `Ordered` truck stepper, NO tracking pill, NO countdown, blue `Shipped` / `Add Parcel` buttons
    // ------------------------------------------------------------------
    const unshipSection = extractSectionSlice(html, 'unshipped');
    expect(unshipSection).not.toContain('data-u4b-tracking="true"');
    expect(unshipSection).not.toContain('1ZUNSHIP');
    expect(unshipSection).not.toContain('data-s5a-countdown="true"');

    const unshipPendingRow = extractRowSlice(html, 'inbox-row-unshipped-shp_unship_pending');
    assertRowHasNoDollarAmounts(unshipPendingRow);
    expect(unshipPendingRow).toContain('data-ld1-icon="truck"');
    expect(unshipPendingRow).toContain('data-step-key="ordered" data-step-state="active"');
    expect(unshipPendingRow).toContain('data-c1-chip="unshipped"');
    expect(unshipPendingRow).toContain('×2');
    expect(unshipPendingRow).toContain('data-b54-tone="blue"');
    expect(unshipPendingRow).toContain('>Shipped<');

    const unshipUnassignedRow = extractRowSlice(html, 'inbox-row-unshipped-unshipped:ord_unship_unassigned');
    assertRowHasNoDollarAmounts(unshipUnassignedRow);
    const unshipUnassigned = splitDesktopAndMobile(unshipUnassignedRow);
    expect(unshipUnassigned.desktop).toContain('>Add Parcel<');
    // Mobile Row 1 has Title + › on left, NO countdown slot on right (`›` never moves to right corner!)
    expect(unshipUnassigned.mobile).toContain('data-lm-title-group="true"');
    expect(unshipUnassigned.mobile).toContain('data-u2b-chevron="true"');
    expect(unshipUnassigned.mobile).not.toContain('data-lm-countdown-slot="true"');

    // ------------------------------------------------------------------
    // 6. In Transit — Tracked multi-item (`shp_transit_1`) & No-tracking single-item (`shp_transit_notrack`):
    //    - Deliveries `In Transit` 2-step truck stepper (NO old 3-step bar!)
    //    - Canonical carrier `UPS Ground` + middle-truncated `1Z999…6784` + parcel-scoped `In Transit ×2` ONLY (NO `Unshipped ×1`!)
    //    - Blue `Delivered` B5-4 button (`mobile-2line` when stepper+meta, `mobile-1line` when stepper-only)
    // ------------------------------------------------------------------
    const transitTrackedRow = extractRowSlice(html, 'inbox-row-in_transit-shp_transit_1');
    assertRowHasNoDollarAmounts(transitTrackedRow);
    const transitTracked = splitDesktopAndMobile(transitTrackedRow);
    expect(transitTracked.desktop).toContain('data-ld1-icon="truck"');
    expect(transitTracked.desktop).toContain('data-step-key="in_transit" data-step-state="active"');
    expect(transitTracked.desktop).toContain('data-u4b-tracking="true"');
    expect(transitTracked.desktop).toContain('UPS Ground');
    expect(transitTracked.desktop).toContain('1Z999…6784');
    expect(transitTracked.desktop).toContain('data-c1-chip="in_transit"');
    expect(transitTracked.desktop).toContain('×2');
    expect(transitTracked.desktop).not.toContain('data-c1-chip="unshipped"');
    expect(transitTracked.desktop).toContain('data-b54-tone="blue"');
    expect(transitTracked.desktop).toContain('>Delivered<');
    expect(transitTracked.mobile).toContain('data-lm-row="2" data-lm-left-lines="2"');
    expect(transitTracked.mobile).toContain('data-b54-layout="mobile-2line"');
    expect(transitTracked.mobile).not.toContain('data-lm-countdown-slot="true"');

    const transitNoTrackRow = extractRowSlice(html, 'inbox-row-in_transit-shp_transit_notrack');
    assertRowHasNoDollarAmounts(transitNoTrackRow);
    const transitNoTrack = splitDesktopAndMobile(transitNoTrackRow);
    expect(transitNoTrack.desktop).not.toContain('data-u4b-tracking="true"');
    expect(transitNoTrack.desktop).not.toContain('No tracking');
    expect(transitNoTrack.desktop).toContain('data-c1-chip="in_transit"');
    expect(transitNoTrack.desktop).toContain('×1');
    expect(transitNoTrack.mobile).toContain('data-lm-row="2" data-lm-left-lines="2"');
    expect(transitNoTrack.mobile).toContain('data-b54-layout="mobile-2line"');

    // ------------------------------------------------------------------
    // 7. Return Processing — Grouped by canonical Credit Card entity ID:
    //    - `ent_crd_sapphire` merges `ord_proc_1` ("Old Chase") + `ord_proc_2` ("Chase Sapphire 4242") -> count `2`
    //    - Card group header refund total `$85.00+` is desktop-only (`hidden ... md:inline`)!
    //    - Unknown card group ("No card specified") placed LAST with NO `Amount TBD`!
    //    - Mail return shows canonical `FedEx Express` + truncated `99998…6666`, indigo `Delivered`, NO countdown
    //    - In-Store return shows 1-step `storefront` `Pending Refund`, NO stale tracking pill, indigo `Refunded`
    // ------------------------------------------------------------------
    const procSection = extractSectionSlice(html, 'return_processing');
    expect(procSection).not.toContain('data-s5a-countdown="true"');
    expect(procSection).not.toContain('Amount TBD');
    expect(procSection).not.toContain('Old Chase');

    const chaseIdx = procSection.indexOf('data-inbox-card-group="entity:ent_crd_sapphire"');
    const unknownIdx = procSection.indexOf('data-inbox-card-group="unknown"');
    expect(chaseIdx).toBeGreaterThan(-1);
    expect(unknownIdx).toBeGreaterThan(chaseIdx);

    const chaseGroupSlice = procSection.slice(chaseIdx, unknownIdx);
    expect(chaseGroupSlice).toContain('Chase Sapphire 4242');
    expect(chaseGroupSlice).toContain('data-card-group-count="true"');
    expect(chaseGroupSlice).toContain('>2<');
    // Desktop-only card group refund summary (`hidden ... md:inline`)
    expect(chaseGroupSlice).toContain('data-card-group-refund-total="true"');
    expect(chaseGroupSlice).toContain('hidden shrink-0');
    expect(chaseGroupSlice).toContain('md:inline');
    expect(chaseGroupSlice).toContain('$85.00+');

    const unknownGroupSlice = procSection.slice(unknownIdx);
    expect(unknownGroupSlice).toContain('No card specified');
    expect(unknownGroupSlice).not.toContain('data-card-group-refund-total="true"');
    expect(unknownGroupSlice).not.toMatch(/\$\d/);

    const procMailRow = extractRowSlice(html, 'inbox-row-return_processing-ret_proc_mail');
    assertRowHasNoDollarAmounts(procMailRow);
    const procMail = splitDesktopAndMobile(procMailRow);
    expect(procMail.desktop).toContain('data-ld1-icon="parcel_box"');
    expect(procMail.desktop).toContain('FedEx Express');
    expect(procMail.desktop).toContain('99998…6666');
    expect(procMail.desktop).toContain('data-c1-chip="return"');
    expect(procMail.desktop).toContain('×1');
    expect(procMail.desktop).toContain('data-b54-tone="indigo"');
    expect(procMail.desktop).toContain('>Delivered<');
    expect(procMail.mobile).toContain('data-lm-row="2" data-lm-left-lines="2"');
    expect(procMail.mobile).toContain('data-b54-layout="mobile-2line"');

    const procStoreRow = extractRowSlice(html, 'inbox-row-return_processing-ret_proc_store');
    assertRowHasNoDollarAmounts(procStoreRow);
    const procStore = splitDesktopAndMobile(procStoreRow);
    expect(procStore.desktop).toContain('data-ld1-icon="storefront"');
    expect(procStore.desktop).toContain('data-ld1-rail="single"');
    expect(procStore.desktop).not.toContain('data-u4b-tracking="true"');
    expect(procStore.desktop).not.toContain('1ZSTALE');
    expect(procStore.desktop).toContain('data-c1-chip="return"');
    expect(procStore.desktop).toContain('×1');
    expect(procStore.desktop).toContain('data-b54-tone="indigo"');
    expect(procStore.desktop).toContain('>Refunded<');
    expect(procStore.mobile).toContain('data-lm-row="2" data-lm-left-lines="2"');
    expect(procStore.mobile).toContain('data-b54-layout="mobile-2line"');

    // Pure helper direct verification for `resolveInboxRowTracking` & `resolveMobileButtonLayout`
    const entityMap = buildEntityMap(snap.entities ?? []);
    expect(
      resolveInboxRowTracking('return_dropoff', { ret: snap.returns[0] }, entityMap),
    ).toBeNull();
    expect(
      resolveInboxRowTracking('unshipped', { shipment: snap.shipments[2] }, entityMap),
    ).toBeNull();
    expect(
      resolveInboxRowTracking('return_processing', { ret: snap.returns[3] }, entityMap),
    ).toBeNull(); // in_store return never shows tracking
    expect(
      resolveInboxRowTracking('in_transit', { shipment: snap.shipments[3] }, entityMap),
    ).toEqual({
      carrier: 'UPS Ground',
      trackingNumber: '1Z999AA10123456784',
      trackingUrl: '',
    });

    expect(resolveMobileButtonLayout(0, false)).toEqual({
      leftLineCount: 0,
      buttonLayout: 'mobile-1line',
    });
    expect(resolveMobileButtonLayout(0, true)).toEqual({
      leftLineCount: 1,
      buttonLayout: 'mobile-1line',
    });
    expect(resolveMobileButtonLayout(1, false)).toEqual({
      leftLineCount: 1,
      buttonLayout: 'mobile-1line',
    });
    expect(resolveMobileButtonLayout(1, true)).toEqual({
      leftLineCount: 2,
      buttonLayout: 'mobile-2line',
    });
    expect(resolveMobileButtonLayout(2, false)).toEqual({
      leftLineCount: 2,
      buttonLayout: 'mobile-2line',
    });
  });

  it('scopes C1 chips per parcel and per return on multi-parcel and multi-return orders and drops chips when scoped units <= 1', () => {
    // Order 1: 2 In-Transit parcels + 2 Pending Unshipped shipments + 1 unassigned undecided item
    const ordMultiParcel = makeOrder({
      order_id: 'ord_mp',
      merchant: 'Split Ship Co',
      title: 'Split Ship Co | Multi Parcel Order',
    });
    const shpTransitTwo = makeShipment({
      shipment_id: 'shp_mp_tr_2',
      order_id: 'ord_mp',
      status: 'shipped',
      carrier: 'UPS',
      tracking_number: '',
    });
    const shpTransitOne = makeShipment({
      shipment_id: 'shp_mp_tr_1',
      order_id: 'ord_mp',
      status: 'shipped',
      carrier: '',
      tracking_number: '',
    });
    const shpPendingThree = makeShipment({
      shipment_id: 'shp_mp_un_3',
      order_id: 'ord_mp',
      status: 'pending',
    });
    const shpPendingOne = makeShipment({
      shipment_id: 'shp_mp_un_1',
      order_id: 'ord_mp',
      status: 'pending',
    });

    // Order 2: Multiple returns across Return Drop-off & Return Processing (2/1/3/1+cancelled)
    const ordMultiReturn = makeOrder({
      order_id: 'ord_mr',
      merchant: 'Split Return Co',
      title: 'Split Return Co | Multi Return Order',
      card: 'Amex Gold',
      return_deadline: '2026-12-28',
    });
    const retDropTwo = makeReturn({
      return_id: 'ret_mr_drop_2',
      order_id: 'ord_mr',
      return_method: 'mail',
      status: 'requested',
    });
    const retDropOne = makeReturn({
      return_id: 'ret_mr_drop_1',
      order_id: 'ord_mr',
      return_method: 'mail',
      status: 'packed',
    });
    const retProcThree = makeReturn({
      return_id: 'ret_mr_proc_3',
      order_id: 'ord_mr',
      return_method: 'mail',
      status: 'shipped',
      tracking_number: '',
    });
    const retProcOne = makeReturn({
      return_id: 'ret_mr_proc_1',
      order_id: 'ord_mr',
      return_method: 'in_store',
      status: 'return_completed',
    });

    const items: ItemRecord[] = [
      // shp_mp_tr_2: 2 undecided + 1 already kept + 1 bound in return -> scoped undecided count is strictly 2!
      makeItem({
        item_id: 'itm_mp_1',
        order_id: 'ord_mp',
        shipment_id: 'shp_mp_tr_2',
        quantity: 2,
        decision: 'undecided',
      }),
      makeItem({
        item_id: 'itm_mp_2',
        order_id: 'ord_mp',
        shipment_id: 'shp_mp_tr_2',
        quantity: 1,
        decision: 'keep',
      }),
      // shp_mp_tr_1: 1 undecided -> scoped count 1 (<= 1 -> chip dropped!)
      makeItem({
        item_id: 'itm_mp_3',
        order_id: 'ord_mp',
        shipment_id: 'shp_mp_tr_1',
        quantity: 1,
        decision: 'undecided',
      }),
      // shp_mp_un_3: 3 undecided -> Unshipped ×3
      makeItem({
        item_id: 'itm_mp_4',
        order_id: 'ord_mp',
        shipment_id: 'shp_mp_un_3',
        quantity: 3,
        decision: 'undecided',
      }),
      // shp_mp_un_1: 1 undecided -> chip dropped!
      makeItem({
        item_id: 'itm_mp_5',
        order_id: 'ord_mp',
        shipment_id: 'shp_mp_un_1',
        quantity: 1,
        decision: 'undecided',
      }),
      // Unassigned undecided item on ord_mp (kept only on order-level unassigned row)
      makeItem({
        item_id: 'itm_mp_6',
        order_id: 'ord_mp',
        shipment_id: '',
        quantity: 1,
        decision: 'undecided',
      }),
      // Multi-return items on ord_mr
      makeItem({
        item_id: 'itm_mr_1',
        order_id: 'ord_mr',
        quantity: 2,
        decision: 'return',
        return_id: 'ret_mr_drop_2',
      }),
      makeItem({
        item_id: 'itm_mr_2',
        order_id: 'ord_mr',
        quantity: 1,
        decision: 'return',
        return_id: 'ret_mr_drop_1',
      }),
      makeItem({
        item_id: 'itm_mr_3',
        order_id: 'ord_mr',
        quantity: 3,
        decision: 'return',
        return_id: 'ret_mr_proc_3',
      }),
      makeItem({
        item_id: 'itm_mr_4',
        order_id: 'ord_mr',
        quantity: 1,
        decision: 'return',
        return_id: 'ret_mr_proc_1',
      }),
      // Cancelled item with return_id must NOT inflate ret_mr_proc_1 above 1
      makeItem({
        item_id: 'itm_mr_5',
        order_id: 'ord_mr',
        quantity: 2,
        decision: 'cancelled',
        return_id: 'ret_mr_proc_1',
      }),
      // Kept item on ord_mr must NOT leak onto any return row
      makeItem({
        item_id: 'itm_mr_6',
        order_id: 'ord_mr',
        quantity: 1,
        decision: 'keep',
      }),
    ];

    const snap = makeSnapshot({
      orders: [ordMultiParcel, ordMultiReturn],
      items,
      shipments: [shpTransitTwo, shpTransitOne, shpPendingThree, shpPendingOne],
      returns: [retDropTwo, retDropOne, retProcThree, retProcOne],
    });

    mountInboxState(snap);
    const html = renderToStaticMarkup(createElement(InboxView, { nowMs: NOW_MS }));

    // In Transit parcel rows: `shp_mp_tr_2` gets ONLY `In Transit ×2`, `shp_mp_tr_1` gets `In Transit ×1`
    const tr2 = splitDesktopAndMobile(extractRowSlice(html, 'inbox-row-in_transit-shp_mp_tr_2'));
    expect(tr2.desktop).toContain('data-c1-chip="in_transit"');
    expect(tr2.desktop).toContain('×2');
    expect(tr2.desktop).not.toContain('×3');
    expect(tr2.desktop).not.toContain('data-c1-chip="unshipped"');
    expect(tr2.desktop).not.toContain('data-c1-chip="keep"');
    expect(tr2.mobile).toContain('data-lm-row="2" data-lm-left-lines="2"');
    expect(tr2.mobile).toContain('data-b54-layout="mobile-2line"');

    const tr1 = splitDesktopAndMobile(extractRowSlice(html, 'inbox-row-in_transit-shp_mp_tr_1'));
    expect(tr1.desktop).toContain('data-c1-chip="in_transit"');
    expect(tr1.desktop).toContain('×1');
    expect(tr1.desktop).not.toContain('data-c1-chip="unshipped"');
    expect(tr1.mobile).toContain('data-lm-row="2" data-lm-left-lines="2"');
    expect(tr1.mobile).toContain('data-b54-layout="mobile-2line"');

    // Unshipped pending shipment rows: `shp_mp_un_3` gets ONLY `Unshipped ×3`, `shp_mp_un_1` gets `Unshipped ×1`
    const un3 = splitDesktopAndMobile(extractRowSlice(html, 'inbox-row-unshipped-shp_mp_un_3'));
    expect(un3.desktop).toContain('data-c1-chip="unshipped"');
    expect(un3.desktop).toContain('×3');
    expect(un3.desktop).not.toContain('data-c1-chip="in_transit"');
    expect(un3.desktop).not.toContain('data-c1-chip="keep"');

    const un1 = splitDesktopAndMobile(extractRowSlice(html, 'inbox-row-unshipped-shp_mp_un_1'));
    expect(un1.desktop).toContain('data-c1-chip="unshipped"');
    expect(un1.desktop).toContain('×1');
    expect(un1.desktop).not.toContain('data-c1-chip="in_transit"');
    expect(un1.mobile).toContain('data-lm-row="2" data-lm-left-lines="2"');
    expect(un1.mobile).toContain('data-b54-layout="mobile-2line"');

    // Return Drop-off return rows: `ret_mr_drop_2` gets ONLY `Return ×2`, `ret_mr_drop_1` gets `Return ×1`
    const rd2 = splitDesktopAndMobile(extractRowSlice(html, 'inbox-row-return_dropoff-ret_mr_drop_2'));
    expect(rd2.desktop).toContain('data-c1-chip="return"');
    expect(rd2.desktop).toContain('×2');
    expect(rd2.desktop).not.toContain('×7');
    expect(rd2.desktop).not.toContain('data-c1-chip="keep"');

    const rd1 = splitDesktopAndMobile(extractRowSlice(html, 'inbox-row-return_dropoff-ret_mr_drop_1'));
    expect(rd1.desktop).toContain('data-c1-chip="return"');
    expect(rd1.desktop).toContain('×1');
    expect(rd1.desktop).not.toContain('data-c1-chip="keep"');
    expect(rd1.mobile).toContain('data-lm-row="2" data-lm-left-lines="2"');

    // Return Processing rows: `ret_mr_proc_3` gets ONLY `Return ×3`, `ret_mr_proc_1` gets `Return ×1`
    const rp3 = splitDesktopAndMobile(
      extractRowSlice(html, 'inbox-row-return_processing-ret_mr_proc_3'),
    );
    expect(rp3.desktop).toContain('data-c1-chip="return"');
    expect(rp3.desktop).toContain('×3');
    expect(rp3.desktop).not.toContain('×7');
    expect(rp3.desktop).not.toContain('data-c1-chip="keep"');

    const rp1 = splitDesktopAndMobile(
      extractRowSlice(html, 'inbox-row-return_processing-ret_mr_proc_1'),
    );
    expect(rp1.desktop).toContain('data-c1-chip="return"');
    expect(rp1.desktop).toContain('×1');
    expect(rp1.desktop).not.toContain('data-c1-chip="keep"');
    expect(rp1.mobile).toContain('data-lm-row="2" data-lm-left-lines="2"');
    expect(rp1.mobile).toContain('data-b54-layout="mobile-2line"');

    // Direct helper unit tests (including undecided item bound in a ReturnRecord & zh-CN localization)
    const retMap = new Map(snap.returns.map((r) => [r.return_id, r]));
    const boundUndecidedInReturn = makeItem({
      item_id: 'itm_bound_ret',
      order_id: 'ord_mp',
      shipment_id: 'shp_mp_tr_1',
      quantity: 2,
      decision: 'undecided',
      return_id: 'ret_mr_drop_2',
    });
    expect(
      resolveParcelScopedUnitChips(
        'shp_mp_tr_1',
        'in_transit',
        [...items, boundUndecidedInReturn],
        retMap,
        'en',
      ),
    ).toEqual([
      { kind: 'in_transit', label: 'In Transit', count: 1, text: 'In Transit ×1', emphasis: 'accent' },
    ]); // boundUndecidedInReturn is excluded, leaving only 1 undecided unit -> In Transit ×1
    expect(
      resolveParcelScopedUnitChips('shp_mp_tr_2', 'in_transit', items, retMap, 'zh-CN'),
    ).toEqual([
      { kind: 'in_transit', label: '运输中', count: 2, text: '运输中 ×2', emphasis: 'accent' },
    ]);
    expect(
      resolveParcelScopedUnitChips('shp_mp_un_3', 'unshipped', items, retMap, 'zh-CN'),
    ).toEqual([
      { kind: 'unshipped', label: '待发货', count: 3, text: '待发货 ×3', emphasis: 'accent' },
    ]);
    expect(resolveReturnScopedUnitChips('ret_mr_proc_3', items, 'zh-CN')).toEqual([
      { kind: 'return', label: '退货', count: 3, text: '退货 ×3', emphasis: 'accent' },
    ]);
    expect(resolveReturnScopedUnitChips('ret_mr_proc_1', items, 'en')).toEqual([
      { kind: 'return', label: 'Return', count: 1, text: 'Return ×1', emphasis: 'accent' },
    ]);
    expect(resolveReturnScopedUnitChips('ret_nonexistent', items, 'en')).toEqual([]);
  });
});

describe('InboxView: In Transit >5 Folding, Read-Only Mode & Per-Workspace Session Persistence', () => {
  it('folds >5 In Transit parcels to first 5 + Show all (N), expands cleanly to Show less, and omits toggle when <= 5', () => {
    // <= 5 parcels: NO fold toggle
    mountInboxState(buildManyInTransitSnapshot(5));
    const fiveHtml = renderToStaticMarkup(createElement(InboxView, { nowMs: NOW_MS }));
    expect(fiveHtml).toContain('data-testid="inbox-row-in_transit-shp_tr_5"');
    expect(fiveHtml).not.toContain('data-inbox-intransit-fold-toggle="true"');

    // 7 parcels, default folded -> shows 5 + `Show all (7)`, header count pill still shows `7`
    mountInboxState(buildManyInTransitSnapshot(7));
    const foldedHtml = renderToStaticMarkup(createElement(InboxView, { nowMs: NOW_MS }));
    const foldedSection = extractSectionSlice(foldedHtml, 'in_transit');
    expect(foldedSection).toContain('>7<');
    expect(foldedSection).toContain('data-testid="inbox-row-in_transit-shp_tr_1"');
    expect(foldedSection).toContain('data-testid="inbox-row-in_transit-shp_tr_5"');
    expect(foldedSection).not.toContain('data-testid="inbox-row-in_transit-shp_tr_6"');
    expect(foldedSection).not.toContain('data-testid="inbox-row-in_transit-shp_tr_7"');
    expect(foldedSection).toContain('data-inbox-intransit-fold-toggle="true" aria-expanded="false"');
    expect(foldedSection).toContain('Show all (7)');
    expect(hasNestedNativeButton(foldedHtml)).toBe(false);

    // 7 parcels, expanded -> shows all 7 + `Show less`
    const expandedHtml = renderToStaticMarkup(
      createElement(InboxView, { nowMs: NOW_MS, initialInTransitExpanded: true }),
    );
    const expandedSection = extractSectionSlice(expandedHtml, 'in_transit');
    expect(expandedSection).toContain('data-testid="inbox-row-in_transit-shp_tr_6"');
    expect(expandedSection).toContain('data-testid="inbox-row-in_transit-shp_tr_7"');
    expect(expandedSection).toContain('data-inbox-intransit-fold-toggle="true" aria-expanded="true"');
    expect(expandedSection).toContain('Show less');

    // Chinese locale fold strings
    useI18nStore.getState().setLocale('zh-CN');
    const zhFolded = renderToStaticMarkup(createElement(InboxView, { nowMs: NOW_MS }));
    expect(zhFolded).toContain('展开全部（7）');
    const zhExpanded = renderToStaticMarkup(
      createElement(InboxView, { nowMs: NOW_MS, initialInTransitExpanded: true }),
    );
    expect(zhExpanded).toContain('收起');
  });

  it('respects read-only mode (canEdit: false) and busy disabled state cleanly', () => {
    const snap = buildFullInboxSnapshot();

    // Read-only workspace: NO + New Order, NO B5-4 quick action buttons, single-item Keep or Return omits empty mobile Row 2
    mountInboxState(snap, {
      activeWorkspace: { ...TEST_WORKSPACE, canEdit: false, isOwner: false },
    });
    const roHtml = renderToStaticMarkup(createElement(InboxView, { nowMs: NOW_MS }));
    expect(roHtml).not.toContain('>New Order<');
    expect(roHtml).not.toContain('data-b54-button="true"');
    expect(roHtml).not.toContain('data-inbox-action-slot="desktop"');
    expect(hasNestedNativeButton(roHtml)).toBe(false);

    // Single-item Keep or Return row in read-only mode still renders uniform Pending ×1 chip in mobile Row 2 without action button
    const roKeepSingle = splitDesktopAndMobile(
      extractRowSlice(roHtml, 'inbox-row-keep_or_return-ord_exp_decide'),
    );
    expect(roKeepSingle.mobile).toContain('data-lm-row="1"');
    expect(roKeepSingle.mobile).toContain('data-lm-row="2" data-lm-left-lines="1"');
    expect(roKeepSingle.mobile).toContain('data-c1-chip="pending"');
    expect(roKeepSingle.mobile).not.toContain('data-b54-button="true"');

    // Editable + busyMessage: B5-4 buttons render disabled
    mountInboxState(snap, { busyMessage: 'Syncing...' });
    const busyHtml = renderToStaticMarkup(createElement(InboxView, { nowMs: NOW_MS }));
    expect(busyHtml).toContain('data-b54-button="true"');
    expect(busyHtml).toContain('disabled=""');
  });

  it('persists collapsed sections and In Transit showAll per workspace across tab switches (Inbox -> Orders -> Inbox)', () => {
    const snap = buildManyInTransitSnapshot(7);
    // Add a keep_or_return order too so we can collapse it and verify persistence
    snap.orders.push(
      makeOrder({
        order_id: 'ord_persist_keep',
        merchant: 'Persist Shop',
        title: 'Persist Shop | Wool Coat',
      }),
    );
    snap.shipments.push(
      makeShipment({
        shipment_id: 'shp_persist_deliv',
        order_id: 'ord_persist_keep',
        status: 'delivered',
        deliver_date: '2026-12-10',
      }),
    );
    snap.items.push(
      makeItem({
        item_id: 'itm_persist_keep',
        order_id: 'ord_persist_keep',
        shipment_id: 'shp_persist_deliv',
        decision: 'undecided',
      }),
    );

    mountInboxState(snap, { activeTab: 'inbox' });

    // 1. Drive actual toggle helpers used by InboxView handlers (`toggleSection` & `toggleInTransitExpanded`)
    const collapsedAfterHide = toggleInboxSectionCollapsed(
      TEST_WORKSPACE.id,
      {},
      'keep_or_return',
    );
    expect(collapsedAfterHide).toEqual({ keep_or_return: true });
    expect(getInboxViewSessionState(TEST_WORKSPACE.id)).toEqual({
      collapsedSections: { keep_or_return: true },
      inTransitExpanded: false,
    });

    const expandedAfterShowAll = toggleInboxInTransitExpanded(TEST_WORKSPACE.id, false);
    expect(expandedAfterShowAll).toBe(true);
    expect(getInboxViewSessionState(TEST_WORKSPACE.id)).toEqual({
      collapsedSections: { keep_or_return: true },
      inTransitExpanded: true,
    });

    // Empty workspaceId computes next state without writing a bogus '' entry into the session map
    expect(toggleInboxSectionCollapsed('', {}, 'unshipped')).toEqual({ unshipped: true });
    expect(toggleInboxInTransitExpanded('', false)).toBe(true);
    expect(getInboxViewSessionState('')).toBeUndefined();

    // 2. Switch Inbox -> Orders (unmounts InboxView inside App)
    useAppStore.getState().setActiveTab('orders');
    const ordersHtml = renderToStaticMarkup(createElement(App));
    expect(ordersHtml).not.toContain('data-inbox-view="true"');
    expect(ordersHtml).toContain('data-orders-subview="main"');

    // 3. Switch Orders -> Inbox (remounts InboxView with NO initial* props -> restores session state!)
    useAppStore.getState().setActiveTab('inbox');
    const remountedHtml = renderToStaticMarkup(createElement(App));
    expect(remountedHtml).toContain('data-inbox-view="true"');
    expect(remountedHtml).toContain(
      'aria-expanded="false" aria-controls="inbox-section-keep_or_return"',
    );
    expect(remountedHtml).not.toContain('data-testid="inbox-row-keep_or_return-ord_persist_keep"');
    expect(remountedHtml).toContain('data-testid="inbox-row-in_transit-shp_tr_7"');
    expect(remountedHtml).toContain('data-inbox-intransit-fold-toggle="true" aria-expanded="true"');
    expect(remountedHtml).toContain('Show less');

    // 4. Switching to a different workspace isolates session state cleanly
    mountInboxState(snap, {
      activeTab: 'inbox',
      activeWorkspace: { ...TEST_WORKSPACE, id: 'ws_inbox_other', name: 'Other Inbox DB' },
    });
    const otherWsHtml = renderToStaticMarkup(createElement(App));
    expect(otherWsHtml).toContain(
      'aria-expanded="true" aria-controls="inbox-section-keep_or_return"',
    );
    expect(otherWsHtml).toContain('data-testid="inbox-row-keep_or_return-ord_persist_keep"');
    expect(otherWsHtml).not.toContain('data-testid="inbox-row-in_transit-shp_tr_7"');
    expect(otherWsHtml).toContain('data-inbox-intransit-fold-toggle="true" aria-expanded="false"');
    expect(otherWsHtml).toContain('Show all (7)');

    // 5. Toggling back restores expanded `keep_or_return` and folded `in_transit` on remount
    const collapsedAfterReopen = toggleInboxSectionCollapsed(
      TEST_WORKSPACE.id,
      collapsedAfterHide,
      'keep_or_return',
    );
    expect(collapsedAfterReopen).toEqual({ keep_or_return: false });
    const expandedAfterShowLess = toggleInboxInTransitExpanded(
      TEST_WORKSPACE.id,
      expandedAfterShowAll,
    );
    expect(expandedAfterShowLess).toBe(false);
    expect(getInboxViewSessionState(TEST_WORKSPACE.id)).toEqual({
      collapsedSections: { keep_or_return: false },
      inTransitExpanded: false,
    });

    mountInboxState(snap, { activeTab: 'inbox', activeWorkspace: TEST_WORKSPACE });
    const restoredDefaultHtml = renderToStaticMarkup(createElement(App));
    expect(restoredDefaultHtml).toContain(
      'aria-expanded="true" aria-controls="inbox-section-keep_or_return"',
    );
    expect(restoredDefaultHtml).toContain('data-testid="inbox-row-keep_or_return-ord_persist_keep"');
    expect(restoredDefaultHtml).not.toContain('data-testid="inbox-row-in_transit-shp_tr_7"');
    expect(restoredDefaultHtml).toContain('Show all (7)');
  });
});

describe('InboxView: Quick Action Resolution & Domain Transition Dispatch Wiring', () => {
  function makeMockHandlers(): InboxActionHandlers & {
    setItemsDecision: ReturnType<typeof vi.fn>;
    updateReturnStatus: ReturnType<typeof vi.fn>;
    openCreateReturn: ReturnType<typeof vi.fn>;
    openCreateShipment: ReturnType<typeof vi.fn>;
    openShipmentTransition: ReturnType<typeof vi.fn>;
    openReturnTransition: ReturnType<typeof vi.fn>;
    openConfirmRefund: ReturnType<typeof vi.fn>;
  } {
    return {
      setItemsDecision: vi.fn(),
      updateReturnStatus: vi.fn(),
      openCreateReturn: vi.fn(),
      openCreateShipment: vi.fn(),
      openShipmentTransition: vi.fn(),
      openReturnTransition: vi.fn(),
      openConfirmRefund: vi.fn(),
    };
  }

  it('wires every section quick action to its exact domain transition / modal with proper B5-4 tone and guards canEdit/isBusy', () => {
    const snap = buildFullInboxSnapshot();
    // Add extra returns to cover every mail/in-store status step (`pending`, `requested`, `delivered`, `return_completed`)
    const ordSteps = makeOrder({
      order_id: 'ord_steps',
      merchant: 'Steps Store',
      return_deadline: '2026-12-14', // 2d left -> Expiring Soon too
    });
    const retPendingMail = makeReturn({
      return_id: 'ret_step_pending',
      order_id: 'ord_steps',
      return_method: 'mail',
      status: 'pending',
    });
    const retRequestedMail = makeReturn({
      return_id: 'ret_step_requested',
      order_id: 'ord_steps',
      return_method: 'mail',
      status: 'requested',
    });
    const retProcessedMail = makeReturn({
      return_id: 'ret_step_completed',
      order_id: 'ord_steps',
      return_method: 'mail',
      status: 'return_completed',
    });
    const itmSteps = [
      makeItem({ item_id: 'itm_st_1', order_id: 'ord_steps', decision: 'return', return_id: 'ret_step_pending' }),
      makeItem({ item_id: 'itm_st_2', order_id: 'ord_steps', decision: 'return', return_id: 'ret_step_requested' }),
      makeItem({ item_id: 'itm_st_3', order_id: 'ord_steps', decision: 'return', return_id: 'ret_step_completed' }),
    ];

    snap.orders.push(ordSteps);
    snap.returns.push(retPendingMail, retRequestedMail, retProcessedMail);
    snap.items.push(...itmSteps);

    const inbox = buildActionInbox(
      snap.orders,
      snap.items,
      snap.shipments,
      snap.returns,
      NOW_MS,
      'en',
      snap.entities,
    );

    const shipmentById = new Map(snap.shipments.map((s) => [s.shipment_id, s]));
    const returnById = new Map(snap.returns.map((r) => [r.return_id, r]));
    const itemsByOrder = new Map<string, ItemRecord[]>();
    const returnsByOrder = new Map<string, ReturnRecord[]>();
    for (const i of snap.items) {
      itemsByOrder.set(i.order_id, [...(itemsByOrder.get(i.order_id) ?? []), i]);
    }
    for (const r of snap.returns) {
      returnsByOrder.set(r.order_id, [...(returnsByOrder.get(r.order_id) ?? []), r]);
    }

    const handlers = makeMockHandlers();
    const editable = { canEdit: true, isBusy: false };

    // 1. Keep or Return -> Keep All (green) -> calls setItemsDecision strictly with deliveredUndecidedItemIds
    const keepEntry = inbox.sections.keep_or_return.find(
      (e) => e.order.order_id === 'ord_keep_multi',
    )!;
    const keepAction = resolveKeepOrReturnQuickAction(keepEntry, 'en')!;
    expect(keepAction.tone).toBe('green');
    expect(keepAction.label).toBe('Keep All');
    expect(dispatchInboxActionEffect(keepAction.effect, handlers, editable)).toBe(true);
    expect(handlers.setItemsDecision).toHaveBeenCalledWith(['itm_km_1'], 'keep');

    // 2. Expiring Soon (undecided) -> Keep All (green)
    const expDecide = inbox.sections.expiring_soon.find(
      (e) => e.order.order_id === 'ord_exp_decide',
    )!;
    const expDecideAction = resolveExpiringSoonQuickAction(
      expDecide,
      itemsByOrder.get('ord_exp_decide') ?? [],
      returnsByOrder.get('ord_exp_decide') ?? [],
      returnById,
      'Nike Official | Pegasus 41',
      'en',
    )!;
    expect(expDecideAction.tone).toBe('green');
    expect(expDecideAction.effect).toEqual({ type: 'keep_all', itemIds: ['itm_exp_1'] });

    // 3. Expiring Soon (active mail drop-off packed) -> Mailed (purple) -> ReturnTransitionSheet('shipped')
    const expDrop = inbox.sections.expiring_soon.find(
      (e) => e.order.order_id === 'ord_exp_dropoff',
    )!;
    const expDropAction = resolveExpiringSoonQuickAction(
      expDrop,
      itemsByOrder.get('ord_exp_dropoff') ?? [],
      returnsByOrder.get('ord_exp_dropoff') ?? [],
      returnById,
      'Soccer Pro | Match Cleats',
      'en',
    )!;
    expect(expDropAction.tone).toBe('purple');
    expect(expDropAction.label).toBe('Mailed');
    expect(dispatchInboxActionEffect(expDropAction.effect, handlers, editable)).toBe(true);
    expect(handlers.openReturnTransition).toHaveBeenCalledWith(
      expect.objectContaining({ dialogKind: 'shipped' }),
    );

    // 4. Return Drop-off: mail pending -> ReturnTransitionSheet('requested'), mail requested -> direct ('packed'), in-store pending -> ReturnTransitionSheet('in_store_completed'), unbound -> ReturnFormSheet
    const dropPending = inbox.sections.return_dropoff.find((e) => e.id === 'ret_step_pending')!;
    const dropPendingAct = resolveReturnDropoffQuickAction(
      dropPending,
      itemsByOrder.get('ord_steps') ?? [],
      returnById,
      'Steps Store',
      'en',
    )!;
    expect(dropPendingAct.tone).toBe('purple');
    expect(dropPendingAct.label).toBe('Requested');
    dispatchInboxActionEffect(dropPendingAct.effect, handlers, editable);
    expect(handlers.openReturnTransition).toHaveBeenCalledWith(
      expect.objectContaining({ dialogKind: 'requested' }),
    );

    const dropReq = inbox.sections.return_dropoff.find((e) => e.id === 'ret_step_requested')!;
    const dropReqAct = resolveReturnDropoffQuickAction(
      dropReq,
      itemsByOrder.get('ord_steps') ?? [],
      returnById,
      'Steps Store',
      'en',
    )!;
    expect(dropReqAct.tone).toBe('purple');
    expect(dropReqAct.label).toBe('Packed');
    dispatchInboxActionEffect(dropReqAct.effect, handlers, editable);
    expect(handlers.updateReturnStatus).toHaveBeenCalledWith('ret_step_requested', 'packed', {
      recordDate: false,
    });

    const dropStore = inbox.sections.return_dropoff.find((e) => e.id === 'ret_drop_store')!;
    const dropStoreAct = resolveReturnDropoffQuickAction(
      dropStore,
      itemsByOrder.get('ord_drop_store') ?? [],
      returnById,
      'Uniqlo US | Merino Crew',
      'en',
    )!;
    expect(dropStoreAct.tone).toBe('purple');
    expect(dropStoreAct.label).toBe('Returned');
    dispatchInboxActionEffect(dropStoreAct.effect, handlers, editable);
    expect(handlers.openReturnTransition).toHaveBeenCalledWith(
      expect.objectContaining({ dialogKind: 'in_store_completed' }),
    );

    const dropUnbound = inbox.sections.return_dropoff.find(
      (e) => e.id === 'unbound:ord_drop_unbound',
    )!;
    const dropUnboundAct = resolveReturnDropoffQuickAction(
      dropUnbound,
      itemsByOrder.get('ord_drop_unbound') ?? [],
      returnById,
      'Patagonia | Nano Puff',
      'en',
    )!;
    expect(dropUnboundAct.tone).toBe('purple');
    expect(dropUnboundAct.label).toBe('Start Return');
    dispatchInboxActionEffect(dropUnboundAct.effect, handlers, editable);
    expect(handlers.openCreateReturn).toHaveBeenCalledWith({
      order: dropUnbound.order,
      preselectedItemIds: ['itm_du_1'],
    });

    // 5. Unshipped: pending shipment -> ShipmentTransitionSheet('shipped'), unassigned order -> ShipmentFormSheet
    const unshipPending = inbox.sections.unshipped.find((e) => e.id === 'shp_unship_pending')!;
    const unshipPendingAct = resolveUnshippedQuickAction(
      unshipPending,
      itemsByOrder.get('ord_unship_1') ?? [],
      shipmentById,
      returnById,
      'ArcTeryx | Beta Jacket',
      'en',
    )!;
    expect(unshipPendingAct.tone).toBe('blue');
    expect(unshipPendingAct.label).toBe('Shipped');
    dispatchInboxActionEffect(unshipPendingAct.effect, handlers, editable);
    expect(handlers.openShipmentTransition).toHaveBeenCalledWith(
      expect.objectContaining({ targetStatus: 'shipped' }),
    );

    const unshipUnassigned = inbox.sections.unshipped.find(
      (e) => e.id === 'unshipped:ord_unship_unassigned',
    )!;
    const unshipUnassignedAct = resolveUnshippedQuickAction(
      unshipUnassigned,
      itemsByOrder.get('ord_unship_unassigned') ?? [],
      shipmentById,
      returnById,
      'Lululemon | ABC Jogger',
      'en',
    )!;
    expect(unshipUnassignedAct.tone).toBe('blue');
    expect(unshipUnassignedAct.label).toBe('Add Parcel');
    dispatchInboxActionEffect(unshipUnassignedAct.effect, handlers, editable);
    expect(handlers.openCreateShipment).toHaveBeenCalledWith({
      orderId: 'ord_unship_unassigned',
      preselectedItemIds: ['itm_ua_1'],
    });

    // 6. In Transit -> ShipmentTransitionSheet('delivered') (blue)
    const transitEntry = inbox.sections.in_transit.find(
      (e) => e.shipment.shipment_id === 'shp_transit_1',
    )!;
    const transitAct = resolveInTransitQuickAction(transitEntry, 'Nike Official', 'en')!;
    expect(transitAct.tone).toBe('blue');
    expect(transitAct.label).toBe('Delivered');
    dispatchInboxActionEffect(transitAct.effect, handlers, editable);
    expect(handlers.openShipmentTransition).toHaveBeenCalledWith(
      expect.objectContaining({ targetStatus: 'delivered' }),
    );

    // 7. Return Processing: shipped -> ReturnTransitionSheet('delivered'), delivered -> ReturnTransitionSheet('return_completed'), return_completed -> RefundConfirmSheet (all indigo!)
    const procShipped = inbox.returnProcessingEntries.find(
      (e) => e.ret.return_id === 'ret_proc_mail',
    )!;
    const procShippedAct = resolveReturnProcessingQuickAction(procShipped, 'Uniqlo US', 'en')!;
    expect(procShippedAct.tone).toBe('indigo');
    expect(procShippedAct.label).toBe('Delivered');
    dispatchInboxActionEffect(procShippedAct.effect, handlers, editable);
    expect(handlers.openReturnTransition).toHaveBeenCalledWith(
      expect.objectContaining({ dialogKind: 'delivered' }),
    );

    const procDelivered = inbox.returnProcessingEntries.find(
      (e) => e.ret.return_id === 'ret_proc_unknown',
    )!;
    const procDeliveredAct = resolveReturnProcessingQuickAction(procDelivered, 'Zara', 'en')!;
    expect(procDeliveredAct.tone).toBe('indigo');
    expect(procDeliveredAct.label).toBe('Processed');
    dispatchInboxActionEffect(procDeliveredAct.effect, handlers, editable);
    expect(handlers.openReturnTransition).toHaveBeenCalledWith(
      expect.objectContaining({ dialogKind: 'return_completed' }),
    );

    const procCompleted = inbox.returnProcessingEntries.find(
      (e) => e.ret.return_id === 'ret_step_completed',
    )!;
    const procCompletedAct = resolveReturnProcessingQuickAction(
      procCompleted,
      'Steps Store',
      'en',
    )!;
    expect(procCompletedAct.tone).toBe('indigo');
    expect(procCompletedAct.label).toBe('Refunded');
    dispatchInboxActionEffect(procCompletedAct.effect, handlers, editable);
    expect(handlers.openConfirmRefund).toHaveBeenCalledWith(
      expect.objectContaining({ order: ordSteps, ret: retProcessedMail }),
    );

    // 8. Guards: canEdit: false and isBusy: true strictly no-op
    const guardedHandlers = makeMockHandlers();
    expect(
      dispatchInboxActionEffect(keepAction.effect, guardedHandlers, {
        canEdit: false,
        isBusy: false,
      }),
    ).toBe(false);
    expect(
      dispatchInboxActionEffect(keepAction.effect, guardedHandlers, {
        canEdit: true,
        isBusy: true,
      }),
    ).toBe(false);
    expect(guardedHandlers.setItemsDecision).not.toHaveBeenCalled();

    // 9. Verify INBOX_SECTION_ORDER remains exact 6 sections
    expect(INBOX_SECTION_ORDER).toEqual([
      'expiring_soon',
      'keep_or_return',
      'return_dropoff',
      'unshipped',
      'in_transit',
      'return_processing',
    ]);
  });

  it('handles Expiring Soon precedence combinations (undecided+mail, mail+unbound, unbound, in-store, stacked Mail+Store) and alphabetical Return Processing card groups', () => {
    const entities = [
      makeEntity('ent_crd_amex', 'payment_card', 'Amex Platinum'),
      makeEntity('ent_crd_chase', 'payment_card', 'Chase Sapphire 4242'),
    ];

    const ordExpDecideAndMail = makeOrder({
      order_id: 'ord_exp_decide_mail',
      merchant: 'Decide Plus Mail Shop',
      return_deadline: '2026-12-13', // 1d left
    });
    const ordExpMailAndUnbound = makeOrder({
      order_id: 'ord_exp_mail_unbound',
      merchant: 'Mail Plus Unbound Shop',
      return_deadline: '2026-12-14', // 2d left
    });
    const ordExpUnbound = makeOrder({
      order_id: 'ord_exp_unb',
      merchant: 'Unbound Shop',
      return_deadline: '2026-12-14', // 2d left
    });
    const ordExpStore = makeOrder({
      order_id: 'ord_exp_store',
      merchant: 'Store Shop',
      return_deadline: '2026-12-15', // 3d left
    });
    const ordExpStacked = makeOrder({
      order_id: 'ord_exp_stack',
      merchant: 'Stacked Shop',
      return_deadline: '2026-12-13', // 1d left
    });
    const ordCardChase = makeOrder({
      order_id: 'ord_card_chase',
      merchant: 'Chase Merchant',
      card: 'Chase',
      payment_card_id: 'ent_crd_chase',
    });
    const ordCardAmex = makeOrder({
      order_id: 'ord_card_amex',
      merchant: 'Amex Merchant',
      card: 'Amex',
      payment_card_id: 'ent_crd_amex',
    });

    const shpExpDecideMail = makeShipment({
      shipment_id: 'shp_exp_dm',
      order_id: 'ord_exp_decide_mail',
      status: 'delivered',
      deliver_date: '2026-12-01',
    });

    const retDecideMail = makeReturn({
      return_id: 'ret_exp_dm_mail',
      order_id: 'ord_exp_decide_mail',
      return_method: 'mail',
      status: 'requested',
    });
    const retMailUnbound = makeReturn({
      return_id: 'ret_exp_mu_mail',
      order_id: 'ord_exp_mail_unbound',
      return_method: 'mail',
      status: 'requested',
    });
    const retExpStore = makeReturn({
      return_id: 'ret_exp_store',
      order_id: 'ord_exp_store',
      return_method: 'in_store',
      status: 'pending',
    });
    const retStackMail = makeReturn({
      return_id: 'ret_stack_mail',
      order_id: 'ord_exp_stack',
      return_method: 'mail',
      status: 'requested',
    });
    const retStackStore = makeReturn({
      return_id: 'ret_stack_store',
      order_id: 'ord_exp_stack',
      return_method: 'in_store',
      status: 'pending',
    });
    const retCardChase = makeReturn({
      return_id: 'ret_card_chase',
      order_id: 'ord_card_chase',
      return_method: 'mail',
      status: 'shipped',
      refund_amount: 50,
    });
    const retCardAmex = makeReturn({
      return_id: 'ret_card_amex',
      order_id: 'ord_card_amex',
      return_method: 'mail',
      status: 'delivered',
      refund_amount: 75,
    });

    const items: ItemRecord[] = [
      // (a) Delivered-undecided + active mail drop-off on the same order
      makeItem({
        item_id: 'itm_dm_undecided',
        order_id: 'ord_exp_decide_mail',
        shipment_id: 'shp_exp_dm',
        decision: 'undecided',
      }),
      makeItem({
        item_id: 'itm_dm_mail',
        order_id: 'ord_exp_decide_mail',
        shipment_id: 'shp_exp_dm',
        decision: 'return',
        return_id: 'ret_exp_dm_mail',
      }),
      // (b) Unbound return item + active mail drop-off on the same order
      makeItem({
        item_id: 'itm_mu_mail',
        order_id: 'ord_exp_mail_unbound',
        decision: 'return',
        return_id: 'ret_exp_mu_mail',
      }),
      makeItem({
        item_id: 'itm_mu_unbound',
        order_id: 'ord_exp_mail_unbound',
        decision: 'return',
        return_id: '',
      }),
      makeItem({ item_id: 'itm_eu', order_id: 'ord_exp_unb', decision: 'return', return_id: '' }),
      makeItem({
        item_id: 'itm_es',
        order_id: 'ord_exp_store',
        decision: 'return',
        return_id: 'ret_exp_store',
      }),
      makeItem({
        item_id: 'itm_sm',
        order_id: 'ord_exp_stack',
        decision: 'return',
        return_id: 'ret_stack_mail',
      }),
      makeItem({
        item_id: 'itm_ss',
        order_id: 'ord_exp_stack',
        decision: 'return',
        return_id: 'ret_stack_store',
      }),
      makeItem({
        item_id: 'itm_cc',
        order_id: 'ord_card_chase',
        decision: 'return',
        return_id: 'ret_card_chase',
      }),
      makeItem({
        item_id: 'itm_ca',
        order_id: 'ord_card_amex',
        decision: 'return',
        return_id: 'ret_card_amex',
      }),
    ];

    const snap = makeSnapshot({
      orders: [
        ordExpDecideAndMail,
        ordExpMailAndUnbound,
        ordExpUnbound,
        ordExpStore,
        ordExpStacked,
        ordCardChase,
        ordCardAmex,
      ],
      items,
      shipments: [shpExpDecideMail],
      returns: [
        retDecideMail,
        retMailUnbound,
        retExpStore,
        retStackMail,
        retStackStore,
        retCardChase,
        retCardAmex,
      ],
      entities,
    });

    const inbox = buildActionInbox(
      snap.orders,
      snap.items,
      snap.shipments,
      snap.returns,
      NOW_MS,
      'en',
      snap.entities,
    );
    const returnById = new Map(snap.returns.map((r) => [r.return_id, r]));

    // (a) Expiring Soon: delivered-undecided + active mail drop-off -> green `Keep All` + 0-step stepper
    const expDmEntry = inbox.sections.expiring_soon.find(
      (e) => e.order.order_id === 'ord_exp_decide_mail',
    )!;
    expect(expDmEntry.steppers).toEqual([]);
    const expDmAct = resolveExpiringSoonQuickAction(
      expDmEntry,
      items.filter((i) => i.order_id === 'ord_exp_decide_mail'),
      [retDecideMail],
      returnById,
      'Decide Plus Mail Shop',
      'en',
    )!;
    expect(expDmAct.tone).toBe('green');
    expect(expDmAct.label).toBe('Keep All');
    expect(expDmAct.effect).toEqual({
      type: 'keep_all',
      itemIds: ['itm_dm_undecided'],
    });

    // (b) Expiring Soon: unbound return items + active mail drop-off -> picks mail action (`Packed`) over `Start Return`
    const expMuEntry = inbox.sections.expiring_soon.find(
      (e) => e.order.order_id === 'ord_exp_mail_unbound',
    )!;
    expect(expMuEntry.steppers).toHaveLength(1);
    expect(expMuEntry.steppers[0].channel).toBe('mail_return');
    expect(expMuEntry.steppers[0].activeStepKey).toBe('requested');
    const expMuAct = resolveExpiringSoonQuickAction(
      expMuEntry,
      items.filter((i) => i.order_id === 'ord_exp_mail_unbound'),
      [retMailUnbound],
      returnById,
      'Mail Plus Unbound Shop',
      'en',
    )!;
    expect(expMuAct.tone).toBe('purple');
    expect(expMuAct.label).toBe('Packed');
    expect(expMuAct.effect).toEqual({
      type: 'return_direct_status',
      returnId: 'ret_exp_mu_mail',
      nextStatus: 'packed',
      recordDate: false,
    });

    // 1. Expiring Soon unbound -> Start Return (purple, create_return)
    const expUnbEntry = inbox.sections.expiring_soon.find(
      (e) => e.order.order_id === 'ord_exp_unb',
    )!;
    const expUnbAct = resolveExpiringSoonQuickAction(
      expUnbEntry,
      items.filter((i) => i.order_id === 'ord_exp_unb'),
      [],
      returnById,
      'Unbound Shop',
      'en',
    )!;
    expect(expUnbAct.tone).toBe('purple');
    expect(expUnbAct.label).toBe('Start Return');
    expect(expUnbAct.effect).toEqual({
      type: 'create_return',
      order: ordExpUnbound,
      preselectedItemIds: ['itm_eu'],
    });

    // 2. Expiring Soon in-store only -> Returned (purple, in_store_completed)
    const expStoreEntry = inbox.sections.expiring_soon.find(
      (e) => e.order.order_id === 'ord_exp_store',
    )!;
    const expStoreAct = resolveExpiringSoonQuickAction(
      expStoreEntry,
      items.filter((i) => i.order_id === 'ord_exp_store'),
      [retExpStore],
      returnById,
      'Store Shop',
      'en',
    )!;
    expect(expStoreAct.tone).toBe('purple');
    expect(expStoreAct.label).toBe('Returned');
    expect(expStoreAct.effect).toEqual({
      type: 'return_transition_sheet',
      ret: retExpStore,
      dialogKind: 'in_store_completed',
      orderTitle: 'Store Shop',
    });

    // 3. Render check: (a) undecided+mail -> 0-step + Keep All; (b) mail+unbound -> mail stepper + Packed;
    //    stacked Mail+Store steppers in Expiring Soon -> mobile-2line & Mail above Store;
    //    Return Processing groups sorted alphabetically (Amex Platinum before Chase Sapphire 4242)
    mountInboxState(snap);
    const html = renderToStaticMarkup(createElement(InboxView, { nowMs: NOW_MS }));
    expect(hasNestedNativeButton(html)).toBe(false);

    const dmRow = splitDesktopAndMobile(
      extractRowSlice(html, 'inbox-row-expiring_soon-ord_exp_decide_mail'),
    );
    expect(dmRow.desktop).toContain('data-status-empty="true"');
    expect(dmRow.desktop).not.toContain('data-ld1-stepper="true"');
    expect(dmRow.desktop).toContain('data-b54-tone="green"');
    expect(dmRow.desktop).toContain('>Keep All<');

    const muRow = splitDesktopAndMobile(
      extractRowSlice(html, 'inbox-row-expiring_soon-ord_exp_mail_unbound'),
    );
    expect(muRow.desktop).toContain('data-ld1-channel="mail_return"');
    expect(muRow.desktop).toContain('data-b54-tone="purple"');
    expect(muRow.desktop).toContain('>Packed<');
    expect(muRow.desktop).not.toContain('>Start Return<');

    const stackRow = splitDesktopAndMobile(
      extractRowSlice(html, 'inbox-row-expiring_soon-ord_exp_stack'),
    );
    expect(stackRow.desktop.indexOf('data-ld1-channel="mail_return"')).toBeLessThan(
      stackRow.desktop.indexOf('data-ld1-channel="in_store_return"'),
    );
    expect(stackRow.desktop).toContain('>Packed<');
    expect(stackRow.mobile).toContain('data-b54-layout="mobile-2line"');

    const procSlice = extractSectionSlice(html, 'return_processing');
    const amexPos = procSlice.indexOf('data-inbox-card-group="entity:ent_crd_amex"');
    const chasePos = procSlice.indexOf('data-inbox-card-group="entity:ent_crd_chase"');
    expect(amexPos).toBeGreaterThan(-1);
    expect(chasePos).toBeGreaterThan(amexPos);
  });
});
