import { afterEach, describe, expect, it } from 'vitest';
import {
  createMemoryWorkspaceDescriptor,
  loadRecentWorkspaces,
  persistCreateReturnWithBinding,
  persistCreateShipmentWithBinding,
  persistNewOrder,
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

    const { order, items, nextMeta, createdEntities } = await persistNewOrder(ws, db, {
      merchant: 'uniqlo.com',
      order_number: '0091827364',
      order_date: '2026-12-03',
      total_amount: 89.7,
      card: 'Chase Sapphire Reserve',
      items: [{ name: 'Supima Cotton Tee', variant: 'White', size: 'L', quantity: 3 }],
    });

    expect(order.order_number).toBe('0091827364');
    expect(items).toHaveLength(1);
    expect(items[0].quantity).toBe(3);
    // Constraint 8: legacy _Meta.saved_* stays frozen once Entities is initialized
    expect(nextMeta.saved_merchants).toEqual(db.meta.saved_merchants);
    expect(nextMeta.saved_cards).toEqual(db.meta.saved_cards);
    expect(nextMeta.saved_merchants).not.toContain('uniqlo.com');
    expect(nextMeta.saved_cards).not.toContain('Chase Sapphire Reserve');
    // New entities are staged in Entities catalog and linked via FK columns
    expect(createdEntities.map((e) => e.name)).toEqual(['uniqlo.com', 'Chase Sapphire Reserve']);
    expect(order.merchant_id).toBe(createdEntities[0].entity_id);
    expect(order.payment_card_id).toBe(createdEntities[1].entity_id);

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

  it('preserves legacy _Meta.saved_* fallback behavior when Entities tab is not initialized', async () => {
    const ws = createMemoryWorkspaceDescriptor();
    const db = createSeedDemoDatabase();
    const legacyDb = {
      ...db,
      meta: { ...db.meta, schema_version: '1.4' },
      entities: [],
      hasEntitiesTab: false,
    };

    const { order, nextMeta, createdEntities } = await persistNewOrder(ws, legacyDb, {
      merchant: 'uniqlo.com',
      order_number: '0091827364',
      order_date: '2026-12-03',
      total_amount: 89.7,
      card: 'Chase Sapphire Reserve',
      items: [{ name: 'Supima Cotton Tee', quantity: 1 }],
    });

    expect(createdEntities).toEqual([]);
    expect(order.merchant_id).toBe('');
    expect(order.payment_card_id).toBe('');
    expect(nextMeta.saved_merchants).toContain('uniqlo.com');
    expect(nextMeta.saved_cards).toContain('Chase Sapphire Reserve');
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
  const originalLocalStorage = globalThis.localStorage;

  afterEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: originalLocalStorage,
      configurable: true,
      writable: true,
    });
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
  });
});
