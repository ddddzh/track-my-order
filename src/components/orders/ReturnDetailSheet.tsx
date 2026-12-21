import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Trash2 } from 'lucide-react';
import type {
  AttachmentRecord,
  CanonicalAttachmentTag,
  DatabaseSnapshot,
  ItemRecord,
  OrderRecord,
  ReturnRecord,
  ShipmentRecord,
  WorkspaceDescriptor,
} from '../../types/domain';
import type { ReturnTransitionDialogKind } from '../../lib/statusTransitions';
import { formatUsd } from '../../lib/id';
import {
  buildEntityMap,
  resolveOrderMerchant,
  resolveOrderPaymentCard,
  resolveReturnCarrier,
} from '../../lib/google/schema';
import { getReturnNextAction } from '../../lib/statusTransitions';
import { getDefaultTagForReturnForm } from '../../lib/attachmentTags';
import { useI18n } from '../../i18n';
import { useAppStore } from '../../store/useAppStore';
import { buildCanonicalOrderTitle } from '../views/OrdersView';
import { SheetModal } from '../ui/SheetModal';
import { OrderTitleText } from '../ui/OrderTitleText';
import { ReturnFormSheet } from '../forms/ReturnFormSheet';
import { ReturnTransitionSheet } from '../forms/ReturnTransitionSheet';
import { RefundConfirmSheet } from '../forms/RefundConfirmSheet';
import { ItemFormSheet } from '../forms/ItemFormSheet';
import { AttachmentLightbox } from '../attachments/AttachmentLightbox';
import { AttachmentUploadSheet } from '../attachments/AttachmentUploadSheet';
import { AttachmentListSection } from '../attachments/AttachmentListSection';
import { ReturnDetailFocusCard } from './detail/ReturnDetailFocusCard';

const IN_STORE_QUICK_TAGS: CanonicalAttachmentTag[] = [
  'return_qr',
  'return_store_receipt',
  'bank_refund',
];
const MAIL_QUICK_TAGS: CanonicalAttachmentTag[] = [
  'return_qr',
  'return_carrier_receipt',
  'return_delivery_proof',
  'return_completed',
  'bank_refund',
];

function resolveReturnDetailData(
  snapshot: DatabaseSnapshot | null,
  pendingAttachmentRecords: readonly AttachmentRecord[] | undefined,
  activeReturnId: string | null,
  unknownMerchant: string,
  unknownCard: string,
) {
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
  const merchantGroup = resolveOrderMerchant(order, entityMap, unknownMerchant);
  const cardDisplayName = resolveOrderPaymentCard(order, entityMap, unknownCard).displayName;
  const resolvedCarrier = resolveReturnCarrier(ret, entityMap);
  const carrierDisplayName =
    resolvedCarrier.groupKey !== 'unknown' ? resolvedCarrier.displayName : ret.carrier;
  const seq = orderReturns.findIndex((r) => r.return_id === ret.return_id) + 1;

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
    orderTitle: buildCanonicalOrderTitle(order, orderItems, merchantGroup),
  };
}

function findAttachmentById(
  attachmentId: string | null,
  scoped: readonly AttachmentRecord[],
  allSnapshot: readonly AttachmentRecord[],
  pending: readonly AttachmentRecord[] | undefined,
): AttachmentRecord | null {
  if (!attachmentId) return null;
  return (
    scoped.find((a) => a.attachment_id === attachmentId) ??
    allSnapshot.find((a) => a.attachment_id === attachmentId) ??
    (pending ?? []).find((a) => a.attachment_id === attachmentId) ??
    null
  );
}

function useReturnDetailModals(activeReturnId: string | null) {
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

  return {
    transitionDialog,
    setTransitionDialog,
    refundConfirmOpen,
    setRefundConfirmOpen,
    editReturnOpen,
    setEditReturnOpen,
    editingItem,
    setEditingItem,
    previewAttachmentId,
    setPreviewAttachmentId,
    uploadPresetTag,
    setUploadPresetTag,
  };
}

interface ReturnDetailNestedSheetsProps {
  ret: ReturnRecord;
  order: OrderRecord;
  orderTitle: string;
  seq: number;
  orderItems: ItemRecord[];
  orderShipments: ShipmentRecord[];
  orderReturns: ReturnRecord[];
  canEdit: boolean;
  workspaceMode: WorkspaceDescriptor['mode'];
  modals: ReturnType<typeof useReturnDetailModals>;
  previewAttachment: AttachmentRecord | null;
}

function ReturnDetailNestedSheets({
  ret,
  order,
  orderTitle,
  seq,
  orderItems,
  orderShipments,
  orderReturns,
  canEdit,
  workspaceMode,
  modals,
  previewAttachment,
}: ReturnDetailNestedSheetsProps) {
  const { dict, fmt } = useI18n();

  return (
    <>
      <ReturnTransitionSheet
        open={Boolean(modals.transitionDialog)}
        onClose={() => modals.setTransitionDialog(null)}
        ret={ret}
        dialogKind={modals.transitionDialog}
        orderTitle={orderTitle}
      />
      <RefundConfirmSheet
        open={modals.refundConfirmOpen}
        onClose={() => modals.setRefundConfirmOpen(false)}
        order={order}
        ret={ret}
        orderTitle={orderTitle}
      />
      <ReturnFormSheet
        open={modals.editReturnOpen}
        onClose={() => modals.setEditReturnOpen(false)}
        order={order}
        orderItems={orderItems}
        editingReturn={ret}
      />
      <ItemFormSheet
        open={Boolean(modals.editingItem)}
        onClose={() => modals.setEditingItem(null)}
        orderId={order.order_id}
        editingItem={modals.editingItem}
      />
      <AttachmentUploadSheet
        open={Boolean(modals.uploadPresetTag)}
        onClose={() => modals.setUploadPresetTag(null)}
        order={order}
        shipments={orderShipments}
        returns={orderReturns}
        initialTag={modals.uploadPresetTag ?? 'return_qr'}
        initialTargetType="return"
        initialTargetId={ret.return_id}
      />
      <AttachmentLightbox
        attachment={previewAttachment}
        onClose={() => modals.setPreviewAttachmentId(null)}
        canEdit={canEdit}
        workspaceMode={workspaceMode}
        targetLabel={fmt(dict.attachments.scopeReturn, { seq })}
      />
    </>
  );
}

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

  const modals = useReturnDetailModals(activeReturnId);

  const data = useMemo(
    () =>
      resolveReturnDetailData(
        snapshot,
        pendingAttachmentRecords,
        activeReturnId,
        dict.app.unknownMerchant,
        dict.app.unknownCard,
      ),
    [snapshot, pendingAttachmentRecords, activeReturnId, dict.app.unknownMerchant, dict.app.unknownCard],
  );

  if (!activeWorkspace || !snapshot || !data) return null;

  const { ret, order, orderItems, returnItems, orderShipments, orderReturns, returnAttachments, seq, orderTitle } =
    data;
  const previewAttachment = findAttachmentById(
    modals.previewAttachmentId,
    returnAttachments,
    snapshot.attachments,
    pendingAttachmentRecords,
  );
  const canEdit = activeWorkspace.canEdit;
  const d = dict.detail;
  const isInStore = ret.return_method === 'in_store';

  const handleNextAction = () => {
    const nextAction = getReturnNextAction(ret);
    if (!nextAction) return;
    if (nextAction.dialog === 'none') {
      void updateReturnStatus(ret.return_id, nextAction.nextStatus, {
        recordDate: nextAction.recordDate,
      });
    } else if (nextAction.dialog === 'refunded') {
      modals.setRefundConfirmOpen(true);
    } else {
      modals.setTransitionDialog(nextAction.dialog);
    }
  };

  return (
    <>
      <SheetModal
        open={Boolean(activeReturnId)}
        onClose={closeReturnDetail}
        variant="drawer"
        title={`R${seq} · ${isInStore ? dict.status.returnMethod.in_store : dict.status.returnMethod.mail}`}
        subtitle={
          ret.refund_amount !== null ? formatUsd(ret.refund_amount) : dict.inbox.returnTbdAmount
        }
        headerAction={
          canEdit ? (
            <button
              type="button"
              onClick={() => modals.setEditReturnOpen(true)}
              className="rounded-full bg-[#007AFF]/10 px-3 py-1.5 text-[13px] font-semibold text-[#007AFF] hover:bg-[#007AFF]/15"
              title={d.editReturnTooltip}
            >
              {dict.app.edit}
            </button>
          ) : undefined
        }
      >
        <div className="space-y-4 pb-6">
          <button
            type="button"
            onClick={() => openOrderDetail(order.order_id, { type: 'return', id: ret.return_id })}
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

          <ReturnDetailFocusCard
            ret={ret}
            seq={seq}
            returnItems={returnItems}
            allItems={snapshot.items}
            returnAttachments={returnAttachments}
            cardDisplayName={data.cardDisplayName}
            carrierDisplayName={data.carrierDisplayName}
            canEdit={canEdit}
            busyMessage={busyMessage}
            onNextAction={handleNextAction}
            onEditItem={modals.setEditingItem}
            onPreviewAttachment={modals.setPreviewAttachmentId}
            onQuickUpload={modals.setUploadPresetTag}
          />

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
            quickUploadTags={isInStore ? IN_STORE_QUICK_TAGS : MAIL_QUICK_TAGS}
            onPreview={(att) => modals.setPreviewAttachmentId(att.attachment_id)}
            onOpenUpload={(preset) =>
              modals.setUploadPresetTag(
                preset ?? getDefaultTagForReturnForm(ret.return_method, ret.status),
              )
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

      <ReturnDetailNestedSheets
        ret={ret}
        order={order}
        orderTitle={orderTitle}
        seq={seq}
        orderItems={orderItems}
        orderShipments={orderShipments}
        orderReturns={orderReturns}
        canEdit={canEdit}
        workspaceMode={activeWorkspace.mode}
        modals={modals}
        previewAttachment={previewAttachment}
      />
    </>
  );
}
