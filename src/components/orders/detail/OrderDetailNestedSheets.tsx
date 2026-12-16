import { OrderFormSheet } from '../../forms/OrderFormSheet';
import { ItemFormSheet } from '../../forms/ItemFormSheet';
import { ShipmentFormSheet } from '../../forms/ShipmentFormSheet';
import { ReturnFormSheet } from '../../forms/ReturnFormSheet';
import { RefundConfirmSheet } from '../../forms/RefundConfirmSheet';
import { ShipmentTransitionSheet } from '../../forms/ShipmentTransitionSheet';
import { ReturnTransitionSheet } from '../../forms/ReturnTransitionSheet';
import { AttachmentLightbox } from '../../attachments/AttachmentLightbox';
import { AttachmentUploadSheet } from '../../attachments/AttachmentUploadSheet';
import type { useOrderDetailSheet } from './useOrderDetailSheet';

interface OrderDetailNestedSheetsProps {
  detail: NonNullable<ReturnType<typeof useOrderDetailSheet>>;
}

export function OrderDetailNestedSheets({ detail }: OrderDetailNestedSheetsProps) {
  const {
    activeWorkspace,
    data,
    editOrderOpen,
    setEditOrderOpen,
    itemSheetState,
    setItemSheetState,
    shipmentSheetState,
    setShipmentSheetState,
    returnSheetState,
    setReturnSheetState,
    shipmentTransition,
    setShipmentTransition,
    returnTransition,
    setReturnTransition,
    refundConfirmTarget,
    setRefundConfirmTarget,
    uploadSheetState,
    setUploadSheetState,
    previewAttachment,
    previewAttachmentTargetLabel,
    setPreviewAttachmentId,
  } = detail;

  const { order, items, shipments, returns, displayTitle } = data;

  return (
    <>
      <OrderFormSheet
        open={editOrderOpen}
        onClose={() => setEditOrderOpen(false)}
        editingOrder={order}
      />
      <ItemFormSheet
        open={itemSheetState.open}
        onClose={() => setItemSheetState({ open: false, editing: null })}
        orderId={order.order_id}
        editingItem={itemSheetState.editing}
      />
      <ShipmentFormSheet
        open={shipmentSheetState.open}
        onClose={() => setShipmentSheetState({ open: false, editing: null })}
        orderId={order.order_id}
        orderItems={items}
        existingShipmentsCount={shipments.length}
        editingShipment={shipmentSheetState.editing}
        preselectedItemIds={shipmentSheetState.preselected}
      />
      <ReturnFormSheet
        open={returnSheetState.open}
        onClose={() => setReturnSheetState({ open: false, editing: null })}
        order={order}
        orderItems={items}
        editingReturn={returnSheetState.editing}
        preselectedItemIds={returnSheetState.preselected}
      />

      <ShipmentTransitionSheet
        open={Boolean(shipmentTransition)}
        onClose={() => setShipmentTransition(null)}
        shipment={shipmentTransition?.shipment ?? null}
        targetStatus={shipmentTransition?.targetStatus ?? null}
        orderTitle={displayTitle}
      />
      <ReturnTransitionSheet
        open={Boolean(returnTransition)}
        onClose={() => setReturnTransition(null)}
        ret={returnTransition?.ret ?? null}
        dialogKind={returnTransition?.dialogKind ?? null}
        orderTitle={displayTitle}
      />
      <RefundConfirmSheet
        open={Boolean(refundConfirmTarget)}
        onClose={() => setRefundConfirmTarget(null)}
        order={order}
        ret={refundConfirmTarget}
        orderTitle={displayTitle}
      />
      <AttachmentUploadSheet
        open={uploadSheetState.open}
        onClose={() => setUploadSheetState({ open: false })}
        order={order}
        shipments={shipments}
        returns={returns}
        initialTag={uploadSheetState.initialTag}
        initialTargetType={uploadSheetState.initialTargetType}
        initialTargetId={uploadSheetState.initialTargetId}
      />
      <AttachmentLightbox
        attachment={previewAttachment}
        onClose={() => setPreviewAttachmentId(null)}
        canEdit={activeWorkspace.canEdit}
        workspaceMode={activeWorkspace.mode}
        targetLabel={previewAttachmentTargetLabel}
      />
    </>
  );
}
