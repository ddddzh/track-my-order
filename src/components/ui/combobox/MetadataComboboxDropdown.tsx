import type { FocusEvent, KeyboardEvent, MutableRefObject } from 'react';
import { Archive, Check, CreditCard, Store, Truck } from 'lucide-react';
import type { EntityCandidate, EntityType } from '../../../types/domain';
import { useI18n } from '../../../i18n';
import type { MetadataComboboxState } from './metadataComboboxLogic';

export function EntityTypeIcon({
  entityType,
  className = 'h-4 w-4 shrink-0',
}: {
  entityType: EntityType;
  className?: string;
}) {
  switch (entityType) {
    case 'merchant':
      return <Store className={className} strokeWidth={1.85} aria-hidden="true" />;
    case 'carrier':
      return <Truck className={className} strokeWidth={1.85} aria-hidden="true" />;
    case 'payment_card':
      return <CreditCard className={className} strokeWidth={1.85} aria-hidden="true" />;
  }
}

interface MetadataComboboxDropdownProps {
  listboxRef: MutableRefObject<HTMLDivElement | null>;
  listboxId: string;
  entityType: EntityType;
  state: MetadataComboboxState;
  activeIndex: number;
  isCurrentlyLinkedArchived: boolean;
  archivedHintText: string;
  savedWithFormHint: string;
  typePlural: string;
  isCandidateSelected: (cand: EntityCandidate) => boolean;
  onSelectCandidate: (cand: EntityCandidate) => void;
  onStageCreateCurrent: () => void;
  onBlur: (e: FocusEvent<HTMLElement>) => void;
  onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => void;
}

export function MetadataComboboxDropdown({
  listboxRef,
  listboxId,
  entityType,
  state,
  activeIndex,
  isCurrentlyLinkedArchived,
  archivedHintText,
  savedWithFormHint,
  typePlural,
  isCandidateSelected,
  onSelectCandidate,
  onStageCreateCurrent,
  onBlur,
  onKeyDown,
}: MetadataComboboxDropdownProps) {
  const { dict, fmt } = useI18n();

  return (
    <div
      ref={listboxRef}
      id={listboxId}
      role="listbox"
      data-combobox-dropdown="true"
      onBlur={onBlur}
      onKeyDown={onKeyDown}
      className="absolute left-0 right-0 top-full z-40 mt-1.5 max-h-64 overflow-y-auto rounded-2xl bg-white p-1.5 shadow-xl ring-1 ring-black/[0.08]"
    >
      {state.filteredCandidates.map((cand, idx) => {
        const selected = isCandidateSelected(cand);
        const highlighted = activeIndex === idx;
        return (
          <button
            key={cand.entity_id || `legacy:${cand.normalized_name}`}
            id={`${listboxId}-opt-${idx}`}
            type="button"
            role="option"
            tabIndex={-1}
            aria-selected={selected}
            data-combobox-option={cand.entity_id || cand.normalized_name}
            data-combobox-usage={cand.usageCount}
            onMouseDown={(e) => {
              // Prevent blur before click selection fires
              e.preventDefault();
            }}
            onClick={() => onSelectCandidate(cand)}
            className={`flex min-h-[40px] w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-[13px] transition ${
              highlighted
                ? 'bg-[#007AFF]/[0.09] text-[#1C1C1E]'
                : selected
                  ? 'bg-[#F2F2F7]/80 text-[#1C1C1E]'
                  : 'text-[#1C1C1E] hover:bg-[#F2F2F7]'
            }`}
          >
            <span className="flex min-w-0 items-center gap-2">
              <EntityTypeIcon
                entityType={entityType}
                className={`h-3.5 w-3.5 shrink-0 ${selected ? 'text-[#007AFF]' : 'text-[#8E8E93]'}`}
              />
              <span className={`truncate ${selected ? 'font-semibold' : 'font-medium'}`}>
                {cand.name}
              </span>
            </span>

            <span className="flex shrink-0 items-center gap-1.5">
              <span className="rounded-full bg-[#F2F3F6] px-2 py-0.5 text-[11px] font-semibold tabular-nums text-[#52525B]">
                {cand.usageCount}
              </span>
              {selected && (
                <Check
                  data-combobox-selected-check="true"
                  className="h-4 w-4 text-[#007AFF]"
                  strokeWidth={2.4}
                  aria-hidden="true"
                />
              )}
            </span>
          </button>
        );
      })}

      {state.exactArchivedMatch ? (
        <div
          data-combobox-archived-hint="true"
          data-combobox-archived-mode={isCurrentlyLinkedArchived ? 'linked' : 'typed'}
          className={`mt-1 flex items-start gap-2 rounded-xl px-3 py-2 text-[12px] ${
            isCurrentlyLinkedArchived
              ? 'bg-[#F2F3F6] text-[#52525B]'
              : 'bg-[#FEF3C7] text-[#92400E]'
          }`}
        >
          <Archive
            className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
              isCurrentlyLinkedArchived ? 'text-[#71717A]' : 'text-[#D97706]'
            }`}
            strokeWidth={2}
            aria-hidden="true"
          />
          <span>{archivedHintText}</span>
        </div>
      ) : state.canStageCreate ? (
        <button
          id={`${listboxId}-opt-${state.filteredCandidates.length}`}
          type="button"
          role="option"
          tabIndex={-1}
          aria-selected={false}
          data-combobox-create-option="true"
          onMouseDown={(e) => e.preventDefault()}
          onClick={onStageCreateCurrent}
          className={`mt-0.5 flex min-h-[40px] w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-[13px] transition ${
            activeIndex === state.filteredCandidates.length
              ? 'bg-[#007AFF]/[0.12] text-[#007AFF]'
              : 'text-[#007AFF] hover:bg-[#007AFF]/[0.07]'
          }`}
        >
          <span className="flex min-w-0 items-center gap-2 font-semibold">
            <EntityTypeIcon entityType={entityType} className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">
              {fmt(dict.entities.combobox.createOption, { name: state.trimmedQuery })}
            </span>
          </span>
          <span
            data-combobox-staged-hint="true"
            className="shrink-0 rounded-full bg-[#DBEAFE] px-2 py-0.5 text-[11px] font-medium text-[#1D4ED8]"
          >
            {savedWithFormHint}
          </span>
        </button>
      ) : state.filteredCandidates.length === 0 ? (
        <div
          data-combobox-empty="true"
          className="px-3 py-2.5 text-center text-[12px] text-[#8E8E93]"
        >
          {fmt(dict.entities.combobox.noMatches, { category: typePlural })}
        </div>
      ) : null}
    </div>
  );
}

interface MetadataComboboxQuickPicksProps {
  frequentPrefix: string;
  topQuickPicks: readonly EntityCandidate[];
  isCandidateSelected: (cand: EntityCandidate) => boolean;
  onSelectCandidate: (cand: EntityCandidate) => void;
}

export function MetadataComboboxQuickPicks({
  frequentPrefix,
  topQuickPicks,
  isCandidateSelected,
  onSelectCandidate,
}: MetadataComboboxQuickPicksProps) {
  if (topQuickPicks.length === 0) return null;

  return (
    <div
      data-combobox-quick-picks="true"
      className="mt-2 flex flex-wrap items-center gap-1.5"
    >
      <span className="text-[11px] font-medium text-[#8E8E93]">{frequentPrefix}</span>
      {topQuickPicks.map((cand) => {
        const active = isCandidateSelected(cand);
        return (
          <button
            key={cand.entity_id || `quick:${cand.normalized_name}`}
            type="button"
            data-combobox-quick-pick={cand.entity_id || cand.normalized_name}
            aria-pressed={active}
            onClick={() => onSelectCandidate(cand)}
            className={`inline-flex min-h-[40px] md:min-h-[28px] items-center gap-1 rounded-full px-2.5 py-1 text-[12px] font-medium transition ${
              active
                ? 'bg-[#007AFF] text-white'
                : 'bg-[#F2F2F7] text-[#3A3A3C] hover:bg-[#E5E5EA]'
            }`}
          >
            <span className="max-w-[160px] truncate">{cand.name}</span>
          </button>
        );
      })}
    </div>
  );
}
