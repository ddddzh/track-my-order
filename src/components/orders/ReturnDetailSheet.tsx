import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, CreditCard, Mail, Pencil, Store, Trash2 } from 'lucide-react';
import type { CanonicalAttachmentTag, ItemRecord } from '../../types/domain';
import type { ReturnTransitionDialogKind } from '../../lib/statusTransitions';
import { formatUsd } from '../../lib/id';
import {
  buildEntityMap,
  resolveOrderMerchant,
  resolveOrderPaymentCard,
  resolveReturnCarrier,
} from '../../lib/google/schema';
import { resolveItemImageUrl } from '../../lib/itemImage';
import { isReturnSettled } from '../../lib/statusEngine';
import { getReturnNextAction } from '../../lib/statusTransitions';
import { getDefaultTagForReturnForm } from '../../lib/attachmentTags';
import { RETURN_STAGE_THEMES, ZONE_RAILS } from '../../lib/stageStyles';
import { useI18n } from '../../i18n';
import { useAppStore } from '../../store/useAppStore';
import { buildCanonicalOrderTitle } from '../views/OrdersView';
import { SheetModal } from '../ui/SheetModal';
import { ItemThumbnail } from '../ui/ItemThumbnail';
import { OrderTitleText } from '../ui/OrderTitleText';
import { TrackingLinkWithCopy } from '../ui/TrackingLinkWithCopy';
import { HairlineStrip } from '../ui/HairlineStrip';
import { StatusActionPill } from '../ui/StatusActionPill';
import { ReturnFormSheet } from '../forms/ReturnFormSheet';
import { ReturnTransitionSheet } from '../forms/ReturnTransitionSheet';
import { RefundConfirmSheet } from '../forms/RefundConfirmSheet';
import { ItemFormSheet } from '../forms/ItemFormSheet';
import { AttachmentLightbox } from '../attachments/AttachmentLightbox';
import { AttachmentUploadSheet } from '../attachments/AttachmentUploadSheet';
import {
  AttachmentListSection,
  ReturnProofStrip,
} from '../attachments/AttachmentListSection';

const HAIRLINE_CARD_SHADOW =
  '0 0 0 0.5px rgba(60, 60, 67, 0.10), 0 1px 2px rgba(0, 0, 0, 0.03)';

export function ReturnDetailSheet() {
  const { dict, fmt } = useI18n();
  const {
    activeWorkspace,
    snapshot,
    activeReturnId,
    busyMessage,
    pendingAttachmentRecords,
    closeReturnDetail,
    openOrderDetail,
    updateReturnStatus,
    deleteReturn,
  } = useAppStore();

  const [transitionDialog, setTransitionDialog] = useState<
    Exclude<ReturnTransitionDialogKind, 'none' | 'refunded'> | null
  >(null);
  const [refundConfirmOpen, setRefundConfirmOpen] = useState(false);
  const [editReturnOpen, setEditReturnOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<ItemRecord | null>(null);
  const [previewAttachmentId, setPreviewAttachmentId] = useState<string | null>(null);
  const [uploadPresetTag, setUploadPresetTag] = useState<CanonicalAttachmentTag | null>(null);

  useEffect(() => {
    setTransitionDialog(null);
    setRefundConfirmOpen(false);
    setEditReturnOpen(false);
    setEditingItem(null);
    setPreviewAttachmentId(null);
    setUploadPresetTag(null);
  }, [activeReturnId]);

  const data = useMemo(() => {
    if (!snapshot || !activeReturnId) return null;
    const ret = snapshot.returns.find((r) => r.return_id === activeReturnId);
    if (!ret) return null;
    const order = snapshot.orders.find((o) => o.order_id === ret.order_id);
    if (!order) return null;
    const orderItems = snapshot.items.filter((i) => i.order_id === order.order_id);
    const returnItems = orderItems.filter((i) => i.return_id === ret.return_id);
    const orderShipments = snapshot.shipments.filter((s) => s.order_id === order.order_id);
    const orderReturns = snapshot.returns.filter((r) => r.order_id === order.order_id);
    const isReturnScoped = (a: { order_id: string; target_type: string; target_id: string }) =>
      a.order_id === order.order_id && a.target_type === 'return' && a.target_id === ret.return_id;
    const returnAttachments = [
      ...snapshot.attachments.filter(isReturnScoped),
      ...(pendingAttachmentRecords ?? []).filter(isReturnScoped),
    ];
    const entityMap = buildEntityMap(snapshot.entities ?? []);
    const merchantGroup = resolveOrderMerchant(order, entityMap, dict.app.unknownMerchant);
    const cardDisplayName = resolveOrderPaymentCard(order, entityMap, dict.app.unknownCard).displayName;
    const resolvedCarrier = resolveReturnCarrier(ret, entityMap);
    const carrierDisplayName = resolvedCarrier.groupKey !== 'unknown' ? resolvedCarrier.displayName : ret.carrier;
    const seq = orderReturns.findIndex((r) => r.return_id === ret.return_id) + 1;
    const orderTitle = buildCanonicalOrderTitle(order, orderItems, merchantGroup);
    return {
      ret,
      order,
      orderItems,
      returnItems,
      orderShipments,
      orderReturns,
      returnAttachments,
      cardDisplayName,
      carrierDisplayName,
      seq: seq > 0 ? seq : 1,
      orderTitle,
    };
  }, [snapshot, pendingAttachmentRecords, activeReturnId, dict.app.unknownMerchant, dict.app.unknownCard]);

  if (!activeWorkspace || !snapshot || !data) return null;

  const {
    ret,
    order,
    orderItems,
    returnItems,
    orderShipments,
    orderReturns,
    returnAttachments,
    cardDisplayName,
    carrierDisplayName,
    seq,
    orderTitle,
  } = data;
  const previewAttachment = previewAttachmentId
    ? returnAttachments.find((a) => a.attachment_id === previewAttachmentId) ??
      snapshot.attachments.find((a) => a.attachment_id === previewAttachmentId) ??
      (pendingAttachmentRecords ?? []).find((a) => a.attachment_id === previewAttachmentId) ??
      null
    : null;
  const quickUploadTags: CanonicalAttachmentTag[] =
    ret.return_method === 'in_store'
      ? ['return_qr', 'return_store_receipt', 'bank_refund']
      : ['return_qr', 'return_carrier_receipt', 'return_delivery_proof', 'return_completed', 'bank_refund'];
  const canEdit = activeWorkspace.canEdit;
  const d = dict.detail;
  const theme = RETURN_STAGE_THEMES[ret.status];
  const settled = isReturnSettled(ret);
  const nextAction = getReturnNextAction(ret);
  const totalUnits = returnItems.reduce((sum, i) => sum + i.quantity, 0);

  const handleNextAction = () => {
    if (!nextAction) return;
    if (nextAction.dialog === 'none') {
      void updateReturnStatus(ret.return_id, nextAction.nextStatus, {
        recordDate: nextAction.recordDate,
      });
    } else if (nextAction.dialog === 'refunded') {
      setRefundConfirmOpen(true);
    } else {
      setTransitionDialog(nextAction.dialog);
    }
  };

  const milestoneDates = [
    { label: dict.forms.ret.dateRequested, value: ret.requested_date },
    { label: dict.forms.ret.datePacked, value: ret.packed_date },
    { label: dict.forms.ret.dateShipped, value: ret.ship_date },
    { label: dict.forms.ret.dateDelivered, value: ret.deliver_date },
    { label: dict.forms.ret.dateCompleted, value: ret.completed_date },
    { label: dict.forms.ret.dateRefunded, value: ret.refunded_date },
  ].filter((m) => Boolean(m.value));

  return (
    <>
      <SheetModal
        open={Boolean(activeReturnId)}
        onClose={closeReturnDetail}
        variant="drawer"
        title={`R${seq} · ${
          ret.return_method === 'in_store'
            ? dict.status.returnMethod.in_store
            : dict.status.returnMethod.mail
        }`}
        subtitle={
          ret.refund_amount !== null ? formatUsd(ret.refund_amount) : dict.inbox.returnTbdAmount
        }
        headerAction={
          canEdit ? (
            <button
              type="button"
              onClick={() => setEditReturnOpen(true)}
              className="rounded-full bg-[#007AFF]/10 px-3 py-1.5 text-[13px] font-semibold text-[#007AFF] hover:bg-[#007AFF]/15"
              title={d.editReturnTooltip}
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
              openOrderDetail(order.order_id, { type: 'return', id: ret.return_id })
            }
            className="flex w-full items-center justify-between gap-3 rounded-2xl bg-white px-3.5 py-2.5 text-left shadow-sm ring-1 ring-black/[0.06] transition hover:bg-[#FAFAFC] active:scale-[0.99]"
          >
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-[#8E8E93]">{d.belongingOrder}</div>
              <div className="truncate text-[13px]">
                <OrderTitleText title={orderTitle} />
              </div>
            </div>
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#6D28D9]/10 px-2.5 py-1 text-[12px] font-semibold text-[#5B21B6]">
              {d.viewFullOrder}
              <ArrowRight className="h-3.5 w-3.5" />
            </span>
          </button>

          {/* Focused Return Card — Palette 1 + 0.5px Hairline + Pattern #5 */}
          <section
            style={{ backgroundColor: theme.cardBg, boxShadow: HAIRLINE_CARD_SHADOW }}
            className="overflow-hidden rounded-[16px]"
          >
            <div className="space-y-2.5 px-4 py-3.5">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <HairlineStrip
                  items={[
                    <span className="font-mono text-[12px] font-bold text-[#1C1C1E]">R{seq}</span>,
                    <span className="inline-flex items-center gap-1 text-[12px] font-semibold text-[#1C1C1E]">
                      {ret.return_method === 'in_store' ? (
                        <Store className="h-3.5 w-3.5 text-[#5B21B6]" />
                      ) : (
                        <Mail className="h-3.5 w-3.5 text-[#5B21B6]" />
                      )}
                      {ret.return_method === 'in_store'
                        ? dict.status.returnMethod.in_store
                        : dict.status.returnMethod.mail}
                    </span>,
                    <span className="text-[12px] font-bold tabular-nums text-[#1C1C1E]">
                      {ret.refund_amount !== null
                        ? formatUsd(ret.refund_amount)
                        : dict.inbox.returnTbdAmount}
                    </span>,
                  ]}
                />

                <StatusActionPill
                  statusLabel={dict.status.returnStatus[ret.status]}
                  actionLabel={
                    canEdit && nextAction ? dict.transitions.ret[nextAction.labelKey] : null
                  }
                  actionBg={theme.pillBg}
                  actionColor={theme.pillText}
                  settled={settled}
                  disabled={Boolean(busyMessage)}
                  onAction={canEdit && nextAction ? handleNextAction : undefined}
                />
              </div>

              <div className="flex items-center gap-1.5 text-[12px] text-[#6E6E73]">
                <CreditCard className="h-3.5 w-3.5 shrink-0 text-[#8E8E93]" />
                <span>{cardDisplayName}</span>
                {totalUnits > 0 && (
                  <span>· {fmt(dict.inbox.itemsCount, { count: totalUnits })}</span>
                )}
              </div>

              {ret.return_method === 'mail' && (ret.tracking_number || ret.tracking_url) && (
                <TrackingLinkWithCopy
                  carrier={carrierDisplayName}
                  trackingNumber={ret.tracking_number}
                  trackingUrl={ret.tracking_url}
                  linkColor={ZONE_RAILS.returns.accent}
                />
              )}

              {ret.rma_number && (
                <p className="text-[12px] text-[#6E6E73]">
                  {ret.return_method === 'in_store' ? d.storeReceiptLabel : d.rmaLabel}
                  <span className="font-mono text-[#1C1C1E]">{ret.rma_number}</span>
                </p>
              )}

              {milestoneDates.length > 0 && (
                <div className="flex flex-wrap gap-2 pt-0.5 text-[11px] tabular-nums text-[#6E6E73]">
                  {milestoneDates.map((m) => (
                    <span key={m.label} className="rounded-lg bg-white/65 px-2 py-0.5">
                      {m.label}: <strong className="text-[#1C1C1E]">{m.value}</strong>
                    </span>
                  ))}
                </div>
              )}

              {ret.notes && (
                <p className="rounded-xl bg-white/65 px-3 py-2 text-[12px] text-[#48484A]">
                  {ret.notes}
                </p>
              )}

              {/* VIP Quick Proof Strip: 1-tap Show Return QR / Drop-off Receipt / Store Receipt */}
              <ReturnProofStrip
                ret={ret}
                attachments={returnAttachments}
                canEdit={canEdit}
                onPreview={(att) => setPreviewAttachmentId(att.attachment_id)}
                onQuickUpload={(presetTag) => setUploadPresetTag(presetTag)}
              />
            </div>

            {/* Items bound ONLY to this return */}
            <div className="divide-y divide-black/[0.05] border-t border-black/[0.05] bg-white/75">
              {returnItems.length === 0 ? (
                <div className="px-4 py-6 text-center text-[13px] text-[#8E8E93]">
                  {d.noItemsInReturn}
                </div>
              ) : (
                returnItems.map((item) => {
                  const thumbUrl = resolveItemImageUrl(item, snapshot.items);
                  return (
                    <div key={item.item_id} className="flex items-start gap-2.5 px-3.5 py-2.5">
                      <ItemThumbnail imageUrl={thumbUrl} alt={item.name} size="md" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-2">
                          <div className="text-[13.5px] font-semibold leading-snug text-[#1C1C1E]">
                            {item.name}
                          </div>
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => setEditingItem(item)}
                              className="shrink-0 rounded-md p-1 text-[#8E8E93] hover:bg-black/[0.05] hover:text-[#1C1C1E]"
                              title={d.editItemTooltip}
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                        <div className="mt-1.5 text-[11px]">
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
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </section>

          {/* Return-scoped Attachments (QR code, label, carrier/store receipt, completed, bank refund) */}
          <AttachmentListSection
            title={fmt(dict.attachments.returnAttachmentsTitle, {
              count: returnAttachments.length,
            })}
            emptyText={dict.attachments.returnAttachmentsEmpty}
            attachments={returnAttachments}
            workspaceMode={activeWorkspace.mode}
            canEdit={canEdit}
            shipments={orderShipments}
            returns={orderReturns}
            orderFolderId={order.attachments_folder_id}
            quickUploadTags={quickUploadTags}
            onPreview={(att) => setPreviewAttachmentId(att.attachment_id)}
            onOpenUpload={(preset) =>
              setUploadPresetTag(preset ?? getDefaultTagForReturnForm(ret.return_method, ret.status))
            }
          />

          {canEdit && (
            <div className="pt-2">
              <button
                type="button"
                disabled={Boolean(busyMessage)}
                onClick={() => deleteReturn(ret.return_id)}
                className="flex w-full items-center justify-center gap-1.5 rounded-2xl bg-white py-3 text-[14px] font-semibold text-[#FF3B30] shadow-sm ring-1 ring-black/[0.06] hover:bg-[#FF3B30]/[0.04]"
              >
                <Trash2 className="h-4 w-4" />
                {d.deleteReturnTooltip}
              </button>
            </div>
          )}
        </div>
      </SheetModal>

      <ReturnTransitionSheet
        open={Boolean(transitionDialog)}
        onClose={() => setTransitionDialog(null)}
        ret={ret}
        dialogKind={transitionDialog}
        orderTitle={orderTitle}
      />
      <RefundConfirmSheet
        open={refundConfirmOpen}
        onClose={() => setRefundConfirmOpen(false)}
        order={order}
        ret={ret}
        orderTitle={orderTitle}
      />
      <ReturnFormSheet
        open={editReturnOpen}
        onClose={() => setEditReturnOpen(false)}
        order={order}
        orderItems={orderItems}
        editingReturn={ret}
      />
      <ItemFormSheet
        open={Boolean(editingItem)}
        onClose={() => setEditingItem(null)}
        orderId={order.order_id}
        editingItem={editingItem}
      />
      <AttachmentUploadSheet
        open={Boolean(uploadPresetTag)}
        onClose={() => setUploadPresetTag(null)}
        order={order}
        shipments={orderShipments}
        returns={orderReturns}
        initialTag={uploadPresetTag ?? 'return_qr'}
        initialTargetType="return"
        initialTargetId={ret.return_id}
      />
      <AttachmentLightbox
        attachment={previewAttachment}
        onClose={() => setPreviewAttachmentId(null)}
        canEdit={canEdit}
        workspaceMode={activeWorkspace.mode}
        targetLabel={fmt(dict.attachments.scopeReturn, { seq })}
      />
    </>
  );
}
