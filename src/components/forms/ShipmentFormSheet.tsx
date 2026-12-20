import type { ItemRecord, ShipmentRecord } from '../../types/domain';
import { getDefaultTagForShipmentStatus } from '../../lib/attachmentTags';
import { SheetModal } from '../ui/SheetModal';
import { ContextualAttachmentDropzone } from '../attachments/ContextualAttachmentDropzone';
import { buildTrackingAutoDetect } from '../attachments/DropzoneBarcodeAutoDetect';
import {
  ShipmentItemPoolSection,
  ShipmentLogisticsSection,
} from './shipment/ShipmentFormSections';
import { useShipmentFormController } from './shipment/useShipmentFormController';

interface ShipmentFormSheetProps {
  open: boolean;
  onClose: () => void;
  orderId: string;
  orderItems: ItemRecord[];
  existingShipmentsCount: number;
  editingShipment?: ShipmentRecord | null;
  preselectedItemIds?: string[];
}

export function ShipmentFormSheet({
  open,
  onClose,
  orderId,
  orderItems,
  editingShipment,
  preselectedItemIds,
}: ShipmentFormSheetProps) {
  const ctrl = useShipmentFormController({
    open,
    onClose,
    orderId,
    orderItems,
    editingShipment,
    preselectedItemIds,
  });
  const {
    dict,
    fmt,
    canEdit,
    busyMessage,
    submitting,
    handleClose,
    carrierCandidates,
    label,
    setLabel,
    trackingNumber,
    handleTrackingNumberChange,
    trackingUrl,
    handleTrackingUrlChange,
    carrierState,
    setCarrierState,
    detectedFromTracking,
    status,
    handleSelectStatus,
    shipDate,
    setShipDate,
    deliverDate,
    setDeliverDate,
    notes,
    setNotes,
    currentlyBoundItems,
    unshippedItems,
    selectedQty,
    selectedUnitsCount,
    toggleItem,
    adjustQty,
    toggleGroupAll,
    deliveredTagMode,
    setDeliveredTagMode,
    committedShipmentId,
    staged,
    handleSubmit,
  } = ctrl;

  const f = dict.forms.shipment;
  const { drafts: attachmentDrafts, hasCompressingDrafts } = staged;

  const submitLabel = committedShipmentId
    ? attachmentDrafts.length > 0
      ? fmt(dict.attachments.retryUploadSubmit, { count: attachmentDrafts.length })
      : dict.app.close
    : editingShipment
      ? fmt(f.saveEditSubmit, { units: selectedUnitsCount })
      : fmt(f.createSubmit, { units: selectedUnitsCount });

  const isBusy = Boolean(busyMessage) || submitting;

  return (
    <SheetModal
      open={open}
      onClose={handleClose}
      dismissDisabled={submitting}
      title={editingShipment ? f.editTitle : f.createTitle}
      subtitle={
        editingShipment ? editingShipment.tracking_number || editingShipment.label : f.createSub
      }
      footer={
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            disabled={submitting}
            onClick={handleClose}
            className="rounded-xl px-4 py-2.5 text-[15px] font-medium text-[#6E6E73] disabled:opacity-40"
          >
            {committedShipmentId ? dict.attachments.doneSkipAttachments : dict.app.cancel}
          </button>
          <button
            type="submit"
            form="shipment-form"
            disabled={!canEdit || isBusy || hasCompressingDrafts}
            className="flex-1 rounded-xl bg-[#007AFF] px-5 py-2.5 text-[15px] font-semibold text-white shadow-sm disabled:opacity-40 sm:flex-none"
          >
            {submitLabel}
          </button>
        </div>
      }
    >
      <form id="shipment-form" onSubmit={handleSubmit} className="space-y-5">
        <fieldset
          disabled={Boolean(committedShipmentId)}
          className={committedShipmentId ? 'space-y-5 opacity-60' : 'space-y-5'}
        >
          <ShipmentLogisticsSection
            canEdit={canEdit}
            trackingNumber={trackingNumber}
            onTrackingNumberChange={handleTrackingNumberChange}
            trackingUrl={trackingUrl}
            onTrackingUrlChange={handleTrackingUrlChange}
            detectedFromTracking={detectedFromTracking}
            carrierState={carrierState}
            carrierCandidates={carrierCandidates}
            onCarrierStateChange={setCarrierState}
            label={label}
            onLabelChange={setLabel}
            status={status}
            onSelectStatus={handleSelectStatus}
            shipDate={shipDate}
            onShipDateChange={setShipDate}
            deliverDate={deliverDate}
            onDeliverDateChange={setDeliverDate}
            notes={notes}
            onNotesChange={setNotes}
          />
        </fieldset>

        {!editingShipment && (
          <ContextualAttachmentDropzone
            active={open}
            controller={staged}
            primaryTag={getDefaultTagForShipmentStatus(status)}
            quickTagOptions={
              status === 'delivered' ? ['delivery_proof', 'received_photo'] : undefined
            }
            selectedQuickTag={status === 'delivered' ? deliveredTagMode : undefined}
            onSelectQuickTag={status === 'delivered' ? setDeliveredTagMode : undefined}
            trackingAutoDetect={buildTrackingAutoDetect({
              enabled: !committedShipmentId,
              trackingNumber,
              trackingUrl,
              onTrackingNumberChange: handleTrackingNumberChange,
              onTrackingUrlChange: handleTrackingUrlChange,
            })}
            allowPdf
            disabled={!canEdit || isBusy}
            testId="shipment-form-attachments"
          />
        )}

        <fieldset
          disabled={Boolean(committedShipmentId)}
          className={committedShipmentId ? 'space-y-5 opacity-60' : 'space-y-5'}
        >
          <ShipmentItemPoolSection
            isEditing={Boolean(editingShipment)}
            currentlyBoundItems={currentlyBoundItems}
            unshippedItems={unshippedItems}
            selectedQty={selectedQty}
            onToggleItem={toggleItem}
            onAdjustQty={adjustQty}
            onToggleGroupAll={toggleGroupAll}
          />
        </fieldset>
      </form>
    </SheetModal>
  );
}
