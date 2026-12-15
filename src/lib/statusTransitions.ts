import type { ReturnRecord, ReturnStatus, ShipmentStatus } from '../types/domain';

export interface ShipmentNextAction {
  nextStatus: ShipmentStatus;
  labelKey: 'markShipped' | 'markDelivered';
  requiresDialog: true;
}

export function getShipmentNextAction(status: ShipmentStatus): ShipmentNextAction | null {
  if (status === 'pending') {
    return { nextStatus: 'shipped', labelKey: 'markShipped', requiresDialog: true };
  }
  if (status === 'shipped') {
    return { nextStatus: 'delivered', labelKey: 'markDelivered', requiresDialog: true };
  }
  return null;
}

export type ReturnTransitionDialogKind =
  | 'none'
  | 'requested'
  | 'shipped'
  | 'delivered'
  | 'return_completed'
  | 'in_store_completed'
  | 'refunded';

export interface ReturnNextAction {
  nextStatus: ReturnStatus;
  labelKey:
    | 'markRequested'
    | 'markPacked'
    | 'markShipped'
    | 'markDelivered'
    | 'markCompleted'
    | 'markInStoreCompleted'
    | 'markRefunded';
  dialog: ReturnTransitionDialogKind;
  recordDate: boolean;
}

export function getReturnNextAction(
  ret: Pick<ReturnRecord, 'return_method' | 'status'>,
): ReturnNextAction | null {
  if (ret.return_method === 'in_store') {
    if (ret.status === 'pending') {
      return {
        nextStatus: 'return_completed',
        labelKey: 'markInStoreCompleted',
        dialog: 'in_store_completed',
        recordDate: true,
      };
    }
    if (ret.status === 'return_completed') {
      return {
        nextStatus: 'refunded',
        labelKey: 'markRefunded',
        dialog: 'refunded',
        recordDate: true,
      };
    }
    return null;
  }

  // Mail return linear flow (no shortcut jumps; unusual edits go through Raw Edit)
  switch (ret.status) {
    case 'pending':
      return {
        nextStatus: 'requested',
        labelKey: 'markRequested',
        dialog: 'requested',
        recordDate: false,
      };
    case 'requested':
      return {
        nextStatus: 'packed',
        labelKey: 'markPacked',
        dialog: 'none',
        recordDate: false,
      };
    case 'packed':
      return {
        nextStatus: 'shipped',
        labelKey: 'markShipped',
        dialog: 'shipped',
        recordDate: true,
      };
    case 'shipped':
      return {
        nextStatus: 'delivered',
        labelKey: 'markDelivered',
        dialog: 'delivered',
        recordDate: true,
      };
    case 'delivered':
      return {
        nextStatus: 'return_completed',
        labelKey: 'markCompleted',
        dialog: 'return_completed',
        recordDate: false,
      };
    case 'return_completed':
      return {
        nextStatus: 'refunded',
        labelKey: 'markRefunded',
        dialog: 'refunded',
        recordDate: true,
      };
    case 'refunded':
      return null;
  }
}
