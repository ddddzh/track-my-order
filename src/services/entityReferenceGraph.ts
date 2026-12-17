import type {
  DatabaseSnapshot,
  EntityRecord,
  OrderRecord,
  ReturnRecord,
  ShipmentRecord,
} from '../types/domain';
import { recordMatchesEntity } from '../lib/google/schema';
import type { CellPatchById } from '../lib/google/sheetsClient';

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
      recordMatchesEntity(matchTarget, order.merchant_id)
    ) {
      const next: OrderRecord = {
        ...order,
        merchant: replacementName,
        merchant_id: replacementId,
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
      recordMatchesEntity(matchTarget, order.payment_card_id)
    ) {
      const next: OrderRecord = {
        ...order,
        card: replacementName,
        payment_card_id: replacementId,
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
      recordMatchesEntity(matchTarget, shipment.carrier_id)
    ) {
      const next: ShipmentRecord = {
        ...shipment,
        carrier: replacementName,
        carrier_id: replacementId,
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
      recordMatchesEntity(matchTarget, ret.carrier_id)
    ) {
      const next: ReturnRecord = {
        ...ret,
        carrier: replacementName,
        carrier_id: replacementId,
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
