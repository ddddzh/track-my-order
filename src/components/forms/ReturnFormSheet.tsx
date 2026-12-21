import { Package, Store } from 'lucide-react';
import type {
  ItemRecord,
  OrderRecord,
  ReturnMethod,
  ReturnRecord,
  ReturnStatus,
} from '../../types/domain';
import type { TranslationDict } from '../../i18n/en';
import { getDefaultTagForReturnForm } from '../../lib/attachmentTags';
import { SheetModal } from '../ui/SheetModal';
import { ContextualAttachmentDropzone } from '../attachments/ContextualAttachmentDropzone';
import { buildTrackingAutoDetect } from '../attachments/DropzoneBarcodeAutoDetect';
import {
  ReturnDetailsFieldsSection,
  ReturnEditDatesSection,
  ReturnItemPickerSection,
} from './return/ReturnFormSections';
import { useReturnFormController } from './return/useReturnFormController';

function resolveReturnFormSubmitLabel(params: {
  committedReturnId: string | null;
  draftCount: number;
  isEditing: boolean;
  selectedBindings: ReadonlyArray<{ bindQty: number }>;
  dict: TranslationDict;
  fmt: (template: string, vars: Record<string, string | number>) => string;
}): string {
  const { committedReturnId, draftCount, isEditing, selectedBindings, dict, fmt } = params;
  if (committedReturnId) {
    return draftCount > 0
      ? fmt(dict.attachments.retryUploadSubmit, { count: draftCount })
      : dict.app.close;
  }
  if (isEditing) {
    return dict.app.saveChanges;
  }
  return fmt(dict.forms.ret.createSubmit, {
    units: selectedBindings.reduce((sum, b) => sum + b.bindQty, 0),
  });
}

interface ReturnMethodToggleProps {
  returnMethod: ReturnMethod;
  status: ReturnStatus;
  labels: TranslationDict['status']['returnMethod'];
  onChangeMethod: (nextMethod: ReturnMethod, nextStatus: ReturnStatus) => void;
}

function ReturnMethodToggle({
  returnMethod,
  status,
  labels,
  onChangeMethod,
}: ReturnMethodToggleProps) {
  return (
    <div className="grid grid-cols-2 rounded-[12px] bg-[#E5E5EA]/80 p-1 text-[14px] font-medium">
      <button
        type="button"
        onClick={() => onChangeMethod('mail', status)}
        className={`flex items-center justify-center gap-1.5 rounded-[9px] py-2 transition ${
          returnMethod === 'mail'
            ? 'bg-white font-semibold text-[#1C1C1E] shadow-sm'
            : 'text-[#6E6E73]'
        }`}
      >
        <Package className="h-4 w-4" aria-hidden="true" />
        {labels.mail}
      </button>
      <button
        type="button"
        onClick={() => {
          const nextStatus: ReturnStatus = ['pending', 'return_completed', 'refunded'].includes(
            status,
          )
            ? status
            : 'pending';
          onChangeMethod('in_store', nextStatus);
        }}
        className={`flex items-center justify-center gap-1.5 rounded-[9px] py-2 transition ${
          returnMethod === 'in_store'
            ? 'bg-white font-semibold text-[#1C1C1E] shadow-sm'
            : 'text-[#6E6E73]'
        }`}
      >
        <Store className="h-4 w-4" aria-hidden="true" />
        {labels.in_store}
      </button>
    </div>
  );
}

interface ReturnFormSheetProps {
  open: boolean;
  onClose: () => void;
  order: OrderRecord;
  orderItems: ItemRecord[];
  editingReturn?: ReturnRecord | null;
  preselectedItemIds?: string[];
}

export function ReturnFormSheet({
  open,
  onClose,
  order,
  orderItems,
  editingReturn,
  preselectedItemIds,
}: ReturnFormSheetProps) {
  const ctrl = useReturnFormController({
    open,
    onClose,
    order,
    orderItems,
    editingReturn,
    preselectedItemIds,
  });
  const { dict, fmt, canEdit, busyMessage, submitting, staged, committedReturnId } = ctrl;
  const f = dict.forms.ret;
  const isBusy = Boolean(busyMessage) || submitting;

  const submitLabel = resolveReturnFormSubmitLabel({
    committedReturnId,
    draftCount: staged.drafts.length,
    isEditing: Boolean(editingReturn),
    selectedBindings: ctrl.selectedBindings,
    dict,
    fmt,
  });

  return (
    <SheetModal
      open={open}
      onClose={ctrl.handleClose}
      dismissDisabled={submitting}
      title={editingReturn ? f.editTitle : f.createTitle}
      subtitle={f.createSub}
      footer={
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            disabled={submitting}
            onClick={ctrl.handleClose}
            className="rounded-xl px-4 py-2.5 text-[15px] font-medium text-[#6E6E73] disabled:opacity-40"
          >
            {committedReturnId ? dict.attachments.doneSkipAttachments : dict.app.cancel}
          </button>
          <button
            type="submit"
            form="return-form"
            disabled={!canEdit || isBusy || staged.hasCompressingDrafts}
            className="flex-1 rounded-xl bg-[#5856D6] px-5 py-2.5 text-[15px] font-semibold text-white shadow-sm disabled:opacity-40 sm:flex-none"
          >
            {submitLabel}
          </button>
        </div>
      }
    >
      <form id="return-form" onSubmit={ctrl.handleSubmit} className="space-y-5">
        <fieldset
          disabled={Boolean(committedReturnId)}
          className={committedReturnId ? 'space-y-5 opacity-60' : 'space-y-5'}
        >
          <ReturnMethodToggle
            returnMethod={ctrl.returnMethod}
            status={ctrl.status}
            labels={dict.status.returnMethod}
            onChangeMethod={(nextMethod, nextStatus) => {
              ctrl.setReturnMethod(nextMethod);
              if (nextStatus !== ctrl.status) {
                ctrl.setStatus(nextStatus);
              }
              ctrl.syncStagedTagsForReturnContext(nextMethod, nextStatus);
            }}
          />

          {!editingReturn && (
            <ReturnItemPickerSection
              eligibleItems={ctrl.eligibleItems}
              allDbItems={ctrl.allDbItems}
              selectedQty={ctrl.selectedQty}
              onToggleItem={ctrl.toggleItem}
              onAdjustQty={ctrl.adjustQty}
            />
          )}

          <ReturnDetailsFieldsSection
            canEdit={canEdit}
            returnMethod={ctrl.returnMethod}
            status={ctrl.status}
            steps={ctrl.steps}
            onSelectStatus={(step) => {
              ctrl.setStatus(step);
              ctrl.syncStagedTagsForReturnContext(ctrl.returnMethod, step);
            }}
            refundAmount={ctrl.refundAmount}
            onRefundAmountChange={ctrl.setRefundAmount}
            refundSuggestions={ctrl.refundSuggestions}
            rmaNumber={ctrl.rmaNumber}
            onRmaNumberChange={ctrl.setRmaNumber}
            trackingNumber={ctrl.trackingNumber}
            onTrackingNumberChange={ctrl.handleTrackingNumberChange}
            trackingUrl={ctrl.trackingUrl}
            onTrackingUrlChange={ctrl.handleTrackingUrlChange}
            detectedFromTracking={ctrl.detectedFromTracking}
            carrierState={ctrl.carrierState}
            carrierCandidates={ctrl.carrierCandidates}
            onCarrierStateChange={ctrl.setCarrierState}
            notes={ctrl.notes}
            onNotesChange={ctrl.setNotes}
          />
        </fieldset>

        {!editingReturn && (
          <ContextualAttachmentDropzone
            active={open}
            controller={staged}
            primaryTag={ctrl.primaryAttachmentTag}
            resolveTagForFile={(file) =>
              getDefaultTagForReturnForm(ctrl.returnMethod, ctrl.status, file)
            }
            trackingAutoDetect={buildTrackingAutoDetect({
              enabled: ctrl.returnMethod === 'mail' && !committedReturnId,
              trackingNumber: ctrl.trackingNumber,
              trackingUrl: ctrl.trackingUrl,
              onTrackingNumberChange: ctrl.handleTrackingNumberChange,
              onTrackingUrlChange: ctrl.handleTrackingUrlChange,
            })}
            allowPdf
            pdfAutoNote={ctrl.isDropoffCodeStage}
            disabled={!canEdit || isBusy}
            testId="return-form-attachments"
          />
        )}

        {editingReturn && (
          <ReturnEditDatesSection
            returnMethod={ctrl.returnMethod}
            requestedDate={ctrl.requestedDate}
            onRequestedDateChange={ctrl.setRequestedDate}
            packedDate={ctrl.packedDate}
            onPackedDateChange={ctrl.setPackedDate}
            shipDate={ctrl.shipDate}
            onShipDateChange={ctrl.setShipDate}
            deliverDate={ctrl.deliverDate}
            onDeliverDateChange={ctrl.setDeliverDate}
            completedDate={ctrl.completedDate}
            onCompletedDateChange={ctrl.setCompletedDate}
            refundedDate={ctrl.refundedDate}
            onRefundedDateChange={ctrl.setRefundedDate}
          />
        )}
      </form>
    </SheetModal>
  );
}
