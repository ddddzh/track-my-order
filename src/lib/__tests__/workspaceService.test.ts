import { afterEach, describe, expect, it } from 'vitest';
import {
  restoreGlobalDescriptors,
  saveGlobalDescriptors,
} from './vitestStorageBootstrap';
import {
  createMemoryWorkspaceDescriptor,
  loadRecentWorkspaces,
  persistCreateEntity,
  persistCreateReturnWithBinding,
  persistCreateShipmentWithBinding,
  persistNewOrder,
  persistUpdateOrder,
  persistUpdateReturnWithEntities,
  persistUpdateShipment,
  rememberWorkspace,
  removeRecentWorkspace,
  WorkspaceAccessError,
} from '../../services/workspaceService';
import type { WorkspaceDescriptor } from '../../types/domain';
import { createSeedDemoDatabase } from '../demoData';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

describe('workspaceService Split-on-Demand & metadata persistence', () => {
  it('splits a multi-quantity item row atomically when shipping only part of its quantity', async () => {
    const ws = createMemoryWorkspaceDescriptor();
    const db = createSeedDemoDatabase();

    const createdCard = await persistCreateEntity(ws, db, {
      entity_type: 'payment_card',
      card_issuer: 'Chase',
      card_product: 'Sapphire Reserve',
      card_last_digits: '9981',
    });
    const dbWithCard = createdCard.nextSnapshot;

    const { order, items, createdEntities } = await persistNewOrder(ws, dbWithCard, {
      merchant: 'uniqlo.com',
      order_number: '0091827364',
      order_date: '2026-12-03',
      total_amount: 89.7,
      payment_card_id: createdCard.entity.entity_id,
      items: [{ name: 'Supima Cotton Tee', variant: 'White', size: 'L', quantity: 3 }],
    });

    expect(order.order_number).toBe('0091827364');
    expect(items).toHaveLength(1);
    expect(items[0].quantity).toBe(3);
    // New merchant is staged in Entities catalog, and card is strictly resolved by payment_card_id
    expect(createdEntities.map((e) => e.name)).toEqual(['uniqlo.com']);
    expect(order.merchant_id).toBe(createdEntities[0].entity_id);
    expect(order.payment_card_id).toBe(createdCard.entity.entity_id);
    expect(order.card).toBe('Chase Sapphire Reserve 9981');

    // Ship 2 of 3 units in Shipment 1
    const { shipment, updatedItems, splitNewItems } = await persistCreateShipmentWithBinding(
      ws,
      order.order_id,
      {
        label: 'Shipment 1',
        tracking_number: '1Z999AA10123456784',
        status: 'shipped',
        ship_date: '2026-12-04',
      },
      [{ item: items[0], bindQty: 2 }],
      db,
    );

    expect(shipment.carrier).toBe('UPS');
    expect(shipment.carrier_id).toBeTruthy();
    expect(updatedItems).toHaveLength(1);
    expect(updatedItems[0].quantity).toBe(2);
    expect(updatedItems[0].shipment_id).toBe(shipment.shipment_id);

    expect(splitNewItems).toHaveLength(1);
    expect(splitNewItems[0].quantity).toBe(1);
    expect(splitNewItems[0].shipment_id).toBe('');
    expect(splitNewItems[0].item_id).not.toBe(updatedItems[0].item_id);
  });

  it('enforces strict ID-only payment_card linking and allows editing unrelated fields on orders with dangling entity IDs (N3)', async () => {
    const ws = createMemoryWorkspaceDescriptor();
    const db = createSeedDemoDatabase();

    // Unknown non-empty payment_card_id throws ENTITY_NOT_FOUND
    await expect(
      persistNewOrder(ws, db, {
        merchant: 'uniqlo.com',
        order_number: '0091827364',
        order_date: '2026-12-03',
        total_amount: 89.7,
        payment_card_id: 'ent_crd_nonexistent',
        items: [{ name: 'Supima Cotton Tee', quantity: 1 }],
      }),
    ).rejects.toThrow(/ENTITY_NOT_FOUND/);

    // Blank payment_card_id ignores raw card text (zero string/value matching)
    const uncarded = await persistNewOrder(ws, db, {
      merchant: 'uniqlo.com',
      order_number: '0091827365',
      order_date: '2026-12-03',
      total_amount: 40,
      card: 'Amex Platinum CS 1002',
      payment_card_id: '',
      items: [{ name: 'Supima Cotton Tee', quantity: 1 }],
    });
    expect(uncarded.order.payment_card_id).toBe('');
    expect(uncarded.order.card).toBe('');

    // N3: Updating unrelated fields (notes) on an order with dangling merchant_id & payment_card_id succeeds without throwing
    const danglingOrder = {
      ...db.orders[0],
      merchant: 'Deleted Shop',
      merchant_id: 'ent_mer_deleted_999',
      card: 'Deleted Card 9999',
      payment_card_id: 'ent_crd_deleted_999',
    };
    const updated = await persistUpdateOrder(ws, db, danglingOrder, {
      notes: 'Updated note without touching merchant or card',
    });
    expect(updated.order.notes).toBe('Updated note without touching merchant or card');
    expect(updated.order.merchant_id).toBe('ent_mer_deleted_999');
    expect(updated.order.payment_card_id).toBe('ent_crd_deleted_999');
    expect(updated.order.card).toBe('Deleted Card 9999');

    // First-time merchant learns its per-merchant default return policy from the order's entered return window,
    // without overwriting existing merchants on subsequent one-off order overrides
    const firstTime = await persistNewOrder(ws, db, {
      merchant: 'aritzia.com',
      order_number: 'AR-1001',
      order_date: '2026-12-10',
      total_amount: 148,
      return_window_days: 14,
      return_window_anchor: 'delivery',
      return_deadline: '',
      items: [{ name: 'Super Puff', quantity: 1 }],
    });
    expect(firstTime.createdEntities).toHaveLength(1);
    expect(firstTime.createdEntities[0]).toMatchObject({
      name: 'aritzia.com',
      default_return_window_days: 14,
      default_return_window_anchor: 'delivery',
    });

    const dbWithAritzia = {
      ...db,
      orders: [...db.orders, firstTime.order],
      entities: [...db.entities, ...firstTime.createdEntities],
    };
    const secondOrderOverride = await persistNewOrder(ws, dbWithAritzia, {
      merchant: 'aritzia.com',
      merchant_id: firstTime.createdEntities[0].entity_id,
      order_number: 'AR-1002',
      order_date: '2026-12-12',
      total_amount: 88,
      return_window_days: 60,
      return_window_anchor: 'order',
      return_deadline: '',
      items: [{ name: 'Contour Tee', quantity: 1 }],
    });
    expect(secondOrderOverride.createdEntities).toEqual([]);
    expect(secondOrderOverride.order.return_window_days).toBe(60);

    const finalSaleFirstTime = await persistNewOrder(ws, dbWithAritzia, {
      merchant: 'sample-sale.com',
      order_number: 'SS-01',
      order_date: '2026-12-12',
      total_amount: 45,
      return_window_days: null,
      return_window_anchor: '',
      return_deadline: '',
      items: [{ name: 'Final Sale Coat', quantity: 1 }],
    });
    expect(finalSaleFirstTime.createdEntities[0]).toMatchObject({
      name: 'sample-sale.com',
      default_return_window_days: 0,
      default_return_window_anchor: '',
    });
  });

  it('splits a multi-quantity item row when returning only part of a delivered batch', async () => {
    const ws = createMemoryWorkspaceDescriptor();
    const db = createSeedDemoDatabase();

    const { order, items } = await persistNewOrder(ws, db, {
      merchant: 'nike.com',
      order_number: 'NK-5511',
      order_date: '2026-12-01',
      total_amount: 200,
      card: 'Amex Platinum CS 1002',
      items: [{ name: 'Dri-FIT Socks Pack', size: 'L', quantity: 4 }],
    });

    const { ret, updatedItems, splitNewItems } = await persistCreateReturnWithBinding(
      ws,
      order.order_id,
      {
        return_method: 'in_store',
        status: 'return_completed',
        refund_amount: 50,
      },
      [{ item: items[0], bindQty: 1 }],
    );

    expect(ret.return_method).toBe('in_store');
    expect(ret.status).toBe('return_completed');
    expect(updatedItems[0].quantity).toBe(1);
    expect(updatedItems[0].decision).toBe('return');
    expect(updatedItems[0].return_id).toBe(ret.return_id);

    expect(splitNewItems).toHaveLength(1);
    expect(splitNewItems[0].quantity).toBe(3);
    expect(splitNewItems[0].return_id).toBe('');
  });

  it('supports removing bound items, adding eligible unshipped items, and splitting quantities when editing a shipment', async () => {
    const ws = createMemoryWorkspaceDescriptor();
    const db = createSeedDemoDatabase();

    const { order, items } = await persistNewOrder(ws, db, {
      merchant: 'nike.com',
      order_number: 'NK-8899',
      order_date: '2026-12-01',
      total_amount: 300,
      card: 'Amex Platinum CS 1002',
      items: [
        { name: 'Running Top', size: 'L', quantity: 2 },
        { name: 'Running Shorts', size: 'M', quantity: 2 },
      ],
    });

    const created = await persistCreateShipmentWithBinding(
      ws,
      order.order_id,
      { label: 'Shipment 1', status: 'shipped', ship_date: '2026-12-02' },
      [{ item: items[0], bindQty: 2 }],
    );

    const boundTop = created.updatedItems[0];
    const unshippedShorts = items[1];

    // Edit Shipment 1: reduce Running Top from 2 -> 1 (splits 1 back to unshipped),
    // and add 1 of 2 Running Shorts (splits 1 remaining unshipped).
    const edited = await persistUpdateShipment(
      ws,
      created.shipment,
      { label: 'Shipment 1 Updated' },
      [
        { item: boundTop, bindQty: 1 },
        { item: unshippedShorts, bindQty: 1 },
      ],
    );

    expect(edited.shipment.label).toBe('Shipment 1 Updated');
    expect(edited.updatedItems).toHaveLength(2);
    expect(edited.updatedItems.find((i) => i.item_id === boundTop.item_id)).toMatchObject({
      quantity: 1,
      shipment_id: created.shipment.shipment_id,
    });
    expect(edited.updatedItems.find((i) => i.item_id === unshippedShorts.item_id)).toMatchObject({
      quantity: 1,
      shipment_id: created.shipment.shipment_id,
    });
    expect(edited.splitNewItems).toHaveLength(2);
    expect(edited.splitNewItems.every((i) => i.shipment_id === '' && i.quantity === 1)).toBe(true);
  });
});

describe('workspaceService recent workspaces, access errors & memory descriptor', () => {
  const savedStorageGlobals = saveGlobalDescriptors(['localStorage']);

  afterEach(() => {
    restoreGlobalDescriptors(savedStorageGlobals);
  });

  it('includes imagesFolderId in createMemoryWorkspaceDescriptor', () => {
    const mem = createMemoryWorkspaceDescriptor();
    expect(mem.mode).toBe('memory');
    expect(mem.rootFolderId).toBe('mem_folder_root');
    expect(mem.attachmentsFolderId).toBe('mem_folder_attachments');
    expect(mem.imagesFolderId).toBe('mem_folder_images');
    expect(mem.canEdit).toBe(true);
  });

  it('constructs WorkspaceAccessError with code, status, link, and Error semantics', () => {
    const link = {
      sheetId: 'sheet_blocked_1',
      folderId: 'fld_blocked_1',
      imagesFolderId: 'img_blocked_1',
      attachmentsFolderId: 'att_blocked_1',
      name: 'Family Orders',
    };
    const err = new WorkspaceAccessError('NO_ACCESS', 403, link, 'Drive API (403): Forbidden');

    expect(err).toBeInstanceOf(Error);
    expect(err).toBeInstanceOf(WorkspaceAccessError);
    expect(err.name).toBe('WorkspaceAccessError');
    expect(err.code).toBe('NO_ACCESS');
    expect(err.status).toBe(403);
    expect(err.link).toEqual(link);
    expect(err.message).toBe('Drive API (403): Forbidden');

    const uninitErr = new WorkspaceAccessError(
      'READ_ONLY_UNINIT',
      403,
      { sheetId: 'sheet_2' },
      'Not initialized',
    );
    expect(uninitErr.code).toBe('READ_ONLY_UNINIT');
    expect(uninitErr.status).toBe(403);
  });

  it('round-trips rememberWorkspace and removeRecentWorkspace with localStorage and ignores non-google descriptors', () => {
    const mockLocal = createMemoryStorage();
    Object.defineProperty(globalThis, 'localStorage', {
      value: mockLocal,
      configurable: true,
      writable: true,
    });

    const ws1: WorkspaceDescriptor = {
      id: 'sheet_alpha',
      name: 'Alpha Orders',
      mode: 'google',
      rootFolderId: 'fld_alpha',
      imagesFolderId: 'img_alpha',
      attachmentsFolderId: 'att_alpha',
      canEdit: true,
      lastOpenedAt: '2026-12-01T00:00:00.000Z',
    };
    const ws2: WorkspaceDescriptor = {
      id: 'sheet_beta',
      name: 'Beta Orders',
      mode: 'google',
      rootFolderId: 'fld_beta',
      canEdit: false,
      lastOpenedAt: '2026-12-02T00:00:00.000Z',
    };

    expect(loadRecentWorkspaces()).toEqual([]);

    const afterFirst = rememberWorkspace(ws1);
    expect(afterFirst.map((w) => w.id)).toEqual(['sheet_alpha']);

    // Non-google workspaces should not be persisted into recent workspaces
    const afterMemory = rememberWorkspace(createMemoryWorkspaceDescriptor());
    expect(afterMemory.map((w) => w.id)).toEqual(['sheet_alpha']);

    const afterSecond = rememberWorkspace(ws2);
    expect(afterSecond.map((w) => w.id)).toEqual(['sheet_beta', 'sheet_alpha']);
    expect(loadRecentWorkspaces().map((w) => w.id)).toEqual(['sheet_beta', 'sheet_alpha']);

    // Re-remembering ws1 moves it to the front without duplicating
    const afterReorder = rememberWorkspace({ ...ws1, name: 'Alpha Renamed' });
    expect(afterReorder.map((w) => w.id)).toEqual(['sheet_alpha', 'sheet_beta']);
    expect(afterReorder[0].name).toBe('Alpha Renamed');

    // Removing ws1 leaves only ws2
    const afterRemove = removeRecentWorkspace('sheet_alpha');
    expect(afterRemove.map((w) => w.id)).toEqual(['sheet_beta']);
    expect(loadRecentWorkspaces().map((w) => w.id)).toEqual(['sheet_beta']);

    // Removing a non-existent id is a safe no-op
    const afterNoop = removeRecentWorkspace('sheet_nonexistent');
    expect(afterNoop.map((w) => w.id)).toEqual(['sheet_beta']);

    // Cross-account isolation: Alice's recent workspaces never bleed into Bob's bucket
    rememberWorkspace(ws1, 'Alice@gmail.com');
    expect(loadRecentWorkspaces('alice@gmail.com').map((w) => w.id)).toEqual(['sheet_alpha']);
    expect(loadRecentWorkspaces('bob@gmail.com')).toEqual([]);
  });

  it('resolves live snapshot items for split bindings, rejects bindQty <= 0 or already-bound FKs, and enforces in_store return status/date invariants', async () => {
    const memWs = createMemoryWorkspaceDescriptor();
    const snap = createSeedDemoDatabase();
    const order = snap.orders[0];
    const baseUnbound = snap.items.find((i) => i.order_id === order.order_id)!;
    const liveSnap = {
      ...snap,
      items: snap.items.map((i) =>
        i.item_id === baseUnbound.item_id
          ? { ...i, quantity: 3, shipment_id: '', return_id: '', notes: 'live-note' }
          : i,
      ),
    };
    const staleCallerItem = { ...baseUnbound, quantity: 5, shipment_id: '', notes: 'stale-note' };

    const created = await persistCreateShipmentWithBinding(
      memWs,
      order.order_id,
      { status: 'pending', carrier: 'UPS' },
      [
        { item: staleCallerItem, bindQty: 1 },
        { item: staleCallerItem, bindQty: 2 }, // duplicate item_id ignored
      ],
      liveSnap,
    );
    expect(created.updatedItems).toHaveLength(1);
    expect(created.updatedItems[0].quantity).toBe(1);
    expect(created.updatedItems[0].notes).toBe('live-note');
    expect(created.splitNewItems).toHaveLength(1);
    expect(created.splitNewItems[0].quantity).toBe(2); // 3 - 1 = 2 (from live quantity 3, NOT stale 5!)

    // Already-bound shipment_id and bindQty <= 0 are skipped cleanly
    const postFirstSnap = {
      ...liveSnap,
      items: [created.updatedItems[0], ...created.splitNewItems],
    };
    const second = await persistCreateShipmentWithBinding(
      memWs,
      order.order_id,
      { status: 'pending' },
      [
        { item: created.updatedItems[0], bindQty: 1 },
        { item: created.splitNewItems[0], bindQty: 0 },
      ],
      postFirstSnap,
    );
    expect(second.updatedItems).toHaveLength(0);
    expect(second.splitNewItems).toHaveLength(0);

    // Switching a mail return in 'shipped' status to 'in_store' clamps status to 'pending' and clears mail dates
    const mailRet = await persistCreateReturnWithBinding(
      memWs,
      order.order_id,
      {
        return_method: 'mail',
        status: 'shipped',
        carrier: 'UPS',
        tracking_number: '1Z999AA10123456784',
      },
      [],
      liveSnap,
    );
    expect(mailRet.ret.ship_date).not.toBe('');
    const switchedToInStore = await persistUpdateReturnWithEntities(
      memWs,
      liveSnap,
      mailRet.ret,
      { return_method: 'in_store' },
    );
    expect(switchedToInStore.ret.status).toBe('pending');
    expect(switchedToInStore.ret.carrier).toBe('');
    expect(switchedToInStore.ret.tracking_number).toBe('');
    expect(switchedToInStore.ret.ship_date).toBe('');
  });
});
