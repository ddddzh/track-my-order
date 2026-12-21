import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Trash2 } from 'lucide-react';
import type {
  CanonicalAttachmentTag,
  ItemRecord,
  ShipmentStatus,
} from '../../types/domain';
import {
  buildEntityMap,
  resolveOrderMerchant,
  resolveShipmentCarrier,
} from '../../lib/google/schema';
import { formatShipmentDisplayTitle } from '../../lib/stageStyles';
import { useI18n } from '../../i18n';
import { useAppStore } from '../../store/useAppStore';
import { buildCanonicalOrderTitle } from '../views/OrdersView';
import { SheetModal } from '../ui/SheetModal';
import { OrderTitleText } from '../ui/OrderTitleText';
import { ShipmentFormSheet } from '../forms/ShipmentFormSheet';
import { ShipmentTransitionSheet } from '../forms/ShipmentTransitionSheet';
import { ItemFormSheet } from '../forms/ItemFormSheet';
import { ReturnFormSheet } from '../forms/ReturnFormSheet';
import { AttachmentLightbox } from '../attachments/AttachmentLightbox';
import { AttachmentUploadSheet } from '../attachments/AttachmentUploadSheet';
import { AttachmentListSection } from '../attachments/AttachmentListSection';
import { ShipmentDetailParcelCard } from './detail/ShipmentDetailParcelCard';

export function ShipmentDetailSheet() {
  const { dict, fmt } = useI18n();
  const {
    activeWorkspace,
    snapshot,
    activeShipmentId,
    busyMessage,
    closeShipmentDetail,
    pendingAttachmentRecords,
    openOrderDetail,
    setItemsDecision,
    deleteShipment,
  } = useAppStore();

  const [selectedItemIds, setSelectedItemIds] = useState<string[]>([]);
  const [transitionTarget, setTransitionTarget] = useState<
    Extract<ShipmentStatus, 'shipped' | 'delivered'> | null
  >(null);
  const [editShipmentOpen, setEditShipmentOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<ItemRecord | null>(null);
  const [returnSheetPreselected, setReturnSheetPreselected] = useState<string[] | null>(null);
  const [previewAttachmentId, setPreviewAttachmentId] = useState<string | null>(null);
  const [uploadPresetTag, setUploadPresetTag] = useState<CanonicalAttachmentTag | null>(null);

  useEffect(() => {
    setSelectedItemIds([]);
    setTransitionTarget(null);
    setEditShipmentOpen(false);
    setEditingItem(null);
    setReturnSheetPreselected(null);
    setPreviewAttachmentId(null);
    setUploadPresetTag(null);
  }, [activeShipmentId]);

  const data = useMemo(() => {
    if (!snapshot || !activeShipmentId) return null;
    const shipment = snapshot.shipments.find((s) => s.shipment_id === activeShipmentId);
    if (!shipment) return null;
    const order = snapshot.orders.find((o) => o.order_id === shipment.order_id);
    if (!order) return null;
    const orderItems = snapshot.items.filter((i) => i.order_id === order.order_id);
    const parcelItems = orderItems.filter((i) => i.shipment_id === shipment.shipment_id);
    const orderShipments = snapshot.shipments.filter((s) => s.order_id === order.order_id);
    const orderReturns = snapshot.returns.filter((r) => r.order_id === order.order_id);
    const parcelAttachments = [
      ...snapshot.attachments.filter(
        (a) =>
          a.order_id === order.order_id &&
          a.target_type === 'shipment' &&
          a.target_id === shipment.shipment_id,
      ),
      ...(pendingAttachmentRecords ?? []).filter(
        (a) =>
          a.order_id === order.order_id &&
          a.target_type === 'shipment' &&
          a.target_id === shipment.shipment_id,
      ),
    ];
    const entityMap = buildEntityMap(snapshot.entities ?? []);
    const merchantGroup = resolveOrderMerchant(order, entityMap, dict.app.unknownMerchant);
    const resolvedCarrier = resolveShipmentCarrier(shipment, entityMap);
    const carrierName =
      resolvedCarrier.groupKey !== 'unknown' ? resolvedCarrier.displayName : shipment.carrier;
    const seq = orderShipments.findIndex((s) => s.shipment_id === shipment.shipment_id) + 1;
    const orderTitle = buildCanonicalOrderTitle(order, orderItems, merchantGroup);
    return {
      shipment,
      order,
      orderItems,
      parcelItems,
      orderShipments,
      orderReturns,
      parcelAttachments,
      orderShipmentsCount: orderShipments.length,
      carrierName,
      seq: seq > 0 ? seq : 1,
      orderTitle,
    };
  }, [snapshot, pendingAttachmentRecords, activeShipmentId, dict.app.unknownMerchant]);

  if (!activeWorkspace || !snapshot || !data) return null;

  const {
    shipment,
    order,
    orderItems,
    parcelItems,
    orderShipments,
    orderReturns,
    parcelAttachments,
    orderShipmentsCount,
    carrierName,
    seq,
    orderTitle,
  } = data;
  const previewAttachment = previewAttachmentId
    ? parcelAttachments.find((a) => a.attachment_id === previewAttachmentId) ??
      snapshot.attachments.find((a) => a.attachment_id === previewAttachmentId) ??
      (pendingAttachmentRecords ?? []).find((a) => a.attachment_id === previewAttachmentId) ??
      null
    : null;
  const quickUploadTags: CanonicalAttachmentTag[] =
    shipment.status === 'delivered'
      ? ['delivery_proof', 'received_photo', 'shipment_proof']
      : ['shipment_proof', 'delivery_proof', 'received_photo'];
  const canEdit = activeWorkspace.canEdit;
  const d = dict.detail;

  const toggleSelectItem = (id: string) => {
    setSelectedItemIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  return (
    <>
      <SheetModal
        open={Boolean(activeShipmentId)}
        onClose={closeShipmentDetail}
        variant="drawer"
        title={formatShipmentDisplayTitle({ ...shipment, carrier: carrierName }, seq)}
        subtitle={d.parcelDetailTitle}
        headerAction={
          canEdit ? (
            <button
              type="button"
              onClick={() => setEditShipmentOpen(true)}
              className="rounded-full bg-[#007AFF]/10 px-3 py-1.5 text-[13px] font-semibold text-[#007AFF] hover:bg-[#007AFF]/15"
              title={d.editParcelTooltip}
            >
              {dict.app.edit}
            </button>
          ) : undefined
        }
      >
        <div className="space-y-4 pb-6">
          <button
            type="button"
            onClick={() =>
              openOrderDetail(order.order_id, { type: 'shipment', id: shipment.shipment_id })
            }
            className="flex w-full items-center justify-between gap-3 rounded-2xl bg-white px-3.5 py-2.5 text-left shadow-sm ring-1 ring-black/[0.06] transition hover:bg-[#FAFAFC] active:scale-[0.99]"
          >
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-[#8E8E93]">{d.belongingOrder}</div>
              <div className="truncate text-[13px]">
                <OrderTitleText title={orderTitle} />
              </div>
            </div>
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#007AFF]/10 px-2.5 py-1 text-[12px] font-semibold text-[#007AFF]">
              {d.viewFullOrder}
              <ArrowRight className="h-3.5 w-3.5" />
            </span>
          </button>

          <ShipmentDetailParcelCard
            shipment={shipment}
            carrierName={carrierName}
            seq={seq}
            parcelItems={parcelItems}
            allItems={snapshot.items}
            canEdit={canEdit}
            busyMessage={busyMessage}
            selectedItemIds={selectedItemIds}
            onToggleSelectItem={toggleSelectItem}
            onClearSelectedItems={() => setSelectedItemIds([])}
            onOpenTransition={setTransitionTarget}
            onStartReturnForSelected={setReturnSheetPreselected}
            onSetItemsDecision={setItemsDecision}
            onEditItem={setEditingItem}
          />

          <AttachmentListSection
            title={fmt(dict.attachments.parcelAttachmentsTitle, {
              count: parcelAttachments.length,
            })}
            emptyText={dict.attachments.parcelAttachmentsEmpty}
            attachments={parcelAttachments}
            workspaceMode={activeWorkspace.mode}
            canEdit={canEdit}
            shipments={orderShipments}
            returns={orderReturns}
            orderFolderId={order.attachments_folder_id}
            quickUploadTags={quickUploadTags}
            onPreview={(att) => setPreviewAttachmentId(att.attachment_id)}
            onOpenUpload={(preset) =>
              setUploadPresetTag(
                preset ?? (shipment.status === 'delivered' ? 'delivery_proof' : 'shipment_proof'),
              )
            }
          />

          {canEdit && (
            <div className="pt-2">
              <button
                type="button"
                disabled={Boolean(busyMessage)}
                onClick={() => deleteShipment(shipment.shipment_id)}
                className="flex w-full items-center justify-center gap-1.5 rounded-2xl bg-white py-3 text-[14px] font-semibold text-[#FF3B30] shadow-sm ring-1 ring-black/[0.06] hover:bg-[#FF3B30]/[0.04]"
              >
                <Trash2 className="h-4 w-4" />
                {d.deleteParcelTooltip}
              </button>
            </div>
          )}
        </div>
      </SheetModal>

      <ShipmentTransitionSheet
        open={Boolean(transitionTarget)}
        onClose={() => setTransitionTarget(null)}
        shipment={shipment}
        targetStatus={transitionTarget}
        orderTitle={orderTitle}
      />
      <ShipmentFormSheet
        open={editShipmentOpen}
        onClose={() => setEditShipmentOpen(false)}
        orderId={order.order_id}
        orderItems={orderItems}
        existingShipmentsCount={orderShipmentsCount}
        editingShipment={shipment}
      />
      <ItemFormSheet
        open={Boolean(editingItem)}
        onClose={() => setEditingItem(null)}
        orderId={order.order_id}
        editingItem={editingItem}
      />
      <ReturnFormSheet
        open={Boolean(returnSheetPreselected)}
        onClose={() => setReturnSheetPreselected(null)}
        order={order}
        orderItems={orderItems}
        preselectedItemIds={returnSheetPreselected ?? undefined}
      />
      <AttachmentUploadSheet
        open={Boolean(uploadPresetTag)}
        onClose={() => setUploadPresetTag(null)}
        order={order}
        shipments={orderShipments}
        returns={orderReturns}
        initialTag={uploadPresetTag ?? 'shipment_proof'}
        initialTargetType="shipment"
        initialTargetId={shipment.shipment_id}
      />
      <AttachmentLightbox
        attachment={previewAttachment}
        onClose={() => setPreviewAttachmentId(null)}
        canEdit={canEdit}
        workspaceMode={activeWorkspace.mode}
        targetLabel={fmt(dict.attachments.scopeParcel, { seq })}
      />
    </>
  );
}
