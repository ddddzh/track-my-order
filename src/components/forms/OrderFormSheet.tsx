import type { OrderRecord, OrderStatusOverride } from '../../types/domain';
import type { TranslationDict } from '../../i18n/en';
import { SheetModal } from '../ui/SheetModal';
import { ContextualAttachmentDropzone } from '../attachments/ContextualAttachmentDropzone';
import { OrderBasicAndPolicySections } from './order/OrderBasicAndPolicySections';
import { OrderMatrixItemsSection } from './order/OrderMatrixItemsSection';
import {
  emptyDraftItemGroup,
  useOrderFormController,
} from './order/useOrderFormController';

function resolveOrderFormSubmitLabel(params: {
  committedOrderId: string | null;
  draftCount: number;
  isEditing: boolean;
  expandedCount: number;
  dict: TranslationDict;
  fmt: (template: string, vars: Record<string, string | number>) => string;
}): string {
  const { committedOrderId, draftCount, isEditing, expandedCount, dict, fmt } = params;
  if (committedOrderId) {
    return draftCount > 0
      ? fmt(dict.attachments.retryUploadSubmit, { count: draftCount })
      : dict.app.close;
  }
  if (isEditing) {
    return dict.app.saveChanges;
  }
  const f = dict.forms.order;
  return fmt(f.createSubmit, {
    count: expandedCount > 0 ? fmt(f.createSubmitCount, { count: expandedCount }) : '',
  });
}

interface OrderNotesAndOverrideSectionProps {
  isEditing: boolean;
  disabled: boolean;
  statusOverride: OrderStatusOverride;
  onStatusOverrideChange: (val: OrderStatusOverride) => void;
  notes: string;
  onNotesChange: (val: string) => void;
  labels: TranslationDict['forms']['order'];
}

function OrderNotesAndOverrideSection({
  isEditing,
  disabled,
  statusOverride,
  onStatusOverrideChange,
  notes,
  onNotesChange,
  labels,
}: OrderNotesAndOverrideSectionProps) {
  return (
    <fieldset disabled={disabled} className={disabled ? 'opacity-60' : undefined}>
      <section>
        <h3 className="mb-1.5 px-1 text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
          {isEditing ? labels.secNotesOverride : labels.secNotes}
        </h3>
        <div className="ios-card divide-y divide-black/[0.07] overflow-hidden">
          {isEditing && (
            <div className="p-3.5">
              <label className="mb-2 block text-[12px] font-medium text-[#8E8E93]">
                {labels.overrideLabel}
              </label>
              <div className="grid grid-cols-3 rounded-[10px] bg-[#E5E5EA]/70 p-0.5 text-[12px] font-medium">
                {(
                  [
                    { id: '', label: labels.overrideAuto },
                    { id: 'archived', label: labels.overrideArchive },
                    { id: 'cancelled', label: labels.overrideCancel },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onStatusOverrideChange(opt.id)}
                    className={`rounded-[8px] py-1.5 transition ${
                      statusOverride === opt.id
                        ? 'bg-white font-semibold text-[#1C1C1E] shadow-sm'
                        : 'text-[#6E6E73]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="p-3.5">
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => onNotesChange(e.target.value)}
              placeholder={labels.notesPlaceholder}
              className="w-full resize-none bg-transparent text-[#1C1C1E] placeholder:text-[#C7C7CC] focus:outline-none"
            />
          </div>
        </div>
      </section>
    </fieldset>
  );
}

interface OrderFormSheetProps {
  open: boolean;
  onClose: () => void;
  editingOrder?: OrderRecord | null;
}

export function OrderFormSheet({ open, onClose, editingOrder }: OrderFormSheetProps) {
  const ctrl = useOrderFormController({ open, onClose, editingOrder });
  const { dict, fmt, canEdit, busyMessage, submitting, staged, committedOrderId } = ctrl;
  const f = dict.forms.order;
  const isBusy = Boolean(busyMessage) || submitting;

  const submitLabel = resolveOrderFormSubmitLabel({
    committedOrderId,
    draftCount: staged.drafts.length,
    isEditing: Boolean(editingOrder),
    expandedCount: ctrl.expandedItems.length,
    dict,
    fmt,
  });

  return (
    <SheetModal
      open={open}
      onClose={() => ctrl.handleFinishAndClose()}
      dismissDisabled={submitting}
      title={editingOrder ? f.editTitle : f.createTitle}
      subtitle={
        editingOrder
          ? `${ctrl.initialMerchantDisplayName} · ${editingOrder.order_number}`
          : f.createSub
      }
      footer={
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            disabled={submitting}
            onClick={() => ctrl.handleFinishAndClose()}
            className="rounded-xl px-4 py-2.5 text-[15px] font-medium text-[#6E6E73] hover:bg-black/[0.05] disabled:opacity-40"
          >
            {committedOrderId ? dict.attachments.doneSkipAttachments : dict.app.cancel}
          </button>
          <button
            type="submit"
            form="order-form"
            disabled={
              !canEdit ||
              (!committedOrderId && !ctrl.merchant.trim()) ||
              isBusy ||
              staged.hasCompressingDrafts
            }
            className="flex-1 rounded-xl bg-[#007AFF] px-5 py-2.5 text-[15px] font-semibold text-white shadow-sm transition hover:bg-[#0066D6] disabled:opacity-40 sm:flex-none"
          >
            {submitLabel}
          </button>
        </div>
      }
    >
      <form id="order-form" onSubmit={ctrl.handleSubmit} className="space-y-5">
        <fieldset
          disabled={Boolean(committedOrderId)}
          className={committedOrderId ? 'space-y-5 opacity-60' : 'space-y-5'}
        >
          <OrderBasicAndPolicySections
            canEdit={canEdit}
            merchant={ctrl.merchant}
            merchantId={ctrl.merchantId}
            merchantCandidates={ctrl.merchantCandidates}
            onMerchantChange={ctrl.handleMerchantChange}
            selectedMerchantName={ctrl.selectedMerchantName}
            effectiveReturnPolicySource={ctrl.effectiveReturnPolicySource}
            title={ctrl.title}
            onTitleChange={ctrl.setTitle}
            autoGeneratedTitle={ctrl.autoGeneratedTitle}
            orderNumber={ctrl.orderNumber}
            onOrderNumberChange={ctrl.setOrderNumber}
            orderDate={ctrl.orderDate}
            onOrderDateChange={ctrl.setOrderDate}
            totalAmount={ctrl.totalAmount}
            onTotalAmountChange={ctrl.setTotalAmount}
            card={ctrl.card}
            paymentCardId={ctrl.paymentCardId}
            cardCandidates={ctrl.cardCandidates}
            onCardChange={({ name, entityId }) => {
              ctrl.setCard(name);
              ctrl.setPaymentCardId(entityId);
            }}
            returnWindowDays={ctrl.returnWindowDays}
            onReturnWindowDaysChange={ctrl.setReturnWindowDays}
            returnWindowAnchor={ctrl.returnWindowAnchor}
            onReturnWindowAnchorChange={ctrl.setReturnWindowAnchor}
            returnDeadline={ctrl.returnDeadline}
            onReturnDeadlineChange={ctrl.setReturnDeadline}
            canResetReturnPolicy={ctrl.canResetReturnPolicy}
            onResetReturnPolicy={ctrl.handleResetReturnPolicy}
            previewWindowDates={ctrl.previewWindowDates}
          />

          {!editingOrder && (
            <OrderMatrixItemsSection
              groups={ctrl.groups}
              expandedItems={ctrl.expandedItems}
              busyMessage={busyMessage}
              onAddGroup={() => ctrl.setGroups((prev) => [...prev, emptyDraftItemGroup()])}
              onRemoveGroup={(key) => ctrl.setGroups((prev) => prev.filter((x) => x.key !== key))}
              onUpdateGroup={ctrl.updateGroup}
              onUploadItemImage={ctrl.uploadItemImage}
            />
          )}
        </fieldset>

        {!editingOrder && (
          <section>
            <ContextualAttachmentDropzone
              active={open}
              controller={staged}
              primaryTag="order_screenshot"
              allowPdf
              disabled={!canEdit || isBusy}
              testId="order-form-attachments"
            />
          </section>
        )}

        <OrderNotesAndOverrideSection
          isEditing={Boolean(editingOrder)}
          disabled={Boolean(committedOrderId)}
          statusOverride={ctrl.statusOverride}
          onStatusOverrideChange={ctrl.setStatusOverride}
          notes={ctrl.notes}
          onNotesChange={ctrl.setNotes}
          labels={f}
        />
      </form>
    </SheetModal>
  );
}
