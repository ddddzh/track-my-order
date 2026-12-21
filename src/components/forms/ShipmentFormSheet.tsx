import type { ItemRecord, ShipmentRecord } from '../../types/domain';
import type { TranslationDict } from '../../i18n/en';
import { getDefaultTagForShipmentStatus } from '../../lib/attachmentTags';
import { SheetModal } from '../ui/SheetModal';
import { ContextualAttachmentDropzone } from '../attachments/ContextualAttachmentDropzone';
import { buildTrackingAutoDetect } from '../attachments/DropzoneBarcodeAutoDetect';
import {
  ShipmentItemPoolSection,
  ShipmentLogisticsSection,
} from './shipment/ShipmentFormSections';
import { useShipmentFormController } from './shipment/useShipmentFormController';

function resolveShipmentFormSubmitLabel(params: {
  committedShipmentId: string | null;
  draftCount: number;
  isEditing: boolean;
  selectedUnitsCount: number;
  dict: TranslationDict;
  fmt: (template: string, vars: Record<string, string | number>) => string;
}): string {
  const { committedShipmentId, draftCount, isEditing, selectedUnitsCount, dict, fmt } = params;
  if (committedShipmentId) {
    return draftCount > 0
      ? fmt(dict.attachments.retryUploadSubmit, { count: draftCount })
      : dict.app.close;
  }
  const f = dict.forms.shipment;
  return fmt(isEditing ? f.saveEditSubmit : f.createSubmit, { units: selectedUnitsCount });
}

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
  const { dict, fmt, canEdit, busyMessage, submitting, staged, committedShipmentId } = ctrl;
  const f = dict.forms.shipment;
  const isBusy = Boolean(busyMessage) || submitting;

  const submitLabel = resolveShipmentFormSubmitLabel({
    committedShipmentId,
    draftCount: staged.drafts.length,
    isEditing: Boolean(editingShipment),
    selectedUnitsCount: ctrl.selectedUnitsCount,
    dict,
    fmt,
  });

  return (
    <SheetModal
      open={open}
      onClose={ctrl.handleClose}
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
            onClick={ctrl.handleClose}
            className="rounded-xl px-4 py-2.5 text-[15px] font-medium text-[#6E6E73] disabled:opacity-40"
          >
            {committedShipmentId ? dict.attachments.doneSkipAttachments : dict.app.cancel}
          </button>
          <button
            type="submit"
            form="shipment-form"
            disabled={!canEdit || isBusy || staged.hasCompressingDrafts}
            className="flex-1 rounded-xl bg-[#007AFF] px-5 py-2.5 text-[15px] font-semibold text-white shadow-sm disabled:opacity-40 sm:flex-none"
          >
            {submitLabel}
          </button>
        </div>
      }
    >
      <form id="shipment-form" onSubmit={ctrl.handleSubmit} className="space-y-5">
        <fieldset
          disabled={Boolean(committedShipmentId)}
          className={committedShipmentId ? 'space-y-5 opacity-60' : 'space-y-5'}
        >
          <ShipmentLogisticsSection
            canEdit={canEdit}
            trackingNumber={ctrl.trackingNumber}
            onTrackingNumberChange={ctrl.handleTrackingNumberChange}
            trackingUrl={ctrl.trackingUrl}
            onTrackingUrlChange={ctrl.handleTrackingUrlChange}
            detectedFromTracking={ctrl.detectedFromTracking}
            carrierState={ctrl.carrierState}
            carrierCandidates={ctrl.carrierCandidates}
            onCarrierStateChange={ctrl.setCarrierState}
            label={ctrl.label}
            onLabelChange={ctrl.setLabel}
            status={ctrl.status}
            onSelectStatus={ctrl.handleSelectStatus}
            shipDate={ctrl.shipDate}
            onShipDateChange={ctrl.setShipDate}
            deliverDate={ctrl.deliverDate}
            onDeliverDateChange={ctrl.setDeliverDate}
            notes={ctrl.notes}
            onNotesChange={ctrl.setNotes}
          />
        </fieldset>

        {!editingShipment && (
          <ContextualAttachmentDropzone
            active={open}
            controller={staged}
            primaryTag={getDefaultTagForShipmentStatus(ctrl.status)}
            quickTagOptions={
              ctrl.status === 'delivered' ? ['delivery_proof', 'received_photo'] : undefined
            }
            selectedQuickTag={ctrl.status === 'delivered' ? ctrl.deliveredTagMode : undefined}
            onSelectQuickTag={ctrl.status === 'delivered' ? ctrl.setDeliveredTagMode : undefined}
            trackingAutoDetect={buildTrackingAutoDetect({
              enabled: !committedShipmentId,
              trackingNumber: ctrl.trackingNumber,
              trackingUrl: ctrl.trackingUrl,
              onTrackingNumberChange: ctrl.handleTrackingNumberChange,
              onTrackingUrlChange: ctrl.handleTrackingUrlChange,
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
            currentlyBoundItems={ctrl.currentlyBoundItems}
            unshippedItems={ctrl.unshippedItems}
            selectedQty={ctrl.selectedQty}
            onToggleItem={ctrl.toggleItem}
            onAdjustQty={ctrl.adjustQty}
            onToggleGroupAll={ctrl.toggleGroupAll}
          />
        </fieldset>
      </form>
    </SheetModal>
  );
}
