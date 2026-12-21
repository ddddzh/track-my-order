import type { FocusEvent, KeyboardEvent, ReactNode, RefObject } from 'react';
import { Archive, ChevronDown, Lock, X } from 'lucide-react';
import type { EntityCandidate, EntityType } from '../../types/domain';
import type { TranslationDict } from '../../i18n/en';
import {
  EntityTypeIcon,
  MetadataComboboxDropdown,
  MetadataComboboxQuickPicks,
} from './combobox/MetadataComboboxDropdown';
import {
  applyManualCarrierChange,
  applyTrackingCarrierAutoDetect,
  computeInitialCarrierState,
  computeMetadataComboboxState,
  shouldCloseComboboxOnBlur,
  type CarrierFieldState,
  type MetadataComboboxValue,
} from './combobox/metadataComboboxLogic';
import { useMetadataComboboxController } from './combobox/useMetadataComboboxController';

export {
  applyManualCarrierChange,
  applyTrackingCarrierAutoDetect,
  computeInitialCarrierState,
  computeMetadataComboboxState,
  EntityTypeIcon,
  shouldCloseComboboxOnBlur,
  type CarrierFieldState,
};

function MetadataComboboxLabelHeader({
  fieldId,
  label,
  labelTrailing,
}: {
  fieldId: string;
  label?: string;
  labelTrailing?: ReactNode;
}) {
  if (!label && !labelTrailing) return null;
  return (
    <div className="mb-1.5 flex items-center justify-between gap-2">
      {label ? (
        <label htmlFor={fieldId} className="block text-[12px] font-medium text-[#8E8E93]">
          {label}
        </label>
      ) : (
        <span />
      )}
      {labelTrailing && <div className="shrink-0">{labelTrailing}</div>}
    </div>
  );
}

interface MetadataComboboxTrailingControlsProps {
  dict: TranslationDict;
  isLocked: boolean;
  isOpen: boolean;
  isStagedNew: boolean;
  isCurrentlyLinkedArchived: boolean;
  hasClearableValue: boolean;
  resolvedPlaceholder: string;
  toggleRef: RefObject<HTMLButtonElement>;
  onClear: () => void;
  onToggleOpen: () => void;
  onBlur: (e: FocusEvent<HTMLElement>) => void;
}

function MetadataComboboxTrailingControls({
  dict,
  isLocked,
  isOpen,
  isStagedNew,
  isCurrentlyLinkedArchived,
  hasClearableValue,
  resolvedPlaceholder,
  toggleRef,
  onClear,
  onToggleOpen,
  onBlur,
}: MetadataComboboxTrailingControlsProps) {
  if (isLocked) {
    return (
      <span
        data-combobox-locked-label="true"
        className="shrink-0 rounded-full bg-black/[0.05] px-2 py-0.5 text-[11px] font-medium text-[#6E6E73]"
      >
        {dict.entities.combobox.readOnlyLocked}
      </span>
    );
  }

  return (
    <>
      {isStagedNew && (
        <span
          data-combobox-staged-badge="true"
          className="shrink-0 rounded-full bg-[#DBEAFE] px-2 py-0.5 text-[11px] font-semibold text-[#1D4ED8]"
        >
          {dict.entities.combobox.stagedNewBadge}
        </span>
      )}

      {isCurrentlyLinkedArchived && (
        <span
          data-combobox-archived-linked-badge="true"
          className="shrink-0 rounded-full bg-[#F2F3F6] px-2 py-0.5 text-[11px] font-medium text-[#71717A]"
        >
          {dict.status.order.archived}
        </span>
      )}

      {hasClearableValue && (
        <button
          type="button"
          data-combobox-clear="true"
          aria-label={dict.entities.combobox.clearSelection}
          onMouseDown={(e) => e.preventDefault()}
          onClick={onClear}
          className="-mr-1 inline-flex min-h-[40px] min-w-[36px] shrink-0 items-center justify-center rounded-lg text-[#8E8E93] transition hover:text-[#1C1C1E]"
        >
          <X className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden="true" />
        </button>
      )}

      <button
        ref={toggleRef}
        type="button"
        tabIndex={-1}
        data-combobox-toggle="true"
        aria-label={isOpen ? dict.app.close : resolvedPlaceholder}
        onMouseDown={(e) => e.preventDefault()}
        onBlur={onBlur}
        onClick={onToggleOpen}
        className="-mr-1.5 inline-flex min-h-[40px] min-w-[32px] shrink-0 items-center justify-center rounded-lg text-[#8E8E93] transition hover:text-[#1C1C1E]"
      >
        <ChevronDown
          className={`h-4 w-4 transition-transform ${isOpen ? 'rotate-180' : ''}`}
          strokeWidth={2}
          aria-hidden="true"
        />
      </button>
    </>
  );
}

interface MetadataComboboxInputBoxProps {
  entityType: EntityType;
  fieldId: string;
  listboxId: string;
  inputRef: RefObject<HTMLInputElement>;
  toggleRef: RefObject<HTMLButtonElement>;
  dict: TranslationDict;
  isLocked: boolean;
  isOpen: boolean;
  required: boolean;
  displayedInputValue: string;
  resolvedPlaceholder: string;
  computedAriaLabel?: string;
  activeOptionId?: string;
  isStagedNew: boolean;
  isCurrentlyLinkedArchived: boolean;
  hasClearableValue: boolean;
  onFocus: () => void;
  onBlur: (e: FocusEvent<HTMLElement>) => void;
  onInputChange: (val: string) => void;
  onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => void;
  onClear: () => void;
  onToggleOpen: () => void;
}

function MetadataComboboxInputBox({
  entityType,
  fieldId,
  listboxId,
  inputRef,
  toggleRef,
  dict,
  isLocked,
  isOpen,
  required,
  displayedInputValue,
  resolvedPlaceholder,
  computedAriaLabel,
  activeOptionId,
  isStagedNew,
  isCurrentlyLinkedArchived,
  hasClearableValue,
  onFocus,
  onBlur,
  onInputChange,
  onKeyDown,
  onClear,
  onToggleOpen,
}: MetadataComboboxInputBoxProps) {
  const inputBoxClass = isLocked
    ? 'cursor-not-allowed border-black/[0.06] bg-[#F2F2F7]/90 text-[#8E8E93]'
    : isOpen
      ? 'border-[#007AFF]/50 bg-white ring-2 ring-[#007AFF]/20'
      : 'border-black/[0.08] bg-[#F2F2F7]/60 hover:border-black/[0.14]';
  const expanded = isOpen && !isLocked;

  return (
    <div
      className={`flex min-h-[40px] w-full items-center gap-2 rounded-[10px] border px-2.5 transition ${inputBoxClass}`}
    >
      {isLocked ? (
        <Lock
          data-combobox-lock-icon="true"
          className="h-4 w-4 shrink-0 text-[#8E8E93]"
          strokeWidth={1.85}
          aria-hidden="true"
        />
      ) : (
        <EntityTypeIcon entityType={entityType} className="h-4 w-4 shrink-0 text-[#8E8E93]" />
      )}

      <input
        ref={inputRef}
        id={fieldId}
        type="text"
        role="combobox"
        autoComplete="off"
        required={required}
        disabled={isLocked}
        readOnly={isLocked}
        value={displayedInputValue}
        placeholder={resolvedPlaceholder}
        aria-label={computedAriaLabel}
        aria-expanded={expanded}
        aria-autocomplete="list"
        aria-controls={expanded ? listboxId : undefined}
        aria-activedescendant={activeOptionId}
        onFocus={onFocus}
        onBlur={onBlur}
        onChange={(e) => onInputChange(e.target.value)}
        onKeyDown={onKeyDown}
        className="min-w-0 flex-1 bg-transparent py-1.5 text-[#1C1C1E] placeholder:text-[#AEAEB2] focus:outline-none disabled:cursor-not-allowed disabled:text-[#8E8E93]"
      />

      <MetadataComboboxTrailingControls
        dict={dict}
        isLocked={isLocked}
        isOpen={isOpen}
        isStagedNew={isStagedNew}
        isCurrentlyLinkedArchived={isCurrentlyLinkedArchived}
        hasClearableValue={hasClearableValue}
        resolvedPlaceholder={resolvedPlaceholder}
        toggleRef={toggleRef}
        onClear={onClear}
        onToggleOpen={onToggleOpen}
        onBlur={onBlur}
      />
    </div>
  );
}

interface MetadataComboboxProps {
  entityType: EntityType;
  value: string;
  entityId?: string;
  onChange: (next: MetadataComboboxValue) => void;
  candidates?: readonly EntityCandidate[];
  allowCreate?: boolean;
  label?: string;
  labelTrailing?: ReactNode;
  inputId?: string;
  ariaLabel?: string;
  placeholder?: string;
  required?: boolean;
  disabled?: boolean;
  readOnly?: boolean;
  defaultOpen?: boolean;
  testId?: string;
  className?: string;
}

export function MetadataCombobox({
  entityType,
  value,
  entityId = '',
  onChange,
  candidates: explicitCandidates,
  allowCreate = true,
  label,
  labelTrailing,
  inputId,
  ariaLabel,
  placeholder,
  required = false,
  disabled,
  readOnly,
  defaultOpen = false,
  testId,
  className = '',
}: MetadataComboboxProps) {
  const ctrl = useMetadataComboboxController({
    entityType,
    value,
    entityId,
    onChange,
    explicitCandidates,
    allowCreate,
    inputId,
    placeholder,
    disabled,
    readOnly,
    defaultOpen,
  });

  const showArchivedInlineNotice =
    !ctrl.isOpen &&
    !ctrl.isLocked &&
    allowCreate &&
    Boolean(ctrl.state.exactArchivedMatch) &&
    !ctrl.isCurrentlyLinkedArchived;

  return (
    <div
      ref={ctrl.containerRef}
      data-testid={testId ?? `metadata-combobox-${entityType}`}
      data-combobox-entity-type={entityType}
      data-combobox-locked={ctrl.isLocked ? 'true' : 'false'}
      className={`relative ${ctrl.isOpen ? 'z-30' : ''} ${className}`}
    >
      <MetadataComboboxLabelHeader
        fieldId={ctrl.fieldId}
        label={label}
        labelTrailing={labelTrailing}
      />

      <MetadataComboboxInputBox
        entityType={entityType}
        fieldId={ctrl.fieldId}
        listboxId={ctrl.listboxId}
        inputRef={ctrl.inputRef}
        toggleRef={ctrl.toggleRef}
        dict={ctrl.dict}
        isLocked={ctrl.isLocked}
        isOpen={ctrl.isOpen}
        required={required}
        displayedInputValue={ctrl.displayedInputValue}
        resolvedPlaceholder={ctrl.resolvedPlaceholder}
        computedAriaLabel={ariaLabel ?? (label ? undefined : ctrl.typeSingular)}
        activeOptionId={ctrl.activeOptionId}
        isStagedNew={ctrl.state.isStagedNew}
        isCurrentlyLinkedArchived={ctrl.isCurrentlyLinkedArchived}
        hasClearableValue={ctrl.displayedInputValue.length > 0 || entityId.length > 0}
        onFocus={ctrl.handleInputFocus}
        onBlur={ctrl.handleComboboxBlur}
        onInputChange={ctrl.handleInputChange}
        onKeyDown={ctrl.handleKeyDown}
        onClear={ctrl.handleClear}
        onToggleOpen={ctrl.handleToggleOpen}
      />

      {showArchivedInlineNotice && (
        <div
          data-combobox-archived-inline="true"
          className="mt-1.5 flex items-center gap-1.5 rounded-xl bg-[#FEF3C7] px-2.5 py-1.5 text-[12px] text-[#92400E]"
        >
          <Archive
            className="h-3.5 w-3.5 shrink-0 text-[#D97706]"
            strokeWidth={2}
            aria-hidden="true"
          />
          <span>{ctrl.archivedHintText}</span>
        </div>
      )}

      {ctrl.isOpen && !ctrl.isLocked && (
        <MetadataComboboxDropdown
          listboxRef={ctrl.listboxRef}
          listboxId={ctrl.listboxId}
          entityType={entityType}
          state={ctrl.state}
          activeIndex={ctrl.activeIndex}
          isCurrentlyLinkedArchived={ctrl.isCurrentlyLinkedArchived}
          archivedHintText={ctrl.archivedHintText}
          savedWithFormHint={ctrl.savedWithFormHint}
          typePlural={ctrl.typePlural}
          isCandidateSelected={ctrl.isCandidateSelected}
          onSelectCandidate={ctrl.selectCandidate}
          onStageCreateCurrent={ctrl.stageCreateCurrent}
          onBlur={ctrl.handleComboboxBlur}
          onKeyDown={ctrl.handleListboxKeyDown}
        />
      )}

      {!ctrl.isLocked && (
        <MetadataComboboxQuickPicks
          frequentPrefix={ctrl.frequentPrefix}
          topQuickPicks={ctrl.state.topQuickPicks}
          isCandidateSelected={ctrl.isCandidateSelected}
          onSelectCandidate={ctrl.selectCandidate}
        />
      )}
    </div>
  );
}
