import type {
  ItemDecision,
  ItemRecord,
  OrderRecord,
  OrderStatusOverride,
  ReturnMethod,
  ReturnRecord,
  ReturnStatus,
  ReturnWindowAnchor,
  ShipmentRecord,
  ShipmentStatus,
} from '../../types/domain';
import { resolveItemImageUrl } from '../../lib/itemImage';

export function resolveDraftItemInheritedImage(
  params: {
    editingItemId?: string;
    orderId: string;
    name: string;
    variant: string;
    sku: string;
    imageUrl: string;
  },
  allItems: readonly ItemRecord[],
): string {
  if (params.imageUrl.trim()) return '';
  if (!params.name.trim() && !params.sku) return '';
  return resolveItemImageUrl(
    {
      item_id: params.editingItemId ?? '__draft__',
      order_id: params.orderId,
      category: '',
      name: params.name,
      variant: params.variant,
      sku: params.sku,
      size: '',
      quantity: 1,
      unit_price: null,
      image_url: '',
      shipment_id: '',
      decision: 'undecided',
      return_id: '',
      notes: '',
      updated_at: '',
    },
    allItems,
  );
}

export function parseCurrencyAmount(raw: string): number | null {
  const cleaned = raw.replace(/[$,\s]/g, '');
  if (!cleaned) return null;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
}

export interface ItemFormBaseline {
  name: string;
  category: string;
  variant: string;
  sku: string;
  size: string;
  quantity: number;
  unitPrice: number | null;
  imageUrl: string;
  effectiveImageUrl: string;
  decision: ItemDecision;
  notes: string;
}

export function captureItemFormBaseline(
  editingItem: ItemRecord,
  initialEffectiveImg: string,
): ItemFormBaseline {
  return {
    name: editingItem.name.trim(),
    category: editingItem.category.trim(),
    variant: editingItem.variant.trim(),
    sku: editingItem.sku.trim(),
    size: editingItem.size.trim(),
    quantity: editingItem.quantity,
    unitPrice: editingItem.unit_price,
    imageUrl: editingItem.image_url.trim(),
    effectiveImageUrl: initialEffectiveImg,
    decision: editingItem.decision,
    notes: editingItem.notes.trim(),
  };
}

function setIfDirty<T extends object, K extends keyof T>(
  target: Partial<T>,
  key: K,
  hasBaseline: boolean,
  nextValue: T[K],
  baseValue: T[K] | undefined,
): void {
  if (!hasBaseline || nextValue !== baseValue) {
    target[key] = nextValue;
  }
}

export function buildDirtyItemPatch(params: {
  base: ItemFormBaseline | null;
  editingItem: ItemRecord;
  name: string;
  category: string;
  variant: string;
  sku: string;
  size: string;
  quantity: number;
  validPrice: number | null;
  imageUrl: string;
  finalImageUrl: string;
  imageExplicitlyChanged: boolean;
  decision: ItemDecision;
  notes: string;
}): {
  dirtyPatch: Partial<
    Pick<
      ItemRecord,
      | 'name'
      | 'category'
      | 'variant'
      | 'sku'
      | 'size'
      | 'quantity'
      | 'unit_price'
      | 'image_url'
      | 'decision'
      | 'notes'
    >
  >;
  imageActuallyChanged: boolean;
} {
  const { base, editingItem } = params;
  const hasBase = base !== null;
  const cleanName = params.name.trim();
  const cleanCategory = params.category.trim();
  const cleanSize = params.size.trim();
  const cleanNotes = params.notes.trim();
  const cleanImg = params.imageUrl.trim();
  const baseImg = base ? base.imageUrl : editingItem.image_url.trim();
  const baseEffectiveImg = base ? base.effectiveImageUrl : '';
  const imageActuallyChanged =
    params.imageExplicitlyChanged ||
    cleanImg !== baseImg ||
    (Boolean(cleanImg) && params.finalImageUrl !== baseEffectiveImg);

  const dirtyPatch: ReturnType<typeof buildDirtyItemPatch>['dirtyPatch'] = {};
  setIfDirty(dirtyPatch, 'name', hasBase, cleanName, base?.name);
  setIfDirty(dirtyPatch, 'category', hasBase, cleanCategory, base?.category);
  setIfDirty(dirtyPatch, 'variant', hasBase, params.variant, base?.variant);
  setIfDirty(dirtyPatch, 'sku', hasBase, params.sku, base?.sku);
  setIfDirty(dirtyPatch, 'size', hasBase, cleanSize, base?.size);
  setIfDirty(dirtyPatch, 'quantity', hasBase, params.quantity, base?.quantity);
  setIfDirty(dirtyPatch, 'unit_price', hasBase, params.validPrice, base?.unitPrice);
  if (!hasBase || imageActuallyChanged) dirtyPatch.image_url = cleanImg;
  setIfDirty(dirtyPatch, 'decision', hasBase, params.decision, base?.decision);
  setIfDirty(dirtyPatch, 'notes', hasBase, cleanNotes, base?.notes);

  return { dirtyPatch, imageActuallyChanged };
}

export interface OrderFormBaseline {
  merchant: string;
  merchantId: string;
  title: string;
  orderNumber: string;
  orderDate: string;
  totalAmount: number | null;
  card: string;
  paymentCardId: string;
  returnWindowDays: number | null;
  returnWindowAnchor: ReturnWindowAnchor;
  returnDeadline: string;
  statusOverride: OrderStatusOverride;
  notes: string;
}

export function buildDirtyOrderPatch(params: {
  base: OrderFormBaseline | null;
  merchant: string;
  merchantId: string;
  title: string;
  orderNumber: string;
  orderDate: string;
  validAmount: number | null;
  card: string;
  paymentCardId: string;
  statusOverride: OrderStatusOverride;
  validDays: number | null;
  validAnchor: ReturnWindowAnchor;
  returnDeadline: string;
  notes: string;
}): Partial<
  Pick<
    OrderRecord,
    | 'merchant'
    | 'merchant_id'
    | 'title'
    | 'order_number'
    | 'order_date'
    | 'total_amount'
    | 'card'
    | 'payment_card_id'
    | 'status_override'
    | 'return_window_days'
    | 'return_window_anchor'
    | 'return_deadline'
    | 'notes'
  >
> {
  const { base } = params;
  const dirtyPatch: ReturnType<typeof buildDirtyOrderPatch> = {};

  if (!base || params.merchant.trim() !== base.merchant.trim() || params.merchantId !== base.merchantId) {
    dirtyPatch.merchant = params.merchant.trim();
    dirtyPatch.merchant_id = params.merchantId;
  }
  if (!base || params.title.trim() !== base.title.trim()) dirtyPatch.title = params.title.trim();
  if (!base || params.orderNumber.trim() !== base.orderNumber.trim()) {
    dirtyPatch.order_number = params.orderNumber.trim();
  }
  if (!base || params.orderDate !== base.orderDate) dirtyPatch.order_date = params.orderDate;
  if (!base || params.validAmount !== base.totalAmount) dirtyPatch.total_amount = params.validAmount;
  if (!base || params.card.trim() !== base.card.trim() || params.paymentCardId !== base.paymentCardId) {
    dirtyPatch.card = params.card.trim();
    dirtyPatch.payment_card_id = params.paymentCardId;
  }
  if (!base || params.statusOverride !== base.statusOverride) {
    dirtyPatch.status_override = params.statusOverride;
  }
  if (!base || params.validDays !== base.returnWindowDays || params.validAnchor !== base.returnWindowAnchor) {
    dirtyPatch.return_window_days = params.validDays;
    dirtyPatch.return_window_anchor = params.validAnchor;
  }
  if (!base || params.returnDeadline !== base.returnDeadline) {
    dirtyPatch.return_deadline = params.returnDeadline;
  }
  if (!base || params.notes.trim() !== base.notes.trim()) dirtyPatch.notes = params.notes.trim();

  return dirtyPatch;
}

export interface ReturnFormBaseline {
  returnMethod: ReturnMethod;
  rmaNumber: string;
  carrier: string;
  carrierId: string;
  trackingNumber: string;
  trackingUrl: string;
  status: ReturnStatus;
  requestedDate: string;
  packedDate: string;
  shipDate: string;
  deliverDate: string;
  completedDate: string;
  refundedDate: string;
  refundAmount: number | null;
  notes: string;
}

export function buildDirtyReturnPatch(params: {
  base: ReturnFormBaseline | null;
  returnMethod: ReturnMethod;
  rmaNumber: string;
  submitCarrier: string;
  submitCarrierId: string;
  trackingNumber: string;
  trackingUrl: string;
  validStatus: ReturnStatus;
  requestedDate: string;
  packedDate: string;
  shipDate: string;
  deliverDate: string;
  completedDate: string;
  refundedDate: string;
  validRefund: number | null;
  notes: string;
}): Partial<
  Pick<
    ReturnRecord,
    | 'return_method'
    | 'rma_number'
    | 'carrier'
    | 'carrier_id'
    | 'tracking_number'
    | 'tracking_url'
    | 'status'
    | 'requested_date'
    | 'packed_date'
    | 'ship_date'
    | 'deliver_date'
    | 'completed_date'
    | 'refunded_date'
    | 'refund_amount'
    | 'notes'
  >
> {
  const { base } = params;
  const hasBase = base !== null;
  const effectiveTrackingNumber = (params.returnMethod === 'mail' ? params.trackingNumber : '').trim();
  const effectiveTrackingUrl = (params.returnMethod === 'mail' ? params.trackingUrl : '').trim();
  const dirtyPatch: ReturnType<typeof buildDirtyReturnPatch> = {};

  if (!base || params.returnMethod !== base.returnMethod) {
    dirtyPatch.return_method = params.returnMethod;
    dirtyPatch.status = params.validStatus;
    if (params.returnMethod === 'in_store') {
      dirtyPatch.carrier = '';
      dirtyPatch.carrier_id = '';
      dirtyPatch.tracking_number = '';
      dirtyPatch.tracking_url = '';
    }
  }
  setIfDirty(dirtyPatch, 'rma_number', hasBase, params.rmaNumber.trim(), base?.rmaNumber.trim());
  if (!base || params.submitCarrier.trim() !== base.carrier.trim() || params.submitCarrierId !== base.carrierId) {
    dirtyPatch.carrier = params.submitCarrier.trim();
    dirtyPatch.carrier_id = params.submitCarrierId;
  }
  setIfDirty(dirtyPatch, 'tracking_number', hasBase, effectiveTrackingNumber, base?.trackingNumber.trim());
  setIfDirty(dirtyPatch, 'tracking_url', hasBase, effectiveTrackingUrl, base?.trackingUrl.trim());
  setIfDirty(dirtyPatch, 'status', hasBase, params.validStatus, base?.status);
  setIfDirty(dirtyPatch, 'requested_date', hasBase, params.requestedDate, base?.requestedDate);
  setIfDirty(dirtyPatch, 'packed_date', hasBase, params.packedDate, base?.packedDate);
  setIfDirty(dirtyPatch, 'ship_date', hasBase, params.shipDate, base?.shipDate);
  setIfDirty(dirtyPatch, 'deliver_date', hasBase, params.deliverDate, base?.deliverDate);
  setIfDirty(dirtyPatch, 'completed_date', hasBase, params.completedDate, base?.completedDate);
  setIfDirty(dirtyPatch, 'refunded_date', hasBase, params.refundedDate, base?.refundedDate);
  setIfDirty(dirtyPatch, 'refund_amount', hasBase, params.validRefund, base?.refundAmount);
  setIfDirty(dirtyPatch, 'notes', hasBase, params.notes.trim(), base?.notes.trim());

  return dirtyPatch;
}

export interface ShipmentFormBaseline {
  label: string;
  carrier: string;
  carrierId: string;
  trackingNumber: string;
  trackingUrl: string;
  status: ShipmentStatus;
  shipDate: string;
  deliverDate: string;
  notes: string;
  selectedQty: Record<string, number>;
  initialPoolItemIds: Set<string>;
}

export function buildDirtyShipmentPatch(params: {
  base: ShipmentFormBaseline | null;
  label: string;
  carrier: string;
  carrierId: string;
  trackingNumber: string;
  trackingUrl: string;
  status: ShipmentStatus;
  shipDate: string;
  deliverDate: string;
  notes: string;
}): Partial<
  Pick<
    ShipmentRecord,
    | 'label'
    | 'carrier'
    | 'carrier_id'
    | 'tracking_number'
    | 'tracking_url'
    | 'status'
    | 'ship_date'
    | 'deliver_date'
    | 'notes'
  >
> {
  const { base } = params;
  const dirtyPatch: ReturnType<typeof buildDirtyShipmentPatch> = {};

  if (!base || params.label.trim() !== base.label) dirtyPatch.label = params.label.trim();
  if (!base || params.carrier.trim() !== base.carrier || params.carrierId !== base.carrierId) {
    dirtyPatch.carrier = params.carrier.trim();
    dirtyPatch.carrier_id = params.carrierId;
  }
  if (!base || params.trackingNumber.trim() !== base.trackingNumber) {
    dirtyPatch.tracking_number = params.trackingNumber.trim();
  }
  if (!base || params.trackingUrl.trim() !== base.trackingUrl) {
    dirtyPatch.tracking_url = params.trackingUrl.trim();
  }
  if (!base || params.status !== base.status) dirtyPatch.status = params.status;
  if (!base || params.shipDate !== base.shipDate) dirtyPatch.ship_date = params.shipDate;
  if (!base || params.deliverDate !== base.deliverDate) dirtyPatch.deliver_date = params.deliverDate;
  if (!base || params.notes.trim() !== base.notes) dirtyPatch.notes = params.notes.trim();

  return dirtyPatch;
}
