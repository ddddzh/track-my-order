import { formatUsd } from '../../lib/id';
import { SheetModal } from '../ui/SheetModal';
import { AttachmentListSection } from '../attachments/AttachmentListSection';
import {
  OrderDeleteSection,
  OrderOverviewCard,
  OrderQuickActionsBar,
  OrderSelectionFooter,
  OrderViewModeBar,
} from './detail/OrderOverviewSection';
import { OrderFulfillmentZone } from './detail/OrderFulfillmentSection';
import {
  OrderCancelledSection,
  OrderDeliveredZone,
  OrderFlatItemsList,
} from './detail/OrderDecisionSection';
import { OrderReturnsZone } from './detail/OrderReturnsSection';
import { OrderDetailNestedSheets } from './detail/OrderDetailNestedSheets';
import { deriveOrderDetailLifecycle } from './detail/orderDetailLifecycle';
import { useOrderDetailSheet } from './detail/useOrderDetailSheet';

export { deriveOrderDetailLifecycle };

type OrderDetailModel = NonNullable<ReturnType<typeof useOrderDetailSheet>>;

function OrderGroupedTimelineZones({ detail }: { detail: OrderDetailModel }) {
  const {
    dict,
    activeWorkspace,
    allDbItems,
    busyMessage,
    data,
    lifecycleGroups,
    slots,
    selectedItemIds,
    keptExpanded,
    setKeptExpanded,
    expandedDeliveredIds,
    highlightedKey,
    setItemSheetState,
    setShipmentSheetState,
    setReturnSheetState,
    setShipmentTransition,
    setPreviewAttachmentId,
    setSelectedItemIds,
    getCanonicalShipmentCarrier,
    getCanonicalReturnCarrier,
    getOriginShipmentTag,
    openAttachmentUpload,
    triggerReturnNextAction,
    toggleSelectItem,
    toggleDeliveredExpand,
    setItemsDecision,
    deleteShipment,
    deleteReturn,
  } = detail;

  const { items, shipments, returns, attachments, summary } = data;
  const sharedRowProps = {
    allDbItems,
    canEdit: activeWorkspace.canEdit,
    busy: Boolean(busyMessage),
    selectedItemIds,
    onToggleSelectItem: toggleSelectItem,
    onSetItemsDecision: setItemsDecision,
    onEditItem: (item: (typeof items)[number]) => setItemSheetState({ open: true, editing: item }),
  };

  return (
    <div className="space-y-5">
      <OrderFulfillmentZone
        lifecycleGroups={lifecycleGroups}
        slots={slots.fulfillmentSlots}
        attachments={attachments}
        expandedDeliveredIds={expandedDeliveredIds}
        highlightedKey={highlightedKey}
        getCanonicalShipmentCarrier={getCanonicalShipmentCarrier}
        onAddShipmentForUnshipped={(preselected) =>
          setShipmentSheetState({ open: true, editing: null, preselected })
        }
        onTriggerShipmentTransition={(shipment, targetStatus) =>
          setShipmentTransition({ shipment, targetStatus })
        }
        onToggleDeliveredExpand={toggleDeliveredExpand}
        onEditShipment={(editing) => setShipmentSheetState({ open: true, editing })}
        onDeleteShipment={deleteShipment}
        onPreviewAttachment={setPreviewAttachmentId}
        {...sharedRowProps}
      />

      <OrderDeliveredZone
        lifecycleGroups={lifecycleGroups}
        slots={slots.deliveredSlots}
        keepUnits={summary.keepUnits}
        keptExpanded={keptExpanded}
        getOriginShipmentTag={getOriginShipmentTag}
        onToggleKeptExpanded={() => setKeptExpanded((v) => !v)}
        onStartReturnForSelected={(preselected) => {
          setReturnSheetState({ open: true, editing: null, preselected });
          setSelectedItemIds([]);
        }}
        {...sharedRowProps}
      />

      <OrderReturnsZone
        lifecycleGroups={lifecycleGroups}
        slots={slots.returnSlots}
        attachments={attachments}
        highlightedKey={highlightedKey}
        getOriginShipmentTag={getOriginShipmentTag}
        getCanonicalReturnCarrier={getCanonicalReturnCarrier}
        onCreateReturnForUnfiled={(preselected) =>
          setReturnSheetState({ open: true, editing: null, preselected })
        }
        onTriggerReturnNextAction={triggerReturnNextAction}
        onEditReturn={(editing) => setReturnSheetState({ open: true, editing })}
        onDeleteReturn={deleteReturn}
        onPreviewAttachment={setPreviewAttachmentId}
        onQuickUploadReturnProof={(returnId, initialTag) =>
          openAttachmentUpload({
            initialTag,
            initialTargetType: 'return',
            initialTargetId: returnId,
          })
        }
        {...sharedRowProps}
      />

      <OrderCancelledSection
        cancelledItems={lifecycleGroups.cancelledItems}
        {...sharedRowProps}
      />

      {items.length === 0 && shipments.length === 0 && returns.length === 0 && (
        <div className="ios-card px-4 py-8 text-center text-[13px] text-[#8E8E93]">
          {dict.detail.emptyOrder}
        </div>
      )}
    </div>
  );
}

interface OrderDetailSheetProps {
  nowMs?: number;
}

export function OrderDetailSheet({ nowMs }: OrderDetailSheetProps) {
  const detail = useOrderDetailSheet(nowMs);
  if (!detail) return null;

  const {
    dict,
    fmt,
    activeWorkspace,
    allDbItems,
    selectedOrderId,
    busyMessage,
    data,
    lifecycleGroups,
    viewMode,
    setViewMode,
    copiedOrderNo,
    selectedItemIds,
    setSelectedItemIds,
    confirmDeleteOrder,
    setConfirmDeleteOrder,
    scrollContainerRef,
    setEditOrderOpen,
    setItemSheetState,
    setShipmentSheetState,
    setReturnSheetState,
    setPreviewAttachmentId,
    getOriginShipmentTag,
    openAttachmentUpload,
    handleClose,
    toggleSelectItem,
    copyOrderNo,
    deleteOrder,
    setItemsDecision,
    deleteItems,
  } = detail;

  const {
    order,
    items,
    shipments,
    returns,
    attachments,
    summary,
    windowInfo,
    cardDisplayName,
    displayTitle,
  } = data;
  const canEdit = activeWorkspace.canEdit;
  const busy = Boolean(busyMessage);
  const d = dict.detail;

  const selectionFooter =
    canEdit && selectedItemIds.length > 0 ? (
      <OrderSelectionFooter
        selectedItemIds={selectedItemIds}
        viewMode={viewMode}
        busy={busy}
        onSetItemsDecision={setItemsDecision}
        onDeleteItems={deleteItems}
        onOpenReturnWithPreselected={(preselected) =>
          setReturnSheetState({ open: true, editing: null, preselected })
        }
        onOpenShipmentWithPreselected={(preselected) =>
          setShipmentSheetState({ open: true, editing: null, preselected })
        }
        onClearSelection={() => setSelectedItemIds([])}
      />
    ) : undefined;

  return (
    <>
      <SheetModal
        open={Boolean(selectedOrderId)}
        onClose={handleClose}
        variant="drawer"
        title={displayTitle}
        subtitle={`${order.order_date || dict.app.noDate} · ${formatUsd(order.total_amount)}`}
        scrollContainerRef={scrollContainerRef}
        footer={selectionFooter}
        headerAction={
          canEdit ? (
            <button
              type="button"
              onClick={() => setEditOrderOpen(true)}
              className="rounded-full bg-[#007AFF]/10 px-3 py-1.5 text-[13px] font-semibold text-[#007AFF] hover:bg-[#007AFF]/15"
            >
              {dict.app.edit}
            </button>
          ) : undefined
        }
      >
        <div className="space-y-5 pb-6">
          <OrderOverviewCard
            order={order}
            summary={summary}
            windowInfo={windowInfo}
            cardDisplayName={cardDisplayName}
            copiedOrderNo={copiedOrderNo}
            onCopyOrderNo={copyOrderNo}
          />

          {canEdit && (
            <OrderQuickActionsBar
              unassignedUnshippedUnits={lifecycleGroups.unassignedUnshippedUnits}
              onAddItem={() => setItemSheetState({ open: true, editing: null })}
              onAddShipment={() => setShipmentSheetState({ open: true, editing: null })}
              onStartReturn={() => setReturnSheetState({ open: true, editing: null })}
              onUploadFile={() => openAttachmentUpload()}
            />
          )}

          <OrderViewModeBar
            totalUnits={summary.totalUnits}
            viewMode={viewMode}
            onChangeViewMode={(mode) => {
              setViewMode(mode);
              setSelectedItemIds([]);
            }}
          />

          {viewMode === 'flat' ? (
            <OrderFlatItemsList
              items={items}
              allDbItems={allDbItems}
              canEdit={canEdit}
              busy={busy}
              selectedItemIds={selectedItemIds}
              getOriginShipmentTag={getOriginShipmentTag}
              onToggleSelectItem={toggleSelectItem}
              onSetItemsDecision={setItemsDecision}
              onEditItem={(editing) => setItemSheetState({ open: true, editing })}
            />
          ) : (
            <OrderGroupedTimelineZones detail={detail} />
          )}

          <AttachmentListSection
            title={fmt(d.attachmentsTitle, { count: attachments.length })}
            emptyText={d.attachmentsEmpty}
            attachments={attachments}
            workspaceMode={activeWorkspace.mode}
            canEdit={canEdit}
            shipments={shipments}
            returns={returns}
            items={items}
            orderFolderId={order.attachments_folder_id}
            showFilters
            onPreview={(att) => setPreviewAttachmentId(att.attachment_id)}
            onOpenUpload={(presetTag) =>
              openAttachmentUpload(presetTag ? { initialTag: presetTag } : undefined)
            }
          />

          {canEdit && (
            <OrderDeleteSection
              confirmDeleteOrder={confirmDeleteOrder}
              busy={busy}
              onRequestConfirm={() => setConfirmDeleteOrder(true)}
              onCancelConfirm={() => setConfirmDeleteOrder(false)}
              onConfirmDelete={() => deleteOrder(order.order_id)}
            />
          )}
        </div>
      </SheetModal>

      <OrderDetailNestedSheets detail={detail} />
    </>
  );
}
