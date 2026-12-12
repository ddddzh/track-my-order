import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import {
  Archive,
  Check,
  ChevronDown,
  CreditCard,
  Lock,
  Store,
  Truck,
  X,
} from 'lucide-react';
import type { EntityCandidate, EntityType } from '../../types/domain';
import { detectCarrier } from '../../lib/carrier';
import { getEntityCandidates, normalizeEntityName } from '../../lib/google/schema';
import { useI18n } from '../../i18n';
import { useAppStore } from '../../store/useAppStore';

export interface MetadataComboboxValue {
  name: string;
  entityId: string;
  isStagedNew?: boolean;
}

export interface MetadataComboboxState {
  activeCandidates: EntityCandidate[];
  archivedCandidates: EntityCandidate[];
  topQuickPicks: EntityCandidate[];
  filteredCandidates: EntityCandidate[];
  exactActiveMatch: EntityCandidate | null;
  exactArchivedMatch: EntityCandidate | null;
  canStageCreate: boolean;
  isStagedNew: boolean;
  trimmedQuery: string;
}

export interface CarrierFieldState {
  carrier: string;
  carrierId: string;
  manuallyOverridden: boolean;
}

/**
 * Pure state derivation for `CB2` `<MetadataCombobox>`:
 * - Sorts active candidates by `usageCount` descending, then name ascending.
 * - Extracts Top-3 most-used active entities as quick-pick pills.
 * - Excludes archived entities from active candidates and guards against duplicate creation
 *   when a typed name matches an archived entity (case-insensitive via `normalizeEntityName`).
 */
export function computeMetadataComboboxState(
  candidates: readonly EntityCandidate[],
  query: string,
  options?: {
    filterByQuery?: boolean;
    isLocked?: boolean;
  },
): MetadataComboboxState {
  const activeCandidates = candidates
    .filter((c) => c.status === 'active')
    .slice()
    .sort((a, b) => {
      if (b.usageCount !== a.usageCount) return b.usageCount - a.usageCount;
      return a.name.localeCompare(b.name);
    });

  const archivedCandidates = candidates.filter((c) => c.status === 'archived');
  const topQuickPicks = activeCandidates.slice(0, 3);

  const trimmedQuery = query.trim();
  const normalizedQuery = normalizeEntityName(trimmedQuery);

  const exactActiveMatch = normalizedQuery
    ? activeCandidates.find(
        (c) => normalizeEntityName(c.normalized_name || c.name) === normalizedQuery,
      ) ?? null
    : null;

  const exactArchivedMatch = normalizedQuery
    ? archivedCandidates.find(
        (c) => normalizeEntityName(c.normalized_name || c.name) === normalizedQuery,
      ) ?? null
    : null;

  const shouldFilter =
    Boolean(normalizedQuery) && (Boolean(options?.filterByQuery) || !exactActiveMatch);

  const rawFiltered = shouldFilter
    ? activeCandidates.filter((c) => {
        const norm = normalizeEntityName(c.normalized_name || c.name);
        return norm.includes(normalizedQuery);
      })
    : activeCandidates;

  const filteredCandidates =
    shouldFilter && exactActiveMatch
      ? [exactActiveMatch, ...rawFiltered.filter((c) => c !== exactActiveMatch)]
      : rawFiltered;

  const isStagedNew = Boolean(trimmedQuery && !exactActiveMatch && !exactArchivedMatch);
  const canStageCreate = Boolean(!options?.isLocked && isStagedNew);

  return {
    activeCandidates,
    archivedCandidates,
    topQuickPicks,
    filteredCandidates,
    exactActiveMatch,
    exactArchivedMatch,
    canStageCreate,
    isStagedNew,
    trimmedQuery,
  };
}

/** Matches a detected carrier string (e.g. "UPS") against active carrier catalog candidates. */
export function matchActiveCarrierCandidate(
  carrierName: string,
  candidates: readonly EntityCandidate[],
): EntityCandidate | null {
  const norm = normalizeEntityName(carrierName);
  if (!norm) return null;
  return (
    candidates.find(
      (c) =>
        c.entity_type === 'carrier' &&
        c.status === 'active' &&
        normalizeEntityName(c.normalized_name || c.name) === norm,
    ) ?? null
  );
}

/**
 * Computes initial carrier field state on form open:
 * marks `manuallyOverridden = true` if a saved carrier differs from the auto-detected carrier
 * so subsequent tracking edits never overwrite an explicit user choice.
 */
export function computeInitialCarrierState(
  savedCarrier: string | undefined,
  savedCarrierId: string | undefined,
  trackingNumber: string | undefined,
  trackingUrl: string | undefined,
): CarrierFieldState {
  const cleanCarrier = (savedCarrier ?? '').trim();
  const cleanId = (savedCarrierId ?? '').trim();
  if (!cleanCarrier) {
    return { carrier: '', carrierId: '', manuallyOverridden: false };
  }
  const detected = detectCarrier(trackingNumber ?? '', trackingUrl ?? '');
  const matchesDetected =
    Boolean(detected) && normalizeEntityName(cleanCarrier) === normalizeEntityName(detected);
  return {
    carrier: cleanCarrier,
    carrierId: cleanId,
    manuallyOverridden: !matchesDetected,
  };
}

/**
 * Auto-detects carrier from tracking number / URL whenever the user has not manually
 * overridden the carrier field, linking to an active carrier entity if one matches.
 */
export function applyTrackingCarrierAutoDetect(
  current: CarrierFieldState,
  nextTrackingNumber: string,
  nextTrackingUrl: string,
  carrierCandidates: readonly EntityCandidate[],
): CarrierFieldState {
  if (current.manuallyOverridden) {
    return current;
  }
  const detected = detectCarrier(nextTrackingNumber, nextTrackingUrl);
  if (!detected) {
    return { carrier: '', carrierId: '', manuallyOverridden: false };
  }
  const matched = matchActiveCarrierCandidate(detected, carrierCandidates);
  if (matched) {
    return {
      carrier: matched.name,
      carrierId: matched.entity_id,
      manuallyOverridden: false,
    };
  }
  return {
    carrier: detected,
    carrierId: '',
    manuallyOverridden: false,
  };
}

/**
 * Handles manual carrier selection / typing / clearing from `<MetadataCombobox>`:
 * clearing resets `manuallyOverridden` to `false` so future tracking edits can auto-detect again.
 */
export function applyManualCarrierChange(next: MetadataComboboxValue): CarrierFieldState {
  const clean = next.name.trim();
  if (!clean) {
    return { carrier: '', carrierId: '', manuallyOverridden: false };
  }
  return {
    carrier: next.name,
    carrierId: next.entityId,
    manuallyOverridden: true,
  };
}

/**
 * Determines whether a combobox blur transition should dismiss the floating listbox popover.
 * Closes whenever focus moves to `null` or outside the combobox input/listbox/toggle controls
 * (including Clear, Quick-Pick pills, and adjacent form fields) so the first `Tab`/`Shift+Tab`
 * out of `<input>` immediately closes the `z-40` popover.
 */
export function shouldCloseComboboxOnBlur<
  TNode extends { contains(other: TNode | null): boolean } = Node,
>(
  relatedTarget: TNode | null,
  keepOpenTargets: readonly (TNode | null | undefined)[],
): boolean {
  if (!relatedTarget) return true;
  return !keepOpenTargets.some((target) => Boolean(target && target.contains(relatedTarget)));
}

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

export interface MetadataComboboxProps {
  entityType: EntityType;
  /** Current text value displayed in the input */
  value: string;
  /** Current linked catalog entity_id ('' when unlinked or staged new) */
  entityId?: string;
  /** Callback fired on selection, manual typing, staged create, or clear */
  onChange: (next: MetadataComboboxValue) => void;
  /** Optional explicit candidate list (defaults to store snapshot via `getEntityCandidates`) */
  candidates?: readonly EntityCandidate[];
  /** Optional field label rendered above the combobox */
  label?: string;
  /** Optional trailing element aligned with the label row */
  labelTrailing?: ReactNode;
  inputId?: string;
  ariaLabel?: string;
  placeholder?: string;
  required?: boolean;
  disabled?: boolean;
  readOnly?: boolean;
  /** Initial open state (useful for deterministic SSR / dropdown inspection tests) */
  defaultOpen?: boolean;
  testId?: string;
  className?: string;
}

/**
 * Locked `CB2` MetadataCombobox:
 * - Single-line search/select/create input + floating candidate dropdown sorted by usage count descending.
 * - Staging `+ Create "<name>"` (`Saved with form` / `随单保存`) updates form state ONLY (zero Sheets write until submit).
 * - Excludes archived entities from active candidates and shows a calm amber archived hint instead of duplicate `+ Create`.
 * - Renders up to Top-3 most-used active entities as `rounded-full` quick-pick pills underneath the input (`Frequent:` / `常用：`).
 * - Read-only locked state when `!canEdit` or `disabled`/`readOnly` (monochrome Lock SVG).
 */
export function MetadataCombobox({
  entityType,
  value,
  entityId = '',
  onChange,
  candidates: explicitCandidates,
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
  const { locale, dict, fmt } = useI18n();
  const snapshot = useAppStore((s) => s.snapshot);
  const activeWorkspace = useAppStore((s) => s.activeWorkspace);

  const generatedId = useId();
  const fieldId = inputId ?? `metadata-combobox-${entityType}-${generatedId}`;
  const listboxId = `${fieldId}-listbox`;

  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listboxRef = useRef<HTMLDivElement | null>(null);
  const toggleRef = useRef<HTMLButtonElement | null>(null);
  const skipNextFocusOpenRef = useRef<boolean>(false);

  const workspaceLocked = activeWorkspace !== null && !activeWorkspace.canEdit;
  const isLocked = Boolean(disabled || readOnly || workspaceLocked);

  const [isOpen, setIsOpen] = useState<boolean>(defaultOpen && !isLocked);
  const [hasTypedFilter, setHasTypedFilter] = useState<boolean>(false);
  const [activeIndex, setActiveIndex] = useState<number>(-1);

  const resolvedCandidates = useMemo<readonly EntityCandidate[]>(() => {
    if (explicitCandidates) return explicitCandidates;
    if (!snapshot) return [];
    return getEntityCandidates(snapshot, entityType);
  }, [explicitCandidates, snapshot, entityType]);

  const state = useMemo(
    () =>
      computeMetadataComboboxState(resolvedCandidates, value, {
        filterByQuery: hasTypedFilter,
        isLocked,
      }),
    [resolvedCandidates, value, hasTypedFilter, isLocked],
  );

  const typeSingular =
    entityType === 'merchant'
      ? dict.entities.typeMerchant
      : entityType === 'carrier'
        ? dict.entities.typeCarrier
        : dict.entities.typeCard;

  const typePlural =
    entityType === 'merchant'
      ? dict.entities.tabMerchants
      : entityType === 'carrier'
        ? dict.entities.tabCarriers
        : dict.entities.tabCards;

  const resolvedPlaceholder =
    placeholder ?? fmt(dict.entities.combobox.searchPlaceholder, { type: typeSingular });
  const frequentPrefix = locale === 'zh-CN' ? '常用：' : 'Frequent:';
  const savedWithFormHint = locale === 'zh-CN' ? '随单保存' : 'Saved with form';

  const totalOptions = state.filteredCandidates.length + (state.canStageCreate ? 1 : 0);

  // Close floating dropdown on outside click
  useEffect(() => {
    if (!isOpen || typeof document === 'undefined') return;
    const handleMouseDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
        setHasTypedFilter(false);
        setActiveIndex(-1);
      }
    };
    document.addEventListener('mousedown', handleMouseDown);
    return () => document.removeEventListener('mousedown', handleMouseDown);
  }, [isOpen]);

  // Keep activeIndex in bounds when filtered options change
  useEffect(() => {
    if (!isOpen) {
      setActiveIndex(-1);
      return;
    }
    if (activeIndex >= totalOptions) {
      setActiveIndex(totalOptions > 0 ? totalOptions - 1 : -1);
    }
  }, [isOpen, totalOptions, activeIndex]);

  const isCandidateSelected = (cand: EntityCandidate): boolean => {
    if (entityId && cand.entity_id) {
      return entityId === cand.entity_id;
    }
    const normValue = normalizeEntityName(value);
    return Boolean(normValue && normValue === normalizeEntityName(cand.normalized_name || cand.name));
  };

  const selectCandidate = (cand: EntityCandidate) => {
    if (isLocked) return;
    onChange({
      name: cand.name,
      entityId: cand.entity_id,
      isStagedNew: false,
    });
    setIsOpen(false);
    setHasTypedFilter(false);
    setActiveIndex(-1);
  };

  const stageCreateCurrent = () => {
    if (isLocked || !state.canStageCreate) return;
    onChange({
      name: state.trimmedQuery,
      entityId: '',
      isStagedNew: true,
    });
    setIsOpen(false);
    setHasTypedFilter(false);
    setActiveIndex(-1);
  };

  const handleInputChange = (nextRaw: string) => {
    if (isLocked) return;
    const nextState = computeMetadataComboboxState(resolvedCandidates, nextRaw, {
      filterByQuery: true,
      isLocked,
    });
    setHasTypedFilter(true);
    setIsOpen(true);
    setActiveIndex(nextState.filteredCandidates.length > 0 || nextState.canStageCreate ? 0 : -1);

    if (nextState.exactActiveMatch) {
      onChange({
        name: nextRaw,
        entityId: nextState.exactActiveMatch.entity_id,
        isStagedNew: false,
      });
    } else if (nextState.exactArchivedMatch) {
      onChange({
        name: nextRaw,
        entityId: '',
        isStagedNew: false,
      });
    } else {
      onChange({
        name: nextRaw,
        entityId: '',
        isStagedNew: Boolean(nextRaw.trim()),
      });
    }
  };

  const handleClear = () => {
    if (isLocked) return;
    onChange({ name: '', entityId: '', isStagedNew: false });
    setHasTypedFilter(false);
    setActiveIndex(-1);
    inputRef.current?.focus();
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (isLocked) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!isOpen) {
        setIsOpen(true);
        setActiveIndex(totalOptions > 0 ? 0 : -1);
      } else if (totalOptions > 0) {
        setActiveIndex((prev) => (prev + 1) % totalOptions);
      }
      return;
    }

    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!isOpen) {
        setIsOpen(true);
        setActiveIndex(totalOptions > 0 ? totalOptions - 1 : -1);
      } else if (totalOptions > 0) {
        setActiveIndex((prev) => (prev <= 0 ? totalOptions - 1 : prev - 1));
      }
      return;
    }

    if (e.key === 'Enter') {
      if (isOpen && activeIndex >= 0 && activeIndex < totalOptions) {
        e.preventDefault();
        if (activeIndex < state.filteredCandidates.length) {
          selectCandidate(state.filteredCandidates[activeIndex]);
        } else if (state.canStageCreate) {
          stageCreateCurrent();
        }
      }
      return;
    }

    if (e.key === 'Escape') {
      if (isOpen) {
        e.preventDefault();
        e.stopPropagation();
        e.nativeEvent.stopImmediatePropagation();
        setIsOpen(false);
        setHasTypedFilter(false);
        setActiveIndex(-1);
      }
    }
  };

  const activeOptionId =
    isOpen && activeIndex >= 0 && activeIndex < totalOptions
      ? `${listboxId}-opt-${activeIndex}`
      : undefined;

  const isCurrentlyLinkedArchived = Boolean(
    entityId && state.exactArchivedMatch && entityId === state.exactArchivedMatch.entity_id,
  );

  const archivedHintText = state.exactArchivedMatch
    ? isCurrentlyLinkedArchived
      ? locale === 'zh-CN'
        ? `「${state.exactArchivedMatch.name}」已归档 — 保存将保留当前关联（可在设置中恢复至活跃列表）。`
        : `"${state.exactArchivedMatch.name}" is archived — saving keeps this link (restore in Settings to show in active lists).`
      : locale === 'zh-CN'
        ? `「${state.exactArchivedMatch.name}」已归档 — 保存将关联至该归档项且不会重复新建（可在设置中恢复至活跃列表）。`
        : `"${state.exactArchivedMatch.name}" is archived — saving links to the existing archived record without creating a duplicate (restore in Settings to show in active lists).`
    : '';

  const closeDropdown = () => {
    setIsOpen(false);
    setHasTypedFilter(false);
    setActiveIndex(-1);
  };

  const handleComboboxBlur = (e: FocusEvent<HTMLElement>) => {
    if (!isOpen) return;
    const nextTarget = e.relatedTarget as Node | null;
    if (
      shouldCloseComboboxOnBlur(nextTarget, [
        inputRef.current,
        listboxRef.current,
        toggleRef.current,
      ])
    ) {
      closeDropdown();
    }
  };

  const handleListboxKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape' && isOpen) {
      e.preventDefault();
      e.stopPropagation();
      e.nativeEvent.stopImmediatePropagation();
      closeDropdown();
      if (inputRef.current) {
        skipNextFocusOpenRef.current = true;
        inputRef.current.focus();
      }
    }
  };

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

      {/* Single-line input container (>= 40px mobile touch height) */}
      <div
        className={`flex min-h-[40px] w-full items-center gap-2 rounded-[10px] border px-2.5 transition ${
          isLocked
            ? 'cursor-not-allowed border-black/[0.06] bg-[#F2F2F7]/90 text-[#8E8E93]'
            : isOpen
              ? 'border-[#007AFF]/50 bg-white ring-2 ring-[#007AFF]/20'
              : 'border-black/[0.08] bg-[#F2F2F7]/60 hover:border-black/[0.14]'
        }`}
      >
        {isLocked ? (
          <Lock
            data-combobox-lock-icon="true"
            className="h-4 w-4 shrink-0 text-[#8E8E93]"
            strokeWidth={1.85}
            aria-hidden="true"
          />
        ) : (
          <EntityTypeIcon
            entityType={entityType}
            className="h-4 w-4 shrink-0 text-[#8E8E93]"
          />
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
          value={value}
          placeholder={resolvedPlaceholder}
          aria-label={ariaLabel ?? (label ? undefined : typeSingular)}
          aria-expanded={isOpen && !isLocked}
          aria-autocomplete="list"
          aria-controls={isOpen && !isLocked ? listboxId : undefined}
          aria-activedescendant={activeOptionId}
          onFocus={() => {
            if (isLocked) return;
            if (skipNextFocusOpenRef.current) {
              skipNextFocusOpenRef.current = false;
              return;
            }
            setIsOpen(true);
            setHasTypedFilter(false);
          }}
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

        {!isLocked && value.length > 0 && (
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
            onClick={() => {
              if (isOpen) {
                closeDropdown();
              } else {
                setIsOpen(true);
                setHasTypedFilter(false);
                inputRef.current?.focus();
              }
            }}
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

      {/* Inline archived notice when closed for freshly typed archived names (suppressed for existing linked records) */}
      {!isOpen && !isLocked && state.exactArchivedMatch && !isCurrentlyLinkedArchived && (
        <div
          data-combobox-archived-inline="true"
          className="mt-1.5 flex items-center gap-1.5 rounded-xl bg-[#FEF3C7] px-2.5 py-1.5 text-[12px] text-[#92400E]"
        >
          <Archive className="h-3.5 w-3.5 shrink-0 text-[#D97706]" strokeWidth={2} aria-hidden="true" />
          <span>{archivedHintText}</span>
        </div>
      )}

      {/* Floating candidate dropdown popover */}
      {isOpen && !isLocked && (
        <div
          ref={listboxRef}
          id={listboxId}
          role="listbox"
          data-combobox-dropdown="true"
          onBlur={handleComboboxBlur}
          onKeyDown={handleListboxKeyDown}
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
                onClick={() => selectCandidate(cand)}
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
              onClick={stageCreateCurrent}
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
      )}

      {/* CB2 Top-3 Quick-Pick Pills underneath input */}
      {!isLocked && state.topQuickPicks.length > 0 && (
        <div
          data-combobox-quick-picks="true"
          className="mt-2 flex flex-wrap items-center gap-1.5"
        >
          <span className="text-[11px] font-medium text-[#8E8E93]">{frequentPrefix}</span>
          {state.topQuickPicks.map((cand) => {
            const active = isCandidateSelected(cand);
            return (
              <button
                key={cand.entity_id || `quick:${cand.normalized_name}`}
                type="button"
                data-combobox-quick-pick={cand.entity_id || cand.normalized_name}
                aria-pressed={active}
                onClick={() => selectCandidate(cand)}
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
      )}
    </div>
  );
}
