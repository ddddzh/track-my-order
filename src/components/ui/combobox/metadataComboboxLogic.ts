import type { EntityCandidate } from '../../../types/domain';
import { detectCarrier } from '../../../lib/carrier';
import { normalizeEntityName } from '../../../lib/google/schema';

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
    allowCreate?: boolean;
  },
): MetadataComboboxState {
  const allowCreate = options?.allowCreate !== false;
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
        const haystacks = [
          c.normalized_name || c.name,
          c.card_issuer,
          c.card_product,
          c.card_last_digits,
          c.card_holder,
          c.notes,
        ];
        return haystacks.some(
          (part) => Boolean(part) && normalizeEntityName(part!).includes(normalizedQuery),
        );
      })
    : activeCandidates;

  const filteredCandidates =
    shouldFilter && exactActiveMatch
      ? [exactActiveMatch, ...rawFiltered.filter((c) => c !== exactActiveMatch)]
      : rawFiltered;

  const isStagedNew =
    allowCreate && Boolean(trimmedQuery && !exactActiveMatch && !exactArchivedMatch);
  const canStageCreate = Boolean(allowCreate && !options?.isLocked && isStagedNew);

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
function matchActiveCarrierCandidate(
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
