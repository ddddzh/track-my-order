import { AlertTriangle, Info, Lock, Search, X } from 'lucide-react';
import type { EntityType, SchemaMigrationStatus } from '../../../types/domain';
import type { MerchantPolicyFilter } from '../../../lib/viewSessionState';
import { useI18n } from '../../../i18n';
import { EntityTypeIcon } from '../../ui/MetadataCombobox';
import {
  ENTITY_CATEGORY_ORDER,
  type EntitiesProtectionNotice,
} from './entitiesManagerHelpers';

export function EntitiesProtectionBanner({
  notice,
  isHeaderValidationFailed,
  mismatches,
}: {
  notice: EntitiesProtectionNotice | null;
  isHeaderValidationFailed: boolean;
  mismatches?: SchemaMigrationStatus['mismatches'];
}) {
  if (!notice) return null;

  return (
    <div
      data-entities-protection-banner="true"
      data-protection-tone={notice.tone}
      className={`flex items-start gap-2.5 rounded-2xl px-3.5 py-3 text-[13px] ${
        notice.tone === 'amber' ? 'bg-[#FEF3C7] text-[#92400E]' : 'bg-[#F2F3F6] text-[#52525B]'
      }`}
    >
      {notice.tone === 'amber' ? (
        <AlertTriangle
          className="mt-0.5 h-4 w-4 shrink-0 text-[#D97706]"
          strokeWidth={2}
          aria-hidden="true"
        />
      ) : (
        <Lock
          className="mt-0.5 h-4 w-4 shrink-0 text-[#71717A]"
          strokeWidth={2}
          aria-hidden="true"
        />
      )}
      <div className="min-w-0">
        <p className="font-medium leading-snug">{notice.text}</p>
        {isHeaderValidationFailed && mismatches?.length ? (
          <p className="mt-1 text-[12px] opacity-85">
            {mismatches.map((m) => `${m.tab}: ${m.reason}`).join(' · ')}
          </p>
        ) : null}
      </div>
    </div>
  );
}

export function EntityCategoryTabs({
  activeCategory,
  categoryTabLabels,
  onSelectCategory,
}: {
  activeCategory: EntityType;
  categoryTabLabels: Record<EntityType, string>;
  onSelectCategory: (category: EntityType) => void;
}) {
  const { dict } = useI18n();
  const eDict = dict.entities;

  return (
    <div
      role="tablist"
      aria-label={eDict.sectionTitle}
      data-entities-category-tabs="true"
      className="grid grid-cols-3 rounded-[12px] bg-[#E5E5EA]/75 p-1 text-[13px] font-medium"
    >
      {ENTITY_CATEGORY_ORDER.map((cat) => {
        const isSelected = activeCategory === cat;
        return (
          <button
            key={cat}
            type="button"
            role="tab"
            aria-selected={isSelected}
            data-entity-tab={cat}
            onClick={() => onSelectCategory(cat)}
            className={`flex min-h-[40px] md:min-h-[34px] items-center justify-center gap-1.5 rounded-[9px] px-2 py-1.5 transition ${
              isSelected
                ? 'bg-white font-semibold text-[#1C1C1E] shadow-sm'
                : 'text-[#6E6E73] hover:text-[#1C1C1E]'
            }`}
          >
            <EntityTypeIcon
              entityType={cat}
              className={`h-3.5 w-3.5 shrink-0 ${isSelected ? 'text-[#1C1C1E]' : 'text-[#8E8E93]'}`}
            />
            <span className="truncate">{categoryTabLabels[cat]}</span>
          </button>
        );
      })}
    </div>
  );
}

interface EntityDirectoryControlsProps {
  activeCategory: EntityType;
  fixedCategory?: EntityType;
  totalActiveCount: number;
  searchQuery: string;
  onSearchQueryChange: (next: string) => void;
  merchantPolicyFilter: MerchantPolicyFilter;
  onMerchantPolicyFilterChange: (next: MerchantPolicyFilter) => void;
}

export function EntityDirectoryControls({
  activeCategory,
  fixedCategory,
  totalActiveCount,
  searchQuery,
  onSearchQueryChange,
  merchantPolicyFilter,
  onMerchantPolicyFilterChange,
}: EntityDirectoryControlsProps) {
  const { dict, fmt } = useI18n();
  const eDict = dict.entities;

  const showCarrierTip = activeCategory === 'carrier';
  const showSearch =
    activeCategory === 'merchant' || Boolean(fixedCategory) || totalActiveCount >= 5;
  const showMerchantPolicyFilters = activeCategory === 'merchant';

  const placeholder =
    activeCategory === 'merchant'
      ? eDict.searchMerchantsPlaceholder
      : activeCategory === 'payment_card'
        ? eDict.searchCardsPlaceholder
        : eDict.searchCarriersPlaceholder;

  const filterPills: ReadonlyArray<{ id: MerchantPolicyFilter; label: string }> = [
    { id: 'all', label: fmt(eDict.filterAll, { count: totalActiveCount }) },
    { id: 'custom', label: eDict.filterWithWindow },
    { id: 'none', label: eDict.filterNoReturns },
    { id: 'unset', label: eDict.filterUnset },
  ];

  if (!showCarrierTip && !showSearch && !showMerchantPolicyFilters) {
    return null;
  }

  return (
    <div className="space-y-2.5">
      {showCarrierTip && (
        <div
          data-carrier-autodetect-tip="true"
          className="flex items-start gap-2.5 rounded-2xl bg-[#007AFF]/[0.07] px-3.5 py-2.5 text-[12px] leading-relaxed text-[#0055B3]"
        >
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#007AFF]" aria-hidden="true" />
          <span>{eDict.carrierAutoDetectTip}</span>
        </div>
      )}

      {showSearch && (
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8E8E93]"
            aria-hidden="true"
          />
          <input
            type="text"
            data-entity-search-input="true"
            value={searchQuery}
            onChange={(e) => onSearchQueryChange(e.target.value)}
            placeholder={placeholder}
            className="w-full rounded-xl bg-white py-2 pl-9 pr-8 text-[13.5px] text-[#1C1C1E] placeholder:text-[#AEAEB2] ring-1 ring-black/[0.06] focus:outline-none focus:ring-2 focus:ring-[#007AFF]/30"
          />
          {searchQuery && (
            <button
              type="button"
              aria-label={dict.entities.combobox.clearSelection}
              onClick={() => onSearchQueryChange('')}
              className="absolute right-2 top-1/2 inline-flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full text-[#8E8E93] hover:bg-[#F2F2F7] hover:text-[#1C1C1E]"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      )}

      {showMerchantPolicyFilters && (
        <div data-merchant-policy-filters="true" className="flex flex-wrap items-center gap-1.5">
          {filterPills.map((pill) => {
            const active = merchantPolicyFilter === pill.id;
            return (
              <button
                key={pill.id}
                type="button"
                data-merchant-policy-filter={pill.id}
                aria-pressed={active}
                onClick={() => onMerchantPolicyFilterChange(pill.id)}
                className={`rounded-full px-3 py-1 text-[12px] font-semibold transition ${
                  active
                    ? 'bg-[#007AFF] text-white shadow-xs'
                    : 'bg-white text-[#52525B] ring-1 ring-black/[0.07] hover:bg-[#F2F2F7]'
                }`}
              >
                {pill.label}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
