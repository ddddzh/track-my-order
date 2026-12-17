import type { ReactNode } from 'react';
import { Archive, ChevronDown, Lock, X } from 'lucide-react';
import type { EntityCandidate, EntityType } from '../../types/domain';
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
  const {
    dict,
    fieldId,
    listboxId,
    containerRef,
    inputRef,
    listboxRef,
    toggleRef,
    isLocked,
    isOpen,
    activeIndex,
    displayedInputValue,
    state,
    typeSingular,
    typePlural,
    resolvedPlaceholder,
    frequentPrefix,
    savedWithFormHint,
    activeOptionId,
    isCurrentlyLinkedArchived,
    archivedHintText,
    isCandidateSelected,
    selectCandidate,
    stageCreateCurrent,
    handleInputFocus,
    handleInputChange,
    handleClear,
    handleToggleOpen,
    handleKeyDown,
    handleComboboxBlur,
    handleListboxKeyDown,
  } = ctrl;

  const inputBoxClass = isLocked
    ? 'cursor-not-allowed border-black/[0.06] bg-[#F2F2F7]/90 text-[#8E8E93]'
    : isOpen
      ? 'border-[#007AFF]/50 bg-white ring-2 ring-[#007AFF]/20'
      : 'border-black/[0.08] bg-[#F2F2F7]/60 hover:border-black/[0.14]';

  return (
    <div
      ref={containerRef}
      data-testid={testId ?? `metadata-combobox-${entityType}`}
      data-combobox-entity-type={entityType}
      data-combobox-locked={isLocked ? 'true' : 'false'}
      className={`relative ${isOpen ? 'z-30' : ''} ${className}`}
    >
      {(label || labelTrailing) && (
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
      )}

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
          aria-label={ariaLabel ?? (label ? undefined : typeSingular)}
          aria-expanded={isOpen && !isLocked}
          aria-autocomplete="list"
          aria-controls={isOpen && !isLocked ? listboxId : undefined}
          aria-activedescendant={activeOptionId}
          onFocus={handleInputFocus}
          onBlur={handleComboboxBlur}
          onChange={(e) => handleInputChange(e.target.value)}
          onKeyDown={handleKeyDown}
          className="min-w-0 flex-1 bg-transparent py-1.5 text-[#1C1C1E] placeholder:text-[#AEAEB2] focus:outline-none disabled:cursor-not-allowed disabled:text-[#8E8E93]"
        />

        {state.isStagedNew && !isLocked && (
          <span
            data-combobox-staged-badge="true"
            className="shrink-0 rounded-full bg-[#DBEAFE] px-2 py-0.5 text-[11px] font-semibold text-[#1D4ED8]"
          >
            {dict.entities.combobox.stagedNewBadge}
          </span>
        )}

        {isCurrentlyLinkedArchived && !isLocked && (
          <span
            data-combobox-archived-linked-badge="true"
            className="shrink-0 rounded-full bg-[#F2F3F6] px-2 py-0.5 text-[11px] font-medium text-[#71717A]"
          >
            {dict.status.order.archived}
          </span>
        )}

        {isLocked && (
          <span
            data-combobox-locked-label="true"
            className="shrink-0 rounded-full bg-black/[0.05] px-2 py-0.5 text-[11px] font-medium text-[#6E6E73]"
          >
            {dict.entities.combobox.readOnlyLocked}
          </span>
        )}

        {!isLocked && (displayedInputValue.length > 0 || entityId.length > 0) && (
          <button
            type="button"
            data-combobox-clear="true"
            aria-label={dict.entities.combobox.clearSelection}
            onMouseDown={(e) => e.preventDefault()}
            onClick={handleClear}
            className="-mr-1 inline-flex min-h-[40px] min-w-[36px] shrink-0 items-center justify-center rounded-lg text-[#8E8E93] transition hover:text-[#1C1C1E]"
          >
            <X className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden="true" />
          </button>
        )}

        {!isLocked && (
          <button
            ref={toggleRef}
            type="button"
            tabIndex={-1}
            data-combobox-toggle="true"
            aria-label={isOpen ? dict.app.close : resolvedPlaceholder}
            onMouseDown={(e) => e.preventDefault()}
            onBlur={handleComboboxBlur}
            onClick={handleToggleOpen}
            className="-mr-1.5 inline-flex min-h-[40px] min-w-[32px] shrink-0 items-center justify-center rounded-lg text-[#8E8E93] transition hover:text-[#1C1C1E]"
          >
            <ChevronDown
              className={`h-4 w-4 transition-transform ${isOpen ? 'rotate-180' : ''}`}
              strokeWidth={2}
              aria-hidden="true"
            />
          </button>
        )}
      </div>

      {!isOpen && !isLocked && allowCreate && state.exactArchivedMatch && !isCurrentlyLinkedArchived && (
        <div
          data-combobox-archived-inline="true"
          className="mt-1.5 flex items-center gap-1.5 rounded-xl bg-[#FEF3C7] px-2.5 py-1.5 text-[12px] text-[#92400E]"
        >
          <Archive className="h-3.5 w-3.5 shrink-0 text-[#D97706]" strokeWidth={2} aria-hidden="true" />
          <span>{archivedHintText}</span>
        </div>
      )}

      {isOpen && !isLocked && (
        <MetadataComboboxDropdown
          listboxRef={listboxRef}
          listboxId={listboxId}
          entityType={entityType}
          state={state}
          activeIndex={activeIndex}
          isCurrentlyLinkedArchived={isCurrentlyLinkedArchived}
          archivedHintText={archivedHintText}
          savedWithFormHint={savedWithFormHint}
          typePlural={typePlural}
          isCandidateSelected={isCandidateSelected}
          onSelectCandidate={selectCandidate}
          onStageCreateCurrent={stageCreateCurrent}
          onBlur={handleComboboxBlur}
          onKeyDown={handleListboxKeyDown}
        />
      )}

      {!isLocked && (
        <MetadataComboboxQuickPicks
          frequentPrefix={frequentPrefix}
          topQuickPicks={state.topQuickPicks}
          isCandidateSelected={isCandidateSelected}
          onSelectCandidate={selectCandidate}
        />
      )}
    </div>
  );
}
