import { describe, expect, it } from 'vitest';
import type {
  AttachmentRecord,
  DatabaseSnapshot,
  EntityRecord,
  ItemRecord,
  OrderRecord,
  ReturnRecord,
  ShipmentRecord,
} from '../../types/domain';
import {
  createDefaultMeta,
  normalizeEntityName,
  normalizeEntityRecord,
} from '../google/schema';
import { cloneSnapshot, createEmptySyncMeta, type WorkspaceSyncMeta } from '../snapshotCache';
import {
  combineRestorePayloads,
  countUnsyncedChanges,
  mergeSnapshots3Way,
  mintRestoredRecordsWithFreshIds,
  snapshotsEqual,
} from '../syncMerge';

function makeOrder(overrides: Partial<OrderRecord> = {}): OrderRecord {
  return {
    order_id: 'ord_1',
    merchant: 'Nike',
    merchant_id: 'ent_mer_nike',
    title: 'Nike Running',
    order_number: 'NK-1001',
    order_date: '2026-12-01',
    total_amount: 160,
    card: 'Amex Gold',
    payment_card_id: 'ent_crd_amex',
    status_override: '',
    return_window_days: 30,
    return_window_anchor: 'delivery',
    return_deadline: '',
    attachments_folder_id: 'fld_ord_1',
    notes: '',
    created_at: '2026-12-01T00:00:00.000Z',
    updated_at: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeItem(overrides: Partial<ItemRecord> = {}): ItemRecord {
  return {
    item_id: 'itm_1',
    order_id: 'ord_1',
    category: 'Shoes',
    name: 'Pegasus 41',
    variant: 'Black',
    sku: 'PEG-41',
    size: '10',
    quantity: 2,
    unit_price: 80,
    image_url: 'drive:img_1',
    shipment_id: '',
    decision: 'undecided',
    return_id: '',
    notes: '',
    updated_at: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeShipment(overrides: Partial<ShipmentRecord> = {}): ShipmentRecord {
  return {
    shipment_id: 'shp_1',
    order_id: 'ord_1',
    label: 'Parcel 1',
    carrier: 'UPS',
    carrier_id: 'ent_car_ups',
    tracking_number: '1Z999AA10123456784',
    tracking_url: '',
    status: 'pending',
    ship_date: '',
    deliver_date: '',
    notes: '',
    updated_at: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeReturn(overrides: Partial<ReturnRecord> = {}): ReturnRecord {
  return {
    return_id: 'ret_1',
    order_id: 'ord_1',
    return_method: 'mail',
    rma_number: 'RMA-1',
    carrier: 'UPS',
    carrier_id: 'ent_car_ups',
    tracking_number: '',
    tracking_url: '',
    status: 'requested',
    requested_date: '2026-12-05',
    packed_date: '',
    ship_date: '',
    deliver_date: '',
    completed_date: '',
    refunded_date: '',
    refund_amount: 80,
    notes: '',
    updated_at: '2026-12-05T00:00:00.000Z',
    ...overrides,
  };
}

function makeEntity(
  id: string,
  type: EntityRecord['entity_type'],
  name: string,
  overrides: Partial<EntityRecord> = {},
): EntityRecord {
  return normalizeEntityRecord({
    entity_id: id,
    entity_type: type,
    name,
    normalized_name: normalizeEntityName(name),
    status: 'active',
    notes: '',
    created_at: '2026-12-01T00:00:00.000Z',
    updated_at: '2026-12-01T00:00:00.000Z',
    ...overrides,
  });
}

function makeBaseSnapshot(): DatabaseSnapshot {
  return {
    meta: createDefaultMeta('fld_root', 'fld_att', 'fld_img'),
    orders: [makeOrder()],
    items: [makeItem()],
    shipments: [makeShipment()],
    returns: [],
    attachments: [],
    entities: [
      makeEntity('ent_mer_nike', 'merchant', 'Nike'),
      makeEntity('ent_crd_amex', 'payment_card', 'Amex Gold', {
        card_issuer: 'Amex',
        card_product: 'Gold',
      }),
      makeEntity('ent_car_ups', 'carrier', 'UPS'),
    ],
  };
}

describe('syncMerge 3-way domain-aware merge & idempotent write planner', () => {
  it('merges disjoint field edits cleanly, emits minimal CellPatchById (never *_raw), and concatenates conflicting notes', () => {
    const base = makeBaseSnapshot();
    const remote = cloneSnapshot(base);
    const local = cloneSnapshot(base);

    // Remote edited return_deadline & added a note
    remote.orders[0].return_deadline = '2027-01-15';
    remote.orders[0].notes = 'Used Amex -$20 offer';
    remote.orders[0].updated_at = '2026-12-15T01:00:00.000Z';

    // Local edited title & wrote a different note while stale/offline
    local.orders[0].title = 'Nike Pegasus Try-On';
    local.orders[0].notes = 'Check left shoe fit';
    local.orders[0].updated_at = '2026-12-15T01:02:00.000Z';

    const res = mergeSnapshots3Way(base, remote, local, createEmptySyncMeta(), '2026-12-15T01:05:00.000Z');

    expect(res.mergedSnapshot.orders[0].title).toBe('Nike Pegasus Try-On');
    expect(res.mergedSnapshot.orders[0].return_deadline).toBe('2027-01-15');
    expect(res.mergedSnapshot.orders[0].notes).toBe('Used Amex -$20 offer\n---\nCheck left shoe fit');
    expect(res.uxNotices.some((n) => n.kind === 'notes_merged')).toBe(true);

    // Write plan patches ONLY title, notes, and updated_at on Orders (never return_deadline or *_raw!)
    expect(res.remoteWritePlan.appends).toEqual({});
    expect(res.remoteWritePlan.cellUpdates).toHaveLength(1);
    const patch = res.remoteWritePlan.cellUpdates[0];
    expect(patch.tab).toBe('Orders');
    expect(patch.id).toBe('ord_1');
    expect(Object.keys(patch.cells).sort()).toEqual(['notes', 'title', 'updated_at']);
  });

  it('advances monotonic shipment/return status to the further stage while preserving local tracking metadata', () => {
    const base = makeBaseSnapshot();
    base.shipments[0].tracking_number = '';

    const remote = cloneSnapshot(base);
    // Partner already marked parcel delivered on desktop
    remote.shipments[0].status = 'delivered';
    remote.shipments[0].deliver_date = '2026-12-14';
    remote.shipments[0].updated_at = '2026-12-14T18:00:00.000Z';

    const local = cloneSnapshot(base);
    // User on stale phone marked shipped and pasted tracking number + ship_date
    local.shipments[0].status = 'shipped';
    local.shipments[0].ship_date = '2026-12-12';
    local.shipments[0].tracking_number = '1Z8888888888888888';
    local.shipments[0].updated_at = '2026-12-14T19:00:00.000Z';

    const res = mergeSnapshots3Way(base, remote, local);
    const mergedShp = res.mergedSnapshot.shipments[0];
    expect(mergedShp.status).toBe('delivered');
    expect(mergedShp.deliver_date).toBe('2026-12-14');
    expect(mergedShp.ship_date).toBe('2026-12-12');
    expect(mergedShp.tracking_number).toBe('1Z8888888888888888');
    expect(res.uxNotices.some((n) => n.kind === 'status_advanced_remotely')).toBe(true);
  });

  it('deduplicates partial-push retries idempotently (!inBase && inLocal && inRemote never re-appends)', () => {
    const base = makeBaseSnapshot();
    const newOrder = makeOrder({ order_id: 'ord_partial_1', merchant: 'Patagonia' });
    const newItem = makeItem({ item_id: 'itm_partial_1', order_id: 'ord_partial_1' });

    // Previous push appended Orders row to Sheets, then failed before appending Items row
    const remote = cloneSnapshot(base);
    remote.orders = [newOrder, ...remote.orders];

    const local = cloneSnapshot(base);
    local.orders = [newOrder, ...local.orders];
    local.items = [...local.items, newItem];

    const res = mergeSnapshots3Way(base, remote, local);
    expect(res.remoteWritePlan.appends.Orders).toBeUndefined();
    expect(res.remoteWritePlan.appends.Items).toHaveLength(1);
    expect(res.remoteWritePlan.appends.Items![0].item_id).toBe('itm_partial_1');
  });

  it('prevents phantom item quantity inflation on concurrent Split-on-Demand and drops empty-shell parcels', () => {
    const base = makeBaseSnapshot(); // itm_1 has quantity: 2, shipment_id: ''

    // Remote split itm_1 into 1 shipped (shp_remote) + 1 unshipped (itm_remote_child)
    const remote = cloneSnapshot(base);
    remote.shipments.push(makeShipment({ shipment_id: 'shp_remote', tracking_number: 'REM-1' }));
    remote.items[0] = { ...remote.items[0], quantity: 1, shipment_id: 'shp_remote' };
    remote.items.push(makeItem({ item_id: 'itm_remote_child', quantity: 1, shipment_id: '' }));

    // Local concurrently split itm_1 into 1 shipped (shp_local_new) + 1 unshipped (itm_local_split)
    // AND also manually added a brand-new item (itm_manual_hat, qty 1) via addItemsToOrder!
    const local = cloneSnapshot(base);
    local.shipments.push(makeShipment({ shipment_id: 'shp_local_new', tracking_number: 'LOC-1' }));
    local.items[0] = { ...local.items[0], quantity: 1, shipment_id: 'shp_local_new' };
    local.items.push(makeItem({ item_id: 'itm_local_split', quantity: 1, shipment_id: '' }));
    local.items.push(
      makeItem({ item_id: 'itm_manual_hat', name: 'Running Cap', quantity: 1, shipment_id: '' }),
    );

    const syncMeta: WorkspaceSyncMeta = {
      splitLineage: { itm_local_split: 'itm_1' },
      pendingDriveOps: [],
      pendingAttachmentCount: 0,
    };

    const res = mergeSnapshots3Way(base, remote, local, syncMeta);

    // Pegasus 41 total quantity stays strictly conserved at 2 (NOT 3!), while manual Running Cap survives!
    const pegasusUnits = res.mergedSnapshot.items
      .filter((i) => i.name === 'Pegasus 41')
      .reduce((sum, i) => sum + i.quantity, 0);
    expect(pegasusUnits).toBe(2);
    expect(res.mergedSnapshot.items.some((i) => i.item_id === 'itm_local_split')).toBe(false);
    expect(res.mergedSnapshot.items.some((i) => i.item_id === 'itm_manual_hat')).toBe(true);

    // Empty-shell locally-created shp_local_new lost its only item, so it is dropped instead of pushed empty
    expect(res.mergedSnapshot.shipments.some((s) => s.shipment_id === 'shp_local_new')).toBe(false);
    expect(res.remoteWritePlan.appends.Shipments).toBeUndefined();
    expect(res.uxNotices.some((n) => n.kind === 'split_conflict_reverted')).toBe(true);
    expect(res.uxNotices.some((n) => n.kind === 'empty_shell_dropped')).toBe(true);
  });

  it('rolls back cascade unbinding/reparenting and cancels Drive trash when a locally-deleted Shipment/Order has remote updates', () => {
    const base = makeBaseSnapshot();
    base.items[0].shipment_id = 'shp_1';
    const shpAtt: AttachmentRecord = {
      attachment_id: 'att_1',
      order_id: 'ord_1',
      target_type: 'shipment',
      target_id: 'shp_1',
      category: 'shipment_proof',
      file_name: '02_shipment-proof_P1.webp',
      mime_type: 'image/webp',
      file_size: 1000,
      drive_file_id: 'drv_att_1',
      web_view_link: '',
      uploaded_by: 'alice@gmail.com',
      created_at: '2026-12-02T00:00:00.000Z',
      notes: '',
    };
    base.attachments = [shpAtt];

    // Case A: Local deleted shp_1 (unbinding itm_1 and reparenting att_1 to order), while Remote marked shp_1 delivered!
    const remote = cloneSnapshot(base);
    remote.shipments[0].status = 'delivered';
    remote.shipments[0].deliver_date = '2026-12-14';

    const local = cloneSnapshot(base);
    local.shipments = [];
    local.items[0].shipment_id = '';
    local.attachments[0] = { ...shpAtt, target_type: 'order', target_id: 'ord_1' };

    const resA = mergeSnapshots3Way(base, remote, local);
    // Resurrected shp_1 must NOT be an empty shell: itm_1 and att_1 bindings are restored!
    expect(resA.mergedSnapshot.shipments).toHaveLength(1);
    expect(resA.mergedSnapshot.shipments[0].status).toBe('delivered');
    expect(resA.mergedSnapshot.items[0].shipment_id).toBe('shp_1');
    expect(resA.mergedSnapshot.attachments[0].target_type).toBe('shipment');
    expect(resA.remoteWritePlan.isEmpty).toBe(true);

    // Case B: Local deleted entire Order ord_1 (queuing trash_order_folder), while Remote added a Return on ord_1!
    const remoteB = cloneSnapshot(base);
    remoteB.returns = [makeReturn()];
    remoteB.items[0].decision = 'return';
    remoteB.items[0].return_id = 'ret_1';

    const localB = cloneSnapshot(base);
    localB.orders = [];
    localB.items = [];
    localB.shipments = [];
    localB.attachments = [];

    const resB = mergeSnapshots3Way(base, remoteB, localB, {
      splitLineage: {},
      pendingDriveOps: [{ kind: 'trash_order_folder', orderId: 'ord_1', folderId: 'fld_ord_1' }],
      pendingAttachmentCount: 0,
    });
    expect(resB.mergedSnapshot.orders).toHaveLength(1);
    expect(resB.mergedSnapshot.returns).toHaveLength(1);
    // Cancelled order deletion MUST drop the pending Drive trash_order_folder side-effect!
    expect(resB.confirmedDriveOps).toHaveLength(0);
  });

  it('emits Undo restorePayload when Remote deletes an Order edited locally and mints non-colliding IDs on restore', () => {
    const base = makeBaseSnapshot();
    const remote = cloneSnapshot(base);
    remote.orders = [];
    remote.items = [];
    remote.shipments = [];

    const local = cloneSnapshot(base);
    local.orders[0].notes = 'Important warranty serial #99182';

    const res = mergeSnapshots3Way(base, remote, local);
    expect(res.mergedSnapshot.orders).toHaveLength(0);
    const notice = res.uxNotices.find((n) => n.kind === 'local_edit_dropped_by_remote_delete');
    expect(notice?.restorePayload?.orders).toHaveLength(1);

    const minted = mintRestoredRecordsWithFreshIds(notice!.restorePayload!);
    expect(minted.orders[0].order_id).not.toBe('ord_1');
    expect(minted.items[0].order_id).toBe(minted.orders[0].order_id);
    expect(minted.shipments[0].order_id).toBe(minted.orders[0].order_id);
    expect(minted.orders[0].notes).toBe('Important warranty serial #99182');
  });

  it('remaps concurrent duplicate Merchant creations (never collapsing distinct payment_card IDs) and normalizes in_store Returns', () => {
    const base = makeBaseSnapshot();
    base.returns = [makeReturn({ status: 'shipped', tracking_number: '1Z111' })];

    const remote = cloneSnapshot(base);
    remote.entities.push(
      makeEntity('ent_mer_uniqlo_rem', 'merchant', 'Uniqlo', {
        default_return_window_days: 30,
        default_return_window_anchor: 'order',
      }),
    );
    remote.entities.push(
      makeEntity('ent_crd_chase_rem', 'payment_card', 'Chase Freedom 4505', {
        card_issuer: 'Chase',
        card_product: 'Freedom',
        card_last_digits: '4505',
      }),
    );

    const local = cloneSnapshot(base);
    local.entities.push(
      makeEntity('ent_mer_uniqlo_loc', 'merchant', 'UNIQLO', {
        notes: 'Final sale exclusions apply',
      }),
    );
    local.entities.push(
      makeEntity('ent_crd_chase_loc', 'payment_card', 'Chase Freedom 4505', {
        card_issuer: 'Chase',
        card_product: 'Freedom',
        card_last_digits: '4505',
      }),
    );
    local.orders.push(
      makeOrder({
        order_id: 'ord_uq',
        merchant: 'UNIQLO',
        merchant_id: 'ent_mer_uniqlo_loc',
      }),
    );
    local.returns[0].return_method = 'in_store';

    expect(countUnsyncedChanges(base, local)).toBeGreaterThan(0);

    const res = mergeSnapshots3Way(base, remote, local);
    const uqEntities = res.mergedSnapshot.entities.filter(
      (e) => e.normalized_name === 'uniqlo',
    );
    expect(uqEntities).toHaveLength(1);
    expect(uqEntities[0].entity_id).toBe('ent_mer_uniqlo_rem');
    // Concurrent creation merge preserves remote name + remote return policy + local notes!
    expect(uqEntities[0].default_return_window_days).toBe(30);
    expect(uqEntities[0].default_return_window_anchor).toBe('order');
    expect(uqEntities[0].notes).toBe('Final sale exclusions apply');

    // Distinct payment_card IDs are NEVER collapsed by name during Phase A!
    const chaseCards = res.mergedSnapshot.entities.filter((e) =>
      e.entity_id.startsWith('ent_crd_chase_'),
    );
    expect(chaseCards).toHaveLength(2);

    const uqOrder = res.mergedSnapshot.orders.find((o) => o.order_id === 'ord_uq')!;
    expect(uqOrder.merchant_id).toBe('ent_mer_uniqlo_rem');
    expect(uqOrder.merchant).toBe('Uniqlo');

    const mergedRet = res.mergedSnapshot.returns[0];
    expect(mergedRet.return_method).toBe('in_store');
    expect(mergedRet.carrier).toBe('');
    expect(mergedRet.carrier_id).toBe('');
    expect(mergedRet.tracking_number).toBe('');
    expect(mergedRet.status).toBe('pending');
    expect(snapshotsEqual(res.mergedSnapshot, cloneSnapshot(res.mergedSnapshot))).toBe(true);
  });

  it('preserves remote merchant reassignment when remote also renames old Entity, advances packed < shipped return status, and restores reparented attachment filenames on resurrection', () => {
    const base = makeBaseSnapshot();
    const adidasEnt = makeEntity('ent_mer_adidas', 'merchant', 'Adidas');
    base.entities.push(adidasEnt);
    base.orders.push(
      makeOrder({
        order_id: 'ord_2',
        merchant: 'Nike',
        merchant_id: 'ent_mer_nike',
      }),
    );
    base.returns = [makeReturn({ return_id: 'ret_1', status: 'requested' })];
    base.attachments = [
      {
        attachment_id: 'att_p1',
        order_id: 'ord_1',
        target_type: 'shipment',
        target_id: 'shp_1',
        category: 'delivery_proof',
        file_name: '02_delivery-proof_P1_20261202_attp.webp',
        mime_type: 'image/webp',
        file_size: 2048,
        drive_file_id: 'drv_att_p1',
        web_view_link: '',
        uploaded_by: 'alice@gmail.com',
        created_at: '2026-12-02T00:00:00.000Z',
        notes: '',
      },
    ];

    // Remote renames E1 Nike -> Nike Official, reassigns ord_1 to Adidas, advances ret_1 to shipped, and edits shp_1
    const remote = cloneSnapshot(base);
    remote.entities = remote.entities.map((e) =>
      e.entity_id === 'ent_mer_nike'
        ? { ...e, name: 'Nike Official', normalized_name: normalizeEntityName('Nike Official') }
        : e,
    );
    remote.orders[0] = {
      ...remote.orders[0],
      merchant: 'Adidas',
      merchant_id: 'ent_mer_adidas',
      updated_at: '2026-12-10T01:00:00.000Z',
    };
    remote.orders[1] = {
      ...remote.orders[1],
      merchant: 'Nike Official',
    };
    remote.returns[0] = {
      ...remote.returns[0],
      status: 'shipped',
      ship_date: '2026-12-10',
      updated_at: '2026-12-10T01:00:00.000Z',
    };
    remote.shipments[0] = {
      ...remote.shipments[0],
      status: 'delivered',
      deliver_date: '2026-12-10',
      updated_at: '2026-12-10T01:00:00.000Z',
    };

    // Local (with LATER timestamp!) only edits ord_1.notes, advances ret_1 to packed, and deletes shp_1 (stripping _P1_ from att_p1)
    const local = cloneSnapshot(base);
    local.orders[0] = {
      ...local.orders[0],
      notes: 'Local note edit',
      updated_at: '2026-12-10T05:00:00.000Z',
    };
    local.returns[0] = {
      ...local.returns[0],
      status: 'packed',
      packed_date: '2026-12-10',
      updated_at: '2026-12-10T05:00:00.000Z',
    };
    local.shipments = [];
    local.attachments[0] = {
      ...local.attachments[0],
      target_type: 'order',
      target_id: 'ord_1',
      file_name: '02_delivery-proof_20261202_attp.webp',
    };

    const meta: WorkspaceSyncMeta = {
      splitLineage: {},
      pendingDriveOps: [
        { kind: 'rename_attachment_file', attachmentId: 'att_p1', fileId: 'drv_att_p1' },
      ],
      pendingAttachmentCount: 0,
    };

    const res = mergeSnapshots3Way(base, remote, local, meta);

    // 1) ord_1 MUST keep remote reassignment to Adidas + local note (not clobbered by Nike Official rename!)
    const mergedOrd1 = res.mergedSnapshot.orders.find((o) => o.order_id === 'ord_1')!;
    expect(mergedOrd1.merchant).toBe('Adidas');
    expect(mergedOrd1.merchant_id).toBe('ent_mer_adidas');
    expect(mergedOrd1.notes).toBe('Local note edit');

    // 2) Return status MUST monotonically stay at 'shipped' (not regressed to 'packed'!) while preserving packed_date
    expect(res.mergedSnapshot.returns[0].status).toBe('shipped');
    expect(res.mergedSnapshot.returns[0].packed_date).toBe('2026-12-10');

    // 3) Resurrected shipment restores original _P1_ attachment filename and cancels rename_attachment_file Drive op
    expect(res.mergedSnapshot.shipments).toHaveLength(1);
    expect(res.mergedSnapshot.attachments[0].target_type).toBe('shipment');
    expect(res.mergedSnapshot.attachments[0].file_name).toBe(
      '02_delivery-proof_P1_20261202_attp.webp',
    );
    expect(res.confirmedDriveOps).toHaveLength(0);
  });

  it('guards splitLineage against already-committed base children, cleans half-pushed orphaned split rows, and preserves surviving bindings on single-item restore', () => {
    const base = makeBaseSnapshot();
    base.items[0].quantity = 2;
    const committedChild = makeItem({
      item_id: 'itm_committed_child',
      quantity: 1,
      shipment_id: 'shp_1',
    });
    base.items.push(committedChild);

    // Remote cancels parent itm_1 AND already has an interrupted half-pushed `itm_half_pushed` row
    const remote = cloneSnapshot(base);
    remote.items[0] = { ...remote.items[0], decision: 'cancelled' };
    remote.items.push(makeItem({ item_id: 'itm_half_pushed', quantity: 1 }));

    // Local split itm_1 -> itm_half_pushed AND edited itm_1.notes, plus stale splitLineage still mentions itm_committed_child
    const local = cloneSnapshot(base);
    local.items[0] = {
      ...local.items[0],
      quantity: 1,
      notes: 'Keep box receipt',
    };
    local.items.push(makeItem({ item_id: 'itm_half_pushed', quantity: 1 }));

    const res = mergeSnapshots3Way(base, remote, local, {
      splitLineage: {
        itm_committed_child: 'itm_1',
        itm_half_pushed: 'itm_1',
      },
      pendingDriveOps: [],
      pendingAttachmentCount: 0,
    });

    // Committed child in base is NEVER falsely deleted by Phase C
    expect(res.mergedSnapshot.items.some((i) => i.item_id === 'itm_committed_child')).toBe(true);
    // Half-pushed conflicting split child IS removed and scheduled for remote deletion (no +1 quantity inflation!)
    expect(res.mergedSnapshot.items.some((i) => i.item_id === 'itm_half_pushed')).toBe(false);
    expect(res.remoteWritePlan.deletes.Items).toContain('itm_half_pushed');
    // Parent item preserves local notes edit even though split quantity was reverted
    const mergedParent = res.mergedSnapshot.items.find((i) => i.item_id === 'itm_1')!;
    expect(mergedParent.quantity).toBe(2);
    expect(mergedParent.decision).toBe('cancelled');
    expect(mergedParent.notes).toBe('Keep box receipt');

    // Single-item restore preserves surviving shipment_id & combineRestorePayloads merges multiple notices
    const combined = combineRestorePayloads([
      { orders: [], items: [committedChild], shipments: [], returns: [] },
      { orders: [makeOrder({ order_id: 'ord_extra' })], items: [], shipments: [], returns: [] },
    ])!;
    expect(combined.orders).toHaveLength(1);
    expect(combined.items).toHaveLength(1);
    const minted = mintRestoredRecordsWithFreshIds(
      { orders: [], items: [committedChild], shipments: [], returns: [] },
      '2026-12-15T00:00:00.000Z',
      base,
    );
    expect(minted.items[0].shipment_id).toBe('shp_1');
  });

  it('merges merchant return policies atomically, re-synthesizes concurrent payment_card edits, and resurrects referenced deleted entities (H1/H2/L5/N5)', () => {
    const base = makeBaseSnapshot();
    const unusedCard = makeEntity('ent_crd_citi', 'payment_card', 'Citi Custom Cash 7777', {
      card_issuer: 'Citi',
      card_product: 'Custom Cash',
      card_last_digits: '7777',
    });
    base.entities.push(unusedCard);

    const remote = cloneSnapshot(base);
    // Remote sets Nike policy to No Returns (0, '') and adds card_holder 'PPG' to Amex Gold
    remote.entities = remote.entities.map((e) => {
      if (e.entity_id === 'ent_mer_nike') {
        return {
          ...e,
          default_return_window_days: 0,
          default_return_window_anchor: '',
          updated_at: '2026-12-10T01:00:00.000Z',
        };
      }
      if (e.entity_id === 'ent_crd_amex') {
        return normalizeEntityRecord({
          ...e,
          card_holder: 'PPG',
          name: 'PPG Amex Gold',
          updated_at: '2026-12-10T01:00:00.000Z',
        });
      }
      return e;
    });
    // Remote ALSO creates a brand-new order referencing ent_crd_citi!
    remote.orders.push(
      makeOrder({
        order_id: 'ord_remote_citi',
        card: 'Citi Custom Cash 7777',
        payment_card_id: 'ent_crd_citi',
      }),
    );

    const local = cloneSnapshot(base);
    // Local sets Nike policy to (45, 'order') with newer timestamp, adds card_last_digits '1009' to Amex Gold,
    // AND deletes ent_crd_citi while unaware of remote's new order!
    local.entities = local.entities
      .filter((e) => e.entity_id !== 'ent_crd_citi')
      .map((e) => {
        if (e.entity_id === 'ent_mer_nike') {
          return {
            ...e,
            default_return_window_days: 45,
            default_return_window_anchor: 'order',
            updated_at: '2026-12-10T02:00:00.000Z',
          };
        }
        if (e.entity_id === 'ent_crd_amex') {
          return normalizeEntityRecord({
            ...e,
            card_last_digits: '1009',
            name: 'Amex Gold 1009',
            updated_at: '2026-12-10T02:00:00.000Z',
          });
        }
        return e;
      });

    const res = mergeSnapshots3Way(base, remote, local);

    // 1. Atomic policy merge: newer local (45, 'order') wins cleanly without producing impossible (0, 'order') or (45, '')
    const mergedNike = res.mergedSnapshot.entities.find((e) => e.entity_id === 'ent_mer_nike')!;
    expect(mergedNike.default_return_window_days).toBe(45);
    expect(mergedNike.default_return_window_anchor).toBe('order');

    // 2. Payment card split-field merge re-synthesizes canonical display name & propagates to Orders.card
    const mergedAmex = res.mergedSnapshot.entities.find((e) => e.entity_id === 'ent_crd_amex')!;
    expect(mergedAmex.name).toBe('PPG Amex Gold 1009');
    expect(res.mergedSnapshot.orders.find((o) => o.order_id === 'ord_1')?.card).toBe(
      'PPG Amex Gold 1009',
    );

    // 3. Entity resurrection: locally deleted ent_crd_citi is resurrected because ord_remote_citi references it,
    //    never scheduled for remote delete, and emits entity_delete_cancelled_by_reference UX notice!
    expect(res.mergedSnapshot.entities.some((e) => e.entity_id === 'ent_crd_citi')).toBe(true);
    expect(res.remoteWritePlan.deletes.Entities).toBeUndefined();
    expect(
      res.uxNotices.some(
        (n) =>
          n.kind === 'entity_delete_cancelled_by_reference' &&
          n.label === 'Citi Custom Cash 7777',
      ),
    ).toBe(true);
  });

  it('preserves decision=return on resurrected returns, propagates remote entity renames to offline-added records, and restores locally split items when parent item is remotely deleted', () => {
    // 1. Resurrected return when local deleted return + changed item to keep, while remote advanced return
    const base1 = makeBaseSnapshot();
    base1.returns = [
      makeReturn({ return_id: 'ret_res_1', order_id: 'ord_1', status: 'requested' }),
    ];
    base1.items[0] = { ...base1.items[0], decision: 'return', return_id: 'ret_res_1' };

    const remote1 = cloneSnapshot(base1);
    remote1.returns[0] = {
      ...remote1.returns[0],
      status: 'shipped',
      updated_at: '2026-12-10T02:00:00.000Z',
    };

    const local1 = cloneSnapshot(base1);
    local1.returns = [];
    local1.items[0] = {
      ...local1.items[0],
      decision: 'keep',
      return_id: '',
      updated_at: '2026-12-10T01:30:00.000Z',
    };

    const res1 = mergeSnapshots3Way(base1, remote1, local1);
    const resurrectedItem = res1.mergedSnapshot.items.find((i) => i.item_id === 'itm_1')!;
    expect(res1.mergedSnapshot.returns.some((r) => r.return_id === 'ret_res_1')).toBe(true);
    expect(resurrectedItem.return_id).toBe('ret_res_1');
    expect(resurrectedItem.decision).toBe('return');

    // 2. Remote entity rename propagates to newly offline-added order/shipment
    const base2 = makeBaseSnapshot();
    const remote2 = cloneSnapshot(base2);
    remote2.entities = remote2.entities.map((e) =>
      e.entity_id === 'ent_mer_nike'
        ? {
            ...e,
            name: 'Nike US Official',
            normalized_name: 'nike us official',
            updated_at: '2026-12-10T02:00:00.000Z',
          }
        : e,
    );
    const local2 = cloneSnapshot(base2);
    local2.orders.push(
      makeOrder({
        order_id: 'ord_new_offline',
        merchant: 'Nike',
        merchant_id: 'ent_mer_nike',
      }),
    );
    const res2 = mergeSnapshots3Way(base2, remote2, local2);
    expect(res2.mergedSnapshot.orders.find((o) => o.order_id === 'ord_new_offline')?.merchant).toBe(
      'Nike US Official',
    );

    // 3. Locally split item whose parent item was remotely deleted emits restorePayload instead of silent data loss
    const base3 = makeBaseSnapshot();
    base3.items = [makeItem({ item_id: 'itm_parent', order_id: 'ord_1', quantity: 3 })];
    const remote3 = cloneSnapshot(base3);
    remote3.items = []; // Remotely deleted item (order survives)

    const local3 = cloneSnapshot(base3);
    const splitChild = makeItem({
      item_id: 'itm_child_split',
      order_id: 'ord_1',
      quantity: 1,
      decision: 'return',
      notes: 'Too tight',
    });
    local3.items = [{ ...base3.items[0], quantity: 2 }, splitChild];
    const res3 = mergeSnapshots3Way(base3, remote3, local3, {
      splitLineage: { itm_child_split: 'itm_parent' },
      pendingDriveOps: [],
      pendingAttachmentCount: 0,
    });
    const dropNotice = res3.uxNotices.find(
      (n) => n.kind === 'local_edit_dropped_by_remote_delete',
    );
    expect(dropNotice?.restorePayload?.items.map((i) => i.item_id)).toEqual([
      'itm_parent',
      'itm_child_split',
    ]);
    expect(res3.uxNotices.some((n) => n.kind === 'split_conflict_reverted')).toBe(false);
  });
});
