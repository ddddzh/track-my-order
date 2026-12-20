import { Package, Store } from 'lucide-react';
import type { ItemRecord, OrderRecord, ReturnRecord } from '../../types/domain';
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
  const {
    dict,
    fmt,
    canEdit,
    busyMessage,
    submitting,
    handleClose,
    allDbItems,
    carrierCandidates,
    returnMethod,
    setReturnMethod,
    status,
    setStatus,
    rmaNumber,
    setRmaNumber,
    trackingNumber,
    handleTrackingNumberChange,
    trackingUrl,
    handleTrackingUrlChange,
    carrierState,
    setCarrierState,
    detectedFromTracking,
    refundAmount,
    setRefundAmount,
    notes,
    setNotes,
    requestedDate,
    setRequestedDate,
    packedDate,
    setPackedDate,
    shipDate,
    setShipDate,
    deliverDate,
    setDeliverDate,
    completedDate,
    setCompletedDate,
    refundedDate,
    setRefundedDate,
    eligibleItems,
    selectedQty,
    selectedBindings,
    steps,
    refundSuggestions,
    toggleItem,
    adjustQty,
    committedReturnId,
    staged,
    isDropoffCodeStage,
    primaryAttachmentTag,
    syncStagedTagsForReturnContext,
    handleSubmit,
  } = ctrl;

  const f = dict.forms.ret;
  const { drafts: attachmentDrafts, hasCompressingDrafts } = staged;

  const submitLabel = committedReturnId
    ? attachmentDrafts.length > 0
      ? fmt(dict.attachments.retryUploadSubmit, { count: attachmentDrafts.length })
      : dict.app.close
    : editingReturn
      ? dict.app.saveChanges
      : fmt(f.createSubmit, {
          units: selectedBindings.reduce((s, b) => s + b.bindQty, 0),
        });

  const isBusy = Boolean(busyMessage) || submitting;

  return (
    <SheetModal
      open={open}
      onClose={handleClose}
      dismissDisabled={submitting}
      title={editingReturn ? f.editTitle : f.createTitle}
      subtitle={f.createSub}
      footer={
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            disabled={submitting}
            onClick={handleClose}
            className="rounded-xl px-4 py-2.5 text-[15px] font-medium text-[#6E6E73] disabled:opacity-40"
          >
            {committedReturnId ? dict.attachments.doneSkipAttachments : dict.app.cancel}
          </button>
          <button
            type="submit"
            form="return-form"
            disabled={!canEdit || isBusy || hasCompressingDrafts}
            className="flex-1 rounded-xl bg-[#5856D6] px-5 py-2.5 text-[15px] font-semibold text-white shadow-sm disabled:opacity-40 sm:flex-none"
          >
            {submitLabel}
          </button>
        </div>
      }
    >
      <form id="return-form" onSubmit={handleSubmit} className="space-y-5">
        <fieldset
          disabled={Boolean(committedReturnId)}
          className={committedReturnId ? 'space-y-5 opacity-60' : 'space-y-5'}
        >
          <div className="grid grid-cols-2 rounded-[12px] bg-[#E5E5EA]/80 p-1 text-[14px] font-medium">
            <button
              type="button"
              onClick={() => {
                setReturnMethod('mail');
                syncStagedTagsForReturnContext('mail', status);
              }}
              className={`flex items-center justify-center gap-1.5 rounded-[9px] py-2 transition ${
                returnMethod === 'mail'
                  ? 'bg-white font-semibold text-[#1C1C1E] shadow-sm'
                  : 'text-[#6E6E73]'
              }`}
            >
              <Package className="h-4 w-4" aria-hidden="true" />
              {dict.status.returnMethod.mail}
            </button>
            <button
              type="button"
              onClick={() => {
                const nextStatus = ['pending', 'return_completed', 'refunded'].includes(status)
                  ? status
                  : 'pending';
                setReturnMethod('in_store');
                if (nextStatus !== status) {
                  setStatus(nextStatus);
                }
                syncStagedTagsForReturnContext('in_store', nextStatus);
              }}
              className={`flex items-center justify-center gap-1.5 rounded-[9px] py-2 transition ${
                returnMethod === 'in_store'
                  ? 'bg-white font-semibold text-[#1C1C1E] shadow-sm'
                  : 'text-[#6E6E73]'
              }`}
            >
              <Store className="h-4 w-4" aria-hidden="true" />
              {dict.status.returnMethod.in_store}
            </button>
          </div>

          {!editingReturn && (
            <ReturnItemPickerSection
              eligibleItems={eligibleItems}
              allDbItems={allDbItems}
              selectedQty={selectedQty}
              onToggleItem={toggleItem}
              onAdjustQty={adjustQty}
            />
          )}

          <ReturnDetailsFieldsSection
            canEdit={canEdit}
            returnMethod={returnMethod}
            status={status}
            steps={steps}
            onSelectStatus={(step) => {
              setStatus(step);
              syncStagedTagsForReturnContext(returnMethod, step);
            }}
            refundAmount={refundAmount}
            onRefundAmountChange={setRefundAmount}
            refundSuggestions={refundSuggestions}
            rmaNumber={rmaNumber}
            onRmaNumberChange={setRmaNumber}
            trackingNumber={trackingNumber}
            onTrackingNumberChange={handleTrackingNumberChange}
            trackingUrl={trackingUrl}
            onTrackingUrlChange={handleTrackingUrlChange}
            detectedFromTracking={detectedFromTracking}
            carrierState={carrierState}
            carrierCandidates={carrierCandidates}
            onCarrierStateChange={setCarrierState}
            notes={notes}
            onNotesChange={setNotes}
          />
        </fieldset>

        {!editingReturn && (
          <ContextualAttachmentDropzone
            active={open}
            controller={staged}
            primaryTag={primaryAttachmentTag}
            resolveTagForFile={(file) => getDefaultTagForReturnForm(returnMethod, status, file)}
            trackingAutoDetect={buildTrackingAutoDetect({
              enabled: returnMethod === 'mail' && !committedReturnId,
              trackingNumber,
              trackingUrl,
              onTrackingNumberChange: handleTrackingNumberChange,
              onTrackingUrlChange: handleTrackingUrlChange,
            })}
            allowPdf
            pdfAutoNote={isDropoffCodeStage}
            disabled={!canEdit || isBusy}
            testId="return-form-attachments"
          />
        )}

        {editingReturn && (
          <ReturnEditDatesSection
            returnMethod={returnMethod}
            requestedDate={requestedDate}
            onRequestedDateChange={setRequestedDate}
            packedDate={packedDate}
            onPackedDateChange={setPackedDate}
            shipDate={shipDate}
            onShipDateChange={setShipDate}
            deliverDate={deliverDate}
            onDeliverDateChange={setDeliverDate}
            completedDate={completedDate}
            onCompletedDateChange={setCompletedDate}
            refundedDate={refundedDate}
            onRefundedDateChange={setRefundedDate}
          />
        )}
      </form>
    </SheetModal>
  );
}
