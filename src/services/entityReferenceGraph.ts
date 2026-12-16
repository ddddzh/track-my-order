import type {
  DatabaseSnapshot,
  EntityRecord,
  OrderRecord,
  ReturnRecord,
  ShipmentRecord,
  UnlinkedReconciliationIssue,
} from '../types/domain';
import {
  makeIgnoredUnlinkedKey,
  normalizeEntityName,
  recordMatchesEntity,
  type SheetCellValue,
} from '../lib/google/schema';
import type { CellPatchById } from '../lib/google/sheetsClient';

type ReconciliationRef = UnlinkedReconciliationIssue['refs'][number];

interface EntityPropagationResult {
  cellUpdates: CellPatchById[];
  updatedOrders: OrderRecord[];
  updatedShipments: ShipmentRecord[];
  updatedReturns: ReturnRecord[];
  nextOrders: OrderRecord[];
  nextShipments: ShipmentRecord[];
  nextReturns: ReturnRecord[];
}

export function propagateCanonicalEntityAcrossSnapshot(
  snapshot: DatabaseSnapshot,
  matchTarget: EntityRecord,
  replacementId: string,
  replacementName: string,
  now: string,
): EntityPropagationResult {
  const cellUpdates: CellPatchById[] = [];
  const updatedOrders: OrderRecord[] = [];
  const updatedShipments: ShipmentRecord[] = [];
  const updatedReturns: ReturnRecord[] = [];

  const nextOrders = snapshot.orders.map((order) => {
    if (
      matchTarget.entity_type === 'merchant' &&
      recordMatchesEntity(matchTarget, order.merchant_id, order.merchant_raw ?? order.merchant)
    ) {
      const next: OrderRecord = {
        ...order,
        merchant: replacementName,
        merchant_id: replacementId,
        merchant_raw: replacementName,
        updated_at: now,
      };
      updatedOrders.push(next);
      cellUpdates.push({
        tab: 'Orders',
        id: order.order_id,
        cells: { merchant: replacementName, merchant_id: replacementId, updated_at: now },
      });
      return next;
    }

    if (
      matchTarget.entity_type === 'payment_card' &&
      recordMatchesEntity(matchTarget, order.payment_card_id, order.card_raw ?? order.card)
    ) {
      const next: OrderRecord = {
        ...order,
        card: replacementName,
        payment_card_id: replacementId,
        card_raw: replacementName,
        updated_at: now,
      };
      updatedOrders.push(next);
      cellUpdates.push({
        tab: 'Orders',
        id: order.order_id,
        cells: { card: replacementName, payment_card_id: replacementId, updated_at: now },
      });
      return next;
    }

    return order;
  });

  const nextShipments = snapshot.shipments.map((shipment) => {
    if (
      matchTarget.entity_type === 'carrier' &&
      recordMatchesEntity(matchTarget, shipment.carrier_id, shipment.carrier_raw ?? shipment.carrier)
    ) {
      const next: ShipmentRecord = {
        ...shipment,
        carrier: replacementName,
        carrier_id: replacementId,
        carrier_raw: replacementName,
        updated_at: now,
      };
      updatedShipments.push(next);
      cellUpdates.push({
        tab: 'Shipments',
        id: shipment.shipment_id,
        cells: { carrier: replacementName, carrier_id: replacementId, updated_at: now },
      });
      return next;
    }
    return shipment;
  });

  const nextReturns = snapshot.returns.map((ret) => {
    if (
      matchTarget.entity_type === 'carrier' &&
      recordMatchesEntity(matchTarget, ret.carrier_id, ret.carrier_raw ?? ret.carrier)
    ) {
      const next: ReturnRecord = {
        ...ret,
        carrier: replacementName,
        carrier_id: replacementId,
        carrier_raw: replacementName,
        updated_at: now,
      };
      updatedReturns.push(next);
      cellUpdates.push({
        tab: 'Returns',
        id: ret.return_id,
        cells: { carrier: replacementName, carrier_id: replacementId, updated_at: now },
      });
      return next;
    }
    return ret;
  });

  return {
    cellUpdates,
    updatedOrders,
    updatedShipments,
    updatedReturns,
    nextOrders,
    nextShipments,
    nextReturns,
  };
}

function unlinkCarrierRecords<
  T extends { carrier: string; carrier_id?: string; carrier_raw?: string; updated_at: string },
>(
  records: readonly T[],
  tab: 'Shipments' | 'Returns',
  getId: (record: T) => string,
  target: EntityRecord,
  ignoredKeys: Set<string>,
  cellUpdates: CellPatchById[],
  updatedOut: T[],
  now: string,
): T[] {
  if (target.entity_type !== 'carrier') return [...records];
  return records.map((record) => {
    if ((record.carrier_id ?? '').trim() !== target.entity_id) return record;
    const existingText = (record.carrier_raw ?? record.carrier ?? '').trim();
    const preservedText = existingText || target.name;
    ignoredKeys.add(makeIgnoredUnlinkedKey('carrier', preservedText));
    const next: T = {
      ...record,
      carrier: preservedText,
      carrier_id: '',
      carrier_raw: preservedText,
      updated_at: now,
    };
    updatedOut.push(next);
    const cells: Record<string, SheetCellValue> = { carrier_id: '', updated_at: now };
    if (!existingText) cells.carrier = preservedText;
    cellUpdates.push({ tab, id: getId(record), cells });
    return next;
  });
}

export function unlinkEntityAcrossSnapshot(
  snapshot: DatabaseSnapshot,
  target: EntityRecord,
  now: string,
): EntityPropagationResult & { nextIgnored: string[] } {
  const cellUpdates: CellPatchById[] = [];
  const updatedOrders: OrderRecord[] = [];
  const updatedShipments: ShipmentRecord[] = [];
  const updatedReturns: ReturnRecord[] = [];
  const ignoredKeys = new Set<string>(snapshot.meta.ignored_unlinked ?? []);
  ignoredKeys.add(makeIgnoredUnlinkedKey(target.entity_type, target.normalized_name));

  const nextOrders = snapshot.orders.map((order) => {
    if (
      target.entity_type === 'merchant' &&
      (order.merchant_id ?? '').trim() === target.entity_id
    ) {
      const existingText = (order.merchant_raw ?? order.merchant ?? '').trim();
      const preservedText = existingText || target.name;
      ignoredKeys.add(makeIgnoredUnlinkedKey('merchant', preservedText));
      const next: OrderRecord = {
        ...order,
        merchant: preservedText,
        merchant_id: '',
        merchant_raw: preservedText,
        updated_at: now,
      };
      updatedOrders.push(next);
      const cells: Record<string, SheetCellValue> = { merchant_id: '', updated_at: now };
      if (!existingText) cells.merchant = preservedText;
      cellUpdates.push({ tab: 'Orders', id: order.order_id, cells });
      return next;
    }

    if (
      target.entity_type === 'payment_card' &&
      (order.payment_card_id ?? '').trim() === target.entity_id
    ) {
      const existingText = (order.card_raw ?? order.card ?? '').trim();
      const preservedText = existingText || target.name;
      ignoredKeys.add(makeIgnoredUnlinkedKey('payment_card', preservedText));
      const next: OrderRecord = {
        ...order,
        card: preservedText,
        payment_card_id: '',
        card_raw: preservedText,
        updated_at: now,
      };
      updatedOrders.push(next);
      const cells: Record<string, SheetCellValue> = { payment_card_id: '', updated_at: now };
      if (!existingText) cells.card = preservedText;
      cellUpdates.push({ tab: 'Orders', id: order.order_id, cells });
      return next;
    }

    return order;
  });

  const nextShipments = unlinkCarrierRecords(
    snapshot.shipments,
    'Shipments',
    (s) => s.shipment_id,
    target,
    ignoredKeys,
    cellUpdates,
    updatedShipments,
    now,
  );
  const nextReturns = unlinkCarrierRecords(
    snapshot.returns,
    'Returns',
    (r) => r.return_id,
    target,
    ignoredKeys,
    cellUpdates,
    updatedReturns,
    now,
  );

  return {
    cellUpdates,
    updatedOrders,
    updatedShipments,
    updatedReturns,
    nextOrders,
    nextShipments,
    nextReturns,
    nextIgnored: Array.from(ignoredKeys),
  };
}

export function applyEntityLinkToRefs(
  snapshot: DatabaseSnapshot,
  refs: ReadonlyArray<ReconciliationRef>,
  targetEntity: EntityRecord,
  now: string,
): EntityPropagationResult {
  const orderRefsById = new Map<string, ReconciliationRef[]>();
  const shipmentRefIds = new Set<string>();
  const returnRefIds = new Set<string>();

  for (const ref of refs) {
    if (ref.tab === 'Orders') {
      const list = orderRefsById.get(ref.recordId);
      if (list) list.push(ref);
      else orderRefsById.set(ref.recordId, [ref]);
    } else if (ref.tab === 'Shipments') {
      shipmentRefIds.add(ref.recordId);
    } else if (ref.tab === 'Returns') {
      returnRefIds.add(ref.recordId);
    }
  }

  const cellUpdates: CellPatchById[] = [];
  const updatedOrders: OrderRecord[] = [];
  const updatedShipments: ShipmentRecord[] = [];
  const updatedReturns: ReturnRecord[] = [];

  const nextOrders = snapshot.orders.map((order) => {
    const matchedRefs = orderRefsById.get(order.order_id);
    if (!matchedRefs || matchedRefs.length === 0) return order;
    let next = order;
    const cells: Record<string, SheetCellValue> = { updated_at: now };

    for (const ref of matchedRefs) {
      if (ref.idField === 'merchant_id') {
        next = {
          ...next,
          merchant: targetEntity.name,
          merchant_id: targetEntity.entity_id,
          merchant_raw: targetEntity.name,
          updated_at: now,
        };
        cells.merchant = targetEntity.name;
        cells.merchant_id = targetEntity.entity_id;
      } else if (ref.idField === 'payment_card_id') {
        next = {
          ...next,
          card: targetEntity.name,
          payment_card_id: targetEntity.entity_id,
          card_raw: targetEntity.name,
          updated_at: now,
        };
        cells.card = targetEntity.name;
        cells.payment_card_id = targetEntity.entity_id;
      }
    }

    updatedOrders.push(next);
    cellUpdates.push({ tab: 'Orders', id: order.order_id, cells });
    return next;
  });

  const nextShipments = snapshot.shipments.map((shipment) => {
    if (!shipmentRefIds.has(shipment.shipment_id)) return shipment;
    const next: ShipmentRecord = {
      ...shipment,
      carrier: targetEntity.name,
      carrier_id: targetEntity.entity_id,
      carrier_raw: targetEntity.name,
      updated_at: now,
    };
    updatedShipments.push(next);
    cellUpdates.push({
      tab: 'Shipments',
      id: shipment.shipment_id,
      cells: {
        carrier: targetEntity.name,
        carrier_id: targetEntity.entity_id,
        updated_at: now,
      },
    });
    return next;
  });

  const nextReturns = snapshot.returns.map((ret) => {
    if (!returnRefIds.has(ret.return_id)) return ret;
    const next: ReturnRecord = {
      ...ret,
      carrier: targetEntity.name,
      carrier_id: targetEntity.entity_id,
      carrier_raw: targetEntity.name,
      updated_at: now,
    };
    updatedReturns.push(next);
    cellUpdates.push({
      tab: 'Returns',
      id: ret.return_id,
      cells: {
        carrier: targetEntity.name,
        carrier_id: targetEntity.entity_id,
        updated_at: now,
      },
    });
    return next;
  });

  return {
    cellUpdates,
    updatedOrders,
    updatedShipments,
    updatedReturns,
    nextOrders,
    nextShipments,
    nextReturns,
  };
}

type MismatchSyncDecision = (
  refKey: string,
  recordEntityId: string | undefined,
  rawText: string | undefined,
) => { syncSheet: boolean; updateCanonicalOnly: boolean };

function createMismatchRowSyncDecider(
  currentEntity: EntityRecord,
  adoptedRefKeys: ReadonlySet<string>,
  cleanText: string,
): MismatchSyncDecision {
  const oldCanonicalTrimmed = currentEntity.name.trim();
  return (refKey, recordEntityId, rawText) => {
    const id = (recordEntityId ?? '').trim();
    const raw = (rawText ?? '').trim();
    if (!id) {
      if (raw && normalizeEntityName(raw) === currentEntity.normalized_name) {
        return { syncSheet: true, updateCanonicalOnly: false };
      }
      return { syncSheet: false, updateCanonicalOnly: false };
    }
    if (id !== currentEntity.entity_id) {
      return { syncSheet: false, updateCanonicalOnly: false };
    }
    if (adoptedRefKeys.has(refKey) || !raw || raw === oldCanonicalTrimmed || raw === cleanText) {
      return { syncSheet: true, updateCanonicalOnly: false };
    }
    return { syncSheet: false, updateCanonicalOnly: true };
  };
}

function syncMismatchAdoptedCarriers<
  T extends { carrier: string; carrier_id?: string; carrier_raw?: string; updated_at: string },
>(params: {
  records: readonly T[];
  tab: 'Shipments' | 'Returns';
  getId: (record: T) => string;
  currentEntity: EntityRecord;
  updatedEntity: EntityRecord;
  cleanText: string;
  shouldSyncLinkedRow: MismatchSyncDecision;
  cellUpdates: CellPatchById[];
  now: string;
}): { nextRecords: T[]; updatedRecords: T[] } {
  const {
    records,
    tab,
    getId,
    currentEntity,
    updatedEntity,
    cleanText,
    shouldSyncLinkedRow,
    cellUpdates,
    now,
  } = params;
  const updatedRecords: T[] = [];
  if (currentEntity.entity_type !== 'carrier') {
    return { nextRecords: [...records], updatedRecords };
  }

  const nextRecords = records.map((record) => {
    const id = getId(record);
    const decision = shouldSyncLinkedRow(
      `${tab}:${id}:carrier_id`,
      record.carrier_id,
      record.carrier_raw ?? record.carrier,
    );
    if (decision.syncSheet) {
      const next: T = {
        ...record,
        carrier: cleanText,
        carrier_id: updatedEntity.entity_id,
        carrier_raw: cleanText,
        updated_at: now,
      };
      updatedRecords.push(next);
      cellUpdates.push({
        tab,
        id,
        cells: { carrier: cleanText, carrier_id: updatedEntity.entity_id, updated_at: now },
      });
      return next;
    }
    if (decision.updateCanonicalOnly) {
      return { ...record, carrier: cleanText };
    }
    return record;
  });

  return { nextRecords, updatedRecords };
}

export function applyMismatchAdoptEntityRename(
  snapshot: DatabaseSnapshot,
  currentEntity: EntityRecord,
  updatedEntity: EntityRecord,
  refs: ReadonlyArray<ReconciliationRef>,
  cleanText: string,
  now: string,
): EntityPropagationResult & { canonicalFolderSyncOrders: OrderRecord[] } {
  const adoptedRefKeys = new Set(refs.map((r) => `${r.tab}:${r.recordId}:${r.idField}`));
  const shouldSyncLinkedRow = createMismatchRowSyncDecider(
    currentEntity,
    adoptedRefKeys,
    cleanText,
  );

  const cellUpdates: CellPatchById[] = [
    {
      tab: 'Entities',
      id: updatedEntity.entity_id,
      cells: {
        name: updatedEntity.name,
        normalized_name: updatedEntity.normalized_name,
        updated_at: now,
      },
    },
  ];
  const updatedOrders: OrderRecord[] = [];
  const canonicalFolderSyncOrders: OrderRecord[] = [];

  const nextOrders = snapshot.orders.map((order) => {
    if (currentEntity.entity_type === 'merchant') {
      const decision = shouldSyncLinkedRow(
        `Orders:${order.order_id}:merchant_id`,
        order.merchant_id,
        order.merchant_raw ?? order.merchant,
      );
      if (decision.syncSheet) {
        const next: OrderRecord = {
          ...order,
          merchant: cleanText,
          merchant_id: updatedEntity.entity_id,
          merchant_raw: cleanText,
          updated_at: now,
        };
        updatedOrders.push(next);
        cellUpdates.push({
          tab: 'Orders',
          id: order.order_id,
          cells: { merchant: cleanText, merchant_id: updatedEntity.entity_id, updated_at: now },
        });
        return next;
      }
      if (decision.updateCanonicalOnly) {
        const canonicalNext = { ...order, merchant: cleanText };
        canonicalFolderSyncOrders.push(canonicalNext);
        return canonicalNext;
      }
    }

    if (currentEntity.entity_type === 'payment_card') {
      const decision = shouldSyncLinkedRow(
        `Orders:${order.order_id}:payment_card_id`,
        order.payment_card_id,
        order.card_raw ?? order.card,
      );
      if (decision.syncSheet) {
        const next: OrderRecord = {
          ...order,
          card: cleanText,
          payment_card_id: updatedEntity.entity_id,
          card_raw: cleanText,
          updated_at: now,
        };
        updatedOrders.push(next);
        cellUpdates.push({
          tab: 'Orders',
          id: order.order_id,
          cells: { card: cleanText, payment_card_id: updatedEntity.entity_id, updated_at: now },
        });
        return next;
      }
      if (decision.updateCanonicalOnly) {
        return { ...order, card: cleanText };
      }
    }

    return order;
  });

  const shipmentRes = syncMismatchAdoptedCarriers({
    records: snapshot.shipments,
    tab: 'Shipments',
    getId: (s) => s.shipment_id,
    currentEntity,
    updatedEntity,
    cleanText,
    shouldSyncLinkedRow,
    cellUpdates,
    now,
  });
  const returnRes = syncMismatchAdoptedCarriers({
    records: snapshot.returns,
    tab: 'Returns',
    getId: (r) => r.return_id,
    currentEntity,
    updatedEntity,
    cleanText,
    shouldSyncLinkedRow,
    cellUpdates,
    now,
  });

  return {
    cellUpdates,
    updatedOrders,
    updatedShipments: shipmentRes.updatedRecords,
    updatedReturns: returnRes.updatedRecords,
    nextOrders,
    nextShipments: shipmentRes.nextRecords,
    nextReturns: returnRes.nextRecords,
    canonicalFolderSyncOrders,
  };
}
