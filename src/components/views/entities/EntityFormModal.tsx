import { AlertTriangle, CreditCard } from 'lucide-react';
import type {
  EntityRecord,
  EntityReferenceBreakdown,
  EntityType,
} from '../../../types/domain';
import { sanitizeCardLastDigitsInput } from '../../../lib/google/schema';
import { useI18n } from '../../../i18n';
import { SheetModal } from '../../ui/SheetModal';
import {
  computeDraftEffectiveName,
  isEntityFormDraftValid,
  resolveModalFormEntityType,
  type EntityFormDraft,
  type EntityModalState,
  type MerchantPolicyMode,
} from './entitiesManagerHelpers';

const MERCHANT_POLICY_PRESET_DAYS = [14, 30, 45, 60, 90, 365] as const;

function EntityNameConflictBanner({ conflictEntity }: { conflictEntity: EntityRecord }) {
  const { dict, fmt } = useI18n();
  const message =
    conflictEntity.status === 'archived'
      ? fmt(dict.entities.combobox.archivedMatchNote, { name: conflictEntity.name })
      : fmt(dict.entities.duplicateActiveError, { name: conflictEntity.name });

  return (
    <div
      data-entity-conflict-banner="true"
      className="flex items-center gap-2 rounded-xl bg-[#FEF3C7] px-3 py-2 text-[12px] text-[#92400E]"
    >
      <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[#D97706]" aria-hidden="true" />
      <span>{message}</span>
    </div>
  );
}

function MerchantDefaultPolicyFields({
  draft,
  onChangeDraft,
}: {
  draft: EntityFormDraft;
  onChangeDraft: (patch: Partial<EntityFormDraft>) => void;
}) {
  const { dict } = useI18n();
  const pDict = dict.entities.merchantPolicy;
  const fOrder = dict.forms.order;

  const modes: ReadonlyArray<{ id: MerchantPolicyMode; label: string }> = [
    { id: 'default', label: pDict.modeDefault },
    { id: 'custom', label: pDict.modeCustom },
    { id: 'none', label: pDict.modeNone },
  ];

  return (
    <div className="space-y-2.5" data-merchant-policy-section="true">
      <div className="px-1 text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
        {pDict.sectionLabel}
      </div>
      <div className="ios-card space-y-3 p-3.5">
        <div className="grid grid-cols-3 rounded-[10px] bg-[#E5E5EA]/70 p-0.5 text-[12px] font-medium">
          {modes.map((opt) => (
            <button
              key={opt.id}
              type="button"
              data-merchant-policy-mode={opt.id}
              onClick={() => onChangeDraft({ policyMode: opt.id })}
              className={`rounded-[8px] px-2 py-1.5 transition ${
                draft.policyMode === opt.id
                  ? 'bg-white font-semibold text-[#1C1C1E] shadow-sm'
                  : 'text-[#6E6E73]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        {draft.policyMode === 'default' && (
          <p className="text-[12px] leading-relaxed text-[#6E6E73]">{pDict.defaultHint}</p>
        )}

        {draft.policyMode === 'none' && (
          <p className="text-[12px] leading-relaxed text-[#6E6E73]">{pDict.noneHint}</p>
        )}

        {draft.policyMode === 'custom' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <div className="flex items-center gap-1.5 rounded-xl bg-[#F2F2F7] px-3 py-1.5">
                <input
                  type="number"
                  min={1}
                  max={365}
                  data-merchant-policy-days-input="true"
                  value={draft.customPolicyDays}
                  onChange={(e) => onChangeDraft({ customPolicyDays: e.target.value })}
                  className="w-12 bg-transparent text-center font-semibold tabular-nums text-[#1C1C1E] focus:outline-none"
                />
                <span className="text-[13px] text-[#6E6E73]">{fOrder.daysUnit}</span>
              </div>
              {MERCHANT_POLICY_PRESET_DAYS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  data-merchant-policy-preset={preset}
                  onClick={() => onChangeDraft({ customPolicyDays: String(preset) })}
                  className={`rounded-full px-2.5 py-1 text-[12px] font-medium transition ${
                    draft.customPolicyDays === String(preset)
                      ? 'bg-[#007AFF] text-white'
                      : 'bg-[#F2F2F7] text-[#3A3A3C] hover:bg-[#E5E5EA]'
                  }`}
                >
                  {preset}d
                </button>
              ))}
            </div>

            <div className="grid grid-cols-3 rounded-[10px] bg-[#E5E5EA]/70 p-0.5 text-[12px] font-medium">
              {(
                [
                  { id: 'order', label: fOrder.anchorOrderBtn },
                  { id: 'shipment', label: fOrder.anchorShipBtn },
                  { id: 'delivery', label: fOrder.anchorDeliverBtn },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  data-merchant-policy-anchor={opt.id}
                  onClick={() => onChangeDraft({ customPolicyAnchor: opt.id })}
                  className={`rounded-[8px] py-1.5 transition ${
                    draft.customPolicyAnchor === opt.id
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
      </div>
      <p className="px-1 text-[11.5px] leading-relaxed text-[#8E8E93]">
        {pDict.futureOrdersFootnote}
      </p>
    </div>
  );
}

function PaymentCardConfigurationFields({
  draft,
  onChangeDraft,
}: {
  draft: EntityFormDraft;
  onChangeDraft: (patch: Partial<EntityFormDraft>) => void;
}) {
  const { dict } = useI18n();
  const cDict = dict.entities.cardConfig;
  const previewName = computeDraftEffectiveName('payment_card', draft);
  const hasIdentity = Boolean(draft.cardIssuer.trim() || draft.cardProduct.trim());

  return (
    <div className="space-y-3" data-card-config-section="true">
      <div className="ios-card divide-y divide-black/[0.06] overflow-hidden">
        <div className="grid grid-cols-1 divide-y divide-black/[0.06] sm:grid-cols-2 sm:divide-x sm:divide-y-0">
          <div className="p-3.5">
            <label className="block text-[12px] font-medium text-[#8E8E93]">
              {cDict.issuerLabel}
            </label>
            <input
              type="text"
              autoFocus
              data-card-issuer-input="true"
              value={draft.cardIssuer}
              onChange={(e) => onChangeDraft({ cardIssuer: e.target.value })}
              placeholder={cDict.issuerPlaceholder}
              className="mt-1 w-full bg-transparent text-[#1C1C1E] placeholder:text-[#AEAEB2] focus:outline-none"
            />
          </div>
          <div className="p-3.5">
            <label className="block text-[12px] font-medium text-[#8E8E93]">
              {cDict.productLabel}
            </label>
            <input
              type="text"
              data-card-product-input="true"
              value={draft.cardProduct}
              onChange={(e) => onChangeDraft({ cardProduct: e.target.value })}
              placeholder={cDict.productPlaceholder}
              className="mt-1 w-full bg-transparent text-[#1C1C1E] placeholder:text-[#AEAEB2] focus:outline-none"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 divide-y divide-black/[0.06] sm:grid-cols-2 sm:divide-x sm:divide-y-0">
          <div className="p-3.5">
            <label className="block text-[12px] font-medium text-[#8E8E93]">
              {cDict.lastDigitsLabel}
            </label>
            <input
              type="text"
              inputMode="numeric"
              maxLength={5}
              data-card-digits-input="true"
              value={draft.cardLastDigits}
              onChange={(e) =>
                onChangeDraft({
                  cardLastDigits: sanitizeCardLastDigitsInput(e.target.value),
                })
              }
              placeholder={cDict.lastDigitsPlaceholder}
              className="mt-1 w-full bg-transparent font-mono tabular-nums text-[#1C1C1E] placeholder:text-[#AEAEB2] focus:outline-none"
            />
          </div>
          <div className="p-3.5">
            <label className="block text-[12px] font-medium text-[#8E8E93]">
              {cDict.holderLabel}
            </label>
            <input
              type="text"
              data-card-holder-input="true"
              value={draft.cardHolder}
              onChange={(e) => onChangeDraft({ cardHolder: e.target.value })}
              placeholder={cDict.holderPlaceholder}
              className="mt-1 w-full bg-transparent text-[#1C1C1E] placeholder:text-[#AEAEB2] focus:outline-none"
            />
          </div>
        </div>

        <div className="p-3.5">
          <label className="block text-[12px] font-medium text-[#8E8E93]">
            {cDict.noteLabel}
          </label>
          <textarea
            rows={2}
            data-entity-notes-input="true"
            value={draft.notes}
            onChange={(e) => onChangeDraft({ notes: e.target.value })}
            placeholder={cDict.notePlaceholder}
            className="mt-1 w-full resize-none bg-transparent text-[#1C1C1E] placeholder:text-[#AEAEB2] focus:outline-none"
          />
        </div>
      </div>

      <div
        data-card-display-preview="true"
        className="flex items-center gap-2 rounded-xl bg-[#F2F2F7] px-3.5 py-2.5 text-[12.5px]"
      >
        <CreditCard className="h-4 w-4 shrink-0 text-[#007AFF]" aria-hidden="true" />
        <span className="shrink-0 font-medium text-[#6E6E73]">{cDict.previewLabel}</span>
        {hasIdentity && previewName ? (
          <span className="truncate font-semibold text-[#1C1C1E]">{previewName}</span>
        ) : (
          <span className="truncate text-[#8E8E93]">{cDict.identityRequiredHint}</span>
        )}
      </div>
    </div>
  );
}

function resolveEntityFormModalMeta(params: {
  modal: EntityModalState | null;
  draft: EntityFormDraft;
  refCounts: Record<string, EntityReferenceBreakdown>;
  categorySingularLabels: Record<EntityType, string>;
  addTitleTemplate: string;
  editTitleTemplate: string;
  fmt: (template: string, vars?: Record<string, string | number>) => string;
}): {
  entityType: EntityType | null;
  isOpen: boolean;
  mode: 'add' | 'edit';
  formId: string;
  title: string;
  subtitle: string | undefined;
  isValid: boolean;
  linkedCount: number;
} {
  const { modal, draft, refCounts, categorySingularLabels, addTitleTemplate, editTitleTemplate, fmt } =
    params;
  const entityType = resolveModalFormEntityType(modal);
  const isValid = entityType ? isEntityFormDraftValid(entityType, draft) : false;

  if (modal?.kind === 'add') {
    return {
      entityType,
      isOpen: true,
      mode: 'add',
      formId: 'entity-add-form',
      title: fmt(addTitleTemplate, { type: categorySingularLabels[modal.entityType] }),
      subtitle: undefined,
      isValid,
      linkedCount: 0,
    };
  }
  if (modal?.kind === 'edit') {
    return {
      entityType,
      isOpen: true,
      mode: 'edit',
      formId: 'entity-edit-form',
      title: fmt(editTitleTemplate, { type: categorySingularLabels[modal.entity.entity_type] }),
      subtitle: modal.entity.name,
      isValid,
      linkedCount: refCounts[modal.entity.entity_id]?.total ?? 0,
    };
  }
  return {
    entityType: null,
    isOpen: false,
    mode: 'add',
    formId: 'entity-add-form',
    title: '',
    subtitle: undefined,
    isValid: false,
    linkedCount: 0,
  };
}

export function EntityFormModal({
  modal,
  draft,
  onChangeDraft,
  modalConflictEntity,
  refCounts,
  categorySingularLabels,
  isBusy,
  onClose,
  onSubmit,
}: {
  modal: EntityModalState | null;
  draft: EntityFormDraft;
  onChangeDraft: (patch: Partial<EntityFormDraft>) => void;
  modalConflictEntity: EntityRecord | null;
  refCounts: Record<string, EntityReferenceBreakdown>;
  categorySingularLabels: Record<EntityType, string>;
  isBusy: boolean;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
}) {
  const { dict, fmt } = useI18n();
  const eDict = dict.entities;
  const meta = resolveEntityFormModalMeta({
    modal,
    draft,
    refCounts,
    categorySingularLabels,
    addTitleTemplate: eDict.addTitle,
    editTitleTemplate: eDict.editTitle,
    fmt,
  });
  const submitDisabled = !meta.isValid || Boolean(modalConflictEntity) || isBusy;

  return (
    <SheetModal
      open={meta.isOpen}
      onClose={onClose}
      title={meta.title}
      subtitle={meta.subtitle}
      footer={
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl px-4 py-2.5 text-[14px] font-medium text-[#6E6E73]"
          >
            {dict.app.cancel}
          </button>
          <button
            type="submit"
            form={meta.formId}
            disabled={submitDisabled}
            className="rounded-xl bg-[#007AFF] px-5 py-2.5 text-[14px] font-semibold text-white shadow-sm disabled:opacity-40"
          >
            {meta.mode === 'add' ? dict.app.save : dict.app.saveChanges}
          </button>
        </div>
      }
    >
      {meta.isOpen && meta.entityType && (
        <form id={meta.formId} data-entity-modal={meta.mode} onSubmit={onSubmit} className="space-y-4">
          {meta.mode === 'edit' && meta.linkedCount > 0 && (
            <p className="px-1 text-[13px] text-[#6E6E73]">
              {fmt(eDict.editPropagateDesc, { count: meta.linkedCount })}
            </p>
          )}

          {meta.entityType === 'payment_card' ? (
            <PaymentCardConfigurationFields draft={draft} onChangeDraft={onChangeDraft} />
          ) : (
            <>
              <div className="ios-card divide-y divide-black/[0.06] overflow-hidden">
                <div className="p-3.5">
                  <label className="block text-[12px] font-medium text-[#8E8E93]">
                    {fmt(eDict.nameLabel, { type: categorySingularLabels[meta.entityType] })}
                  </label>
                  <input
                    type="text"
                    autoFocus
                    required
                    data-entity-name-input="true"
                    value={draft.name}
                    onChange={(e) => onChangeDraft({ name: e.target.value })}
                    placeholder={fmt(eDict.addPlaceholder, {
                      type: categorySingularLabels[meta.entityType],
                    })}
                    className="mt-1.5 w-full bg-transparent text-[#1C1C1E] placeholder:text-[#AEAEB2] focus:outline-none"
                  />
                </div>
                <div className="p-3.5">
                  <label className="block text-[12px] font-medium text-[#8E8E93]">
                    {eDict.notesLabel}
                  </label>
                  <textarea
                    rows={2}
                    data-entity-notes-input="true"
                    value={draft.notes}
                    onChange={(e) => onChangeDraft({ notes: e.target.value })}
                    placeholder={eDict.notesPlaceholder}
                    className="mt-1 w-full resize-none bg-transparent text-[#1C1C1E] placeholder:text-[#AEAEB2] focus:outline-none"
                  />
                </div>
              </div>

              {meta.entityType === 'merchant' && (
                <MerchantDefaultPolicyFields draft={draft} onChangeDraft={onChangeDraft} />
              )}
            </>
          )}

          {modalConflictEntity && <EntityNameConflictBanner conflictEntity={modalConflictEntity} />}
        </form>
      )}
    </SheetModal>
  );
}
