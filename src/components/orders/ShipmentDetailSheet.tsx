import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Check, Pencil, Trash2 } from 'lucide-react';
import type {
  CanonicalAttachmentTag,
  ItemRecord,
  ShipmentStatus,
} from '../../types/domain';
import { formatUsd } from '../../lib/id';
import { resolveItemImageUrl } from '../../lib/itemImage';
import { getOrderDisplayTitle } from '../../lib/orderTitle';
import { getShipmentNextAction } from '../../lib/statusTransitions';
import {
  DECIDE_THEME,
  formatShipmentDisplayTitle,
  SHIPMENT_STAGE_THEMES,
  ZONE_RAILS,
} from '../../lib/stageStyles';
import { useI18n } from '../../i18n';
import { useAppStore } from '../../store/useAppStore';
import { SheetModal } from '../ui/SheetModal';
import { ItemThumbnail } from '../ui/ItemThumbnail';
import { OrderTitleText } from '../ui/OrderTitleText';
import { TrackingLinkWithCopy } from '../ui/TrackingLinkWithCopy';
import { HairlineStrip } from '../ui/HairlineStrip';
import { StatusActionPill } from '../ui/StatusActionPill';
import { ItemDecisionBadge } from './StatusBadge';
import { ShipmentFormSheet } from '../forms/ShipmentFormSheet';
import { ShipmentTransitionSheet } from '../forms/ShipmentTransitionSheet';
import { ItemFormSheet } from '../forms/ItemFormSheet';
import { ReturnFormSheet } from '../forms/ReturnFormSheet';
import { AttachmentLightbox } from '../attachments/AttachmentLightbox';
import { AttachmentUploadSheet } from '../attachments/AttachmentUploadSheet';
import { AttachmentListSection } from '../attachments/AttachmentListSection';

const HAIRLINE_CARD_SHADOW =
  '0 0 0 0.5px rgba(60, 60, 67, 0.10), 0 1px 2px rgba(0, 0, 0, 0.03)';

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
    const seq = orderShipments.findIndex((s) => s.shipment_id === shipment.shipment_id) + 1;
    const orderTitle = getOrderDisplayTitle(order, orderItems);
    return {
      shipment,
      order,
      orderItems,
      parcelItems,
      orderShipments,
      orderReturns,
      parcelAttachments,
      orderShipmentsCount: orderShipments.length,
      seq: seq > 0 ? seq : 1,
      orderTitle,
    };
  }, [snapshot, pendingAttachmentRecords, activeShipmentId]);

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
  const theme = SHIPMENT_STAGE_THEMES[shipment.status];
  const nextAction = getShipmentNextAction(shipment.status);
  const totalUnits = parcelItems.reduce((sum, i) => sum + i.quantity, 0);
  const undecidedItems = parcelItems.filter((i) => i.decision === 'undecided');
  const canDecideItems = shipment.status === 'delivered' && canEdit;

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
        title={formatShipmentDisplayTitle(shipment, seq)}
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
          {/* Minimal Order Breadcrumb -> jump to full order */}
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

          {/* Focused Parcel Card — Palette 1 + 0.5px Hairline + Pattern #5 */}
          <section
            style={{ backgroundColor: theme.cardBg, boxShadow: HAIRLINE_CARD_SHADOW }}
            className="overflow-hidden rounded-[16px]"
          >
            <div className="space-y-2.5 px-4 py-3.5">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <HairlineStrip
                  items={[
                    <span className="font-mono text-[11.5px] font-bold text-[#1C1C1E]">#{seq}</span>,
                    totalUnits > 0 && (
                      <span className="text-[11.5px] tabular-nums text-[#52525B]">
                        {fmt(dict.inbox.itemsCount, { count: totalUnits })}
                      </span>
                    ),
                    shipment.ship_date && (
                      <span className="text-[11.5px] tabular-nums text-[#52525B]">
                        {fmt(d.shipDateShort, { date: shipment.ship_date })}
                      </span>
                    ),
                    shipment.deliver_date && (
                      <span className="text-[11.5px] tabular-nums text-[#1C1C1E]">
                        {fmt(d.deliverDateShort, { date: shipment.deliver_date })}
                      </span>
                    ),
                  ]}
                />

                <StatusActionPill
                  statusLabel={dict.status.shipment[shipment.status]}
                  actionLabel={
                    canEdit && nextAction ? dict.transitions.shipment[nextAction.labelKey] : null
                  }
                  actionBg={theme.pillBg}
                  actionColor={theme.pillText}
                  settled={shipment.status === 'delivered'}
                  disabled={Boolean(busyMessage)}
                  onAction={
                    canEdit && nextAction
                      ? () =>
                          setTransitionTarget(
                            nextAction.nextStatus as Extract<
                              ShipmentStatus,
                              'shipped' | 'delivered'
                            >,
                          )
                      : undefined
                  }
                />
              </div>

              <TrackingLinkWithCopy
                carrier={shipment.carrier}
                trackingNumber={shipment.tracking_number}
                trackingUrl={shipment.tracking_url}
                linkColor={ZONE_RAILS.fulfillment.accent}
              />

              {shipment.notes && (
                <p className="rounded-xl bg-white/65 px-3 py-2 text-[12px] text-[#48484A]">
                  {shipment.notes}
                </p>
              )}
            </div>

            {/* Items inside ONLY this parcel */}
            <div className="divide-y divide-black/[0.05] border-t border-black/[0.05] bg-white/75">
              {canDecideItems && (selectedItemIds.length > 0 || undecidedItems.length > 1) && (
                <div className="flex flex-wrap items-center justify-between gap-2 bg-[#FEF3C7]/60 px-3.5 py-2">
                  <span className="text-[11.5px] font-semibold text-[#92400E]">
                    {selectedItemIds.length > 0
                      ? fmt(d.selectedBarCount, { count: selectedItemIds.length })
                      : d.decideHintSelect}
                  </span>
                  {selectedItemIds.length > 0 ? (
                    <div className="flex items-center gap-2">
                      <StatusActionPill
                        statusLabel={fmt(d.selectedBarCount, { count: selectedItemIds.length })}
                        actionLabel={d.startReturn}
                        actionBg={DECIDE_THEME.pillBg}
                        actionColor={DECIDE_THEME.pillText}
                        disabled={Boolean(busyMessage)}
                        onAction={() => {
                          setReturnSheetPreselected([...selectedItemIds]);
                          setSelectedItemIds([]);
                        }}
                      />
                      <button
                        type="button"
                        disabled={Boolean(busyMessage)}
                        onClick={async () => {
                          await setItemsDecision(selectedItemIds, 'keep');
                          setSelectedItemIds([]);
                        }}
                        className="text-[12px] font-semibold text-[#B45309] hover:underline"
                      >
                        {d.keepSelected}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={Boolean(busyMessage)}
                      onClick={() =>
                        setItemsDecision(
                          undecidedItems.map((i) => i.item_id),
                          'keep',
                        )
                      }
                      className="text-[12px] font-semibold text-[#B45309] hover:underline"
                    >
                      {d.parcelKeepAll}
                    </button>
                  )}
                </div>
              )}

              {parcelItems.length === 0 ? (
                <div className="px-4 py-6 text-center text-[13px] text-[#8E8E93]">
                  {d.noItemsInParcel}
                </div>
              ) : (
                parcelItems.map((item) => {
                  const thumbUrl = resolveItemImageUrl(item, snapshot.items);
                  const isUndecided = item.decision === 'undecided';
                  const checked = selectedItemIds.includes(item.item_id);

                  return (
                    <div key={item.item_id} className="flex items-start gap-2.5 px-3.5 py-2.5">
                      {canDecideItems && isUndecided && (
                        <button
                          type="button"
                          onClick={() => toggleSelectItem(item.item_id)}
                          aria-label={item.name}
                          className={`mt-0.5 flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border transition ${
                            checked
                              ? 'border-[#B45309] bg-[#B45309] text-white'
                              : 'border-[#C7C7CC] bg-white hover:border-[#B45309]/60'
                          }`}
                        >
                          {checked && <Check className="h-3 w-3 stroke-[3]" />}
                        </button>
                      )}

                      <ItemThumbnail imageUrl={thumbUrl} alt={item.name} size="md" />

                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-2">
                          <div className="text-[13.5px] font-semibold leading-snug text-[#1C1C1E]">
                            {item.name}
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            {canDecideItems && isUndecided && (
                              <button
                                type="button"
                                disabled={Boolean(busyMessage)}
                                onClick={() => setItemsDecision([item.item_id], 'keep')}
                                className="shrink-0 rounded-full bg-[#FDE68A]/75 px-2.5 py-0.5 text-[11px] font-semibold text-[#92400E] transition hover:bg-[#FDE68A]"
                              >
                                {dict.status.decision.keep}
                              </button>
                            )}
                            {canEdit && (
                              <button
                                type="button"
                                onClick={() => setEditingItem(item)}
                                className="rounded-md p-1 text-[#8E8E93] hover:bg-black/[0.05] hover:text-[#1C1C1E]"
                                title={d.editItemTooltip}
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                          <HairlineStrip
                            items={[
                              item.variant.trim() && (
                                <span className="text-[#52525B]">{item.variant.trim()}</span>
                              ),
                              item.sku.trim() && (
                                <span className="font-mono text-[#6E6E73]">{item.sku.trim()}</span>
                              ),
                              item.size.trim() && (
                                <span className="font-semibold text-[#1C1C1E]">
                                  {item.size.trim()}
                                </span>
                              ),
                              item.quantity > 1 && (
                                <span className="font-semibold text-[#1D4ED8]">×{item.quantity}</span>
                              ),
                              item.unit_price !== null && (
                                <span className="tabular-nums text-[#6E6E73]">
                                  {formatUsd(item.unit_price)}
                                </span>
                              ),
                            ]}
                          />
                          {!isUndecided && <ItemDecisionBadge decision={item.decision} />}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </section>

          {/* Parcel-scoped Attachments (shipping screenshot, delivery proof, unboxing photos) */}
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
