import { lazyComponent } from '../../ui/LazyBoundary';
import type { useOrderDetailSheet } from './useOrderDetailSheet';

const OrderFormSheet = lazyComponent(() =>
  import('../../forms/OrderFormSheet').then((m) => m.OrderFormSheet),
);
const ItemFormSheet = lazyComponent(() =>
  import('../../forms/ItemFormSheet').then((m) => m.ItemFormSheet),
);
const ShipmentFormSheet = lazyComponent(() =>
  import('../../forms/ShipmentFormSheet').then((m) => m.ShipmentFormSheet),
);
const ReturnFormSheet = lazyComponent(() =>
  import('../../forms/ReturnFormSheet').then((m) => m.ReturnFormSheet),
);
const RefundConfirmSheet = lazyComponent(() =>
  import('../../forms/RefundConfirmSheet').then((m) => m.RefundConfirmSheet),
);
const ShipmentTransitionSheet = lazyComponent(() =>
  import('../../forms/ShipmentTransitionSheet').then((m) => m.ShipmentTransitionSheet),
);
const ReturnTransitionSheet = lazyComponent(() =>
  import('../../forms/ReturnTransitionSheet').then((m) => m.ReturnTransitionSheet),
);
const AttachmentLightbox = lazyComponent(() =>
  import('../../attachments/AttachmentLightbox').then((m) => m.AttachmentLightbox),
);
const AttachmentUploadSheet = lazyComponent(() =>
  import('../../attachments/AttachmentUploadSheet').then((m) => m.AttachmentUploadSheet),
);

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
      {editOrderOpen && (
        <OrderFormSheet
          open={editOrderOpen}
          onClose={() => setEditOrderOpen(false)}
          editingOrder={order}
        />
      )}
      {itemSheetState.open && (
        <ItemFormSheet
          open={itemSheetState.open}
          onClose={() => setItemSheetState({ open: false, editing: null })}
          orderId={order.order_id}
          editingItem={itemSheetState.editing}
        />
      )}
      {shipmentSheetState.open && (
        <ShipmentFormSheet
          open={shipmentSheetState.open}
          onClose={() => setShipmentSheetState({ open: false, editing: null })}
          orderId={order.order_id}
          orderItems={items}
          existingShipmentsCount={shipments.length}
          editingShipment={shipmentSheetState.editing}
          preselectedItemIds={shipmentSheetState.preselected}
        />
      )}
      {returnSheetState.open && (
        <ReturnFormSheet
          open={returnSheetState.open}
          onClose={() => setReturnSheetState({ open: false, editing: null })}
          order={order}
          orderItems={items}
          editingReturn={returnSheetState.editing}
          preselectedItemIds={returnSheetState.preselected}
        />
      )}

      {shipmentTransition && (
        <ShipmentTransitionSheet
          open={Boolean(shipmentTransition)}
          onClose={() => setShipmentTransition(null)}
          shipment={shipmentTransition.shipment}
          targetStatus={shipmentTransition.targetStatus}
          orderTitle={displayTitle}
        />
      )}
      {returnTransition && (
        <ReturnTransitionSheet
          open={Boolean(returnTransition)}
          onClose={() => setReturnTransition(null)}
          ret={returnTransition.ret}
          dialogKind={returnTransition.dialogKind}
          orderTitle={displayTitle}
        />
      )}
      {refundConfirmTarget && (
        <RefundConfirmSheet
          open={Boolean(refundConfirmTarget)}
          onClose={() => setRefundConfirmTarget(null)}
          order={order}
          ret={refundConfirmTarget}
          orderTitle={displayTitle}
        />
      )}
      {uploadSheetState.open && (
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
      )}
      {previewAttachment && (
        <AttachmentLightbox
          attachment={previewAttachment}
          onClose={() => setPreviewAttachmentId(null)}
          canEdit={activeWorkspace.canEdit}
          workspaceMode={activeWorkspace.mode}
          targetLabel={previewAttachmentTargetLabel}
        />
      )}
    </>
  );
}
