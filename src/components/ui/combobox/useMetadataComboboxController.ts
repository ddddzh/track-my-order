import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
} from 'react';
import type { EntityCandidate, EntityType } from '../../../types/domain';
import { getEntityCandidates, normalizeEntityName } from '../../../lib/google/schema';
import { useI18n } from '../../../i18n';
import { useAppStore } from '../../../store/useAppStore';
import {
  computeMetadataComboboxState,
  shouldCloseComboboxOnBlur,
  type MetadataComboboxValue,
} from './metadataComboboxLogic';

function resolveArchivedHintText(
  archivedName: string | undefined,
  isCurrentlyLinkedArchived: boolean,
  locale: string,
): string {
  if (!archivedName) return '';
  if (isCurrentlyLinkedArchived) {
    return locale === 'zh-CN'
      ? `「${archivedName}」已归档 — 保存将保留当前关联（可在设置中恢复至活跃列表）。`
      : `"${archivedName}" is archived — saving keeps this link (restore in Settings to show in active lists).`;
  }
  return locale === 'zh-CN'
    ? `「${archivedName}」已归档 — 保存将关联至该归档项且不会重复新建（可在设置中恢复至活跃列表）。`
    : `"${archivedName}" is archived — saving links to the existing archived record without creating a duplicate (restore in Settings to show in active lists).`;
}

interface UseMetadataComboboxControllerParams {
  entityType: EntityType;
  value: string;
  entityId: string;
  onChange: (next: MetadataComboboxValue) => void;
  explicitCandidates?: readonly EntityCandidate[];
  allowCreate: boolean;
  inputId?: string;
  placeholder?: string;
  disabled?: boolean;
  readOnly?: boolean;
  defaultOpen: boolean;
}

export function useMetadataComboboxController({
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
}: UseMetadataComboboxControllerParams) {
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
  const [filterQuery, setFilterQuery] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState<number>(-1);

  const displayedInputValue = !allowCreate && filterQuery !== null ? filterQuery : value;

  const resolvedCandidates = useMemo<readonly EntityCandidate[]>(() => {
    if (explicitCandidates) return explicitCandidates;
    if (!snapshot) return [];
    return getEntityCandidates(snapshot, entityType);
  }, [explicitCandidates, snapshot, entityType]);

  const state = useMemo(
    () =>
      computeMetadataComboboxState(resolvedCandidates, displayedInputValue, {
        filterByQuery: hasTypedFilter,
        isLocked,
        allowCreate,
      }),
    [resolvedCandidates, displayedInputValue, hasTypedFilter, isLocked, allowCreate],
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
    placeholder ??
    fmt(
      allowCreate
        ? dict.entities.combobox.searchPlaceholder
        : dict.entities.combobox.selectOnlyPlaceholder,
      { type: typeSingular },
    );
  const frequentPrefix = locale === 'zh-CN' ? '常用：' : 'Frequent:';
  const savedWithFormHint = locale === 'zh-CN' ? '随单保存' : 'Saved with form';
  const totalOptions = state.filteredCandidates.length + (state.canStageCreate ? 1 : 0);

  const restoreBoundDisplayIfSelectOnly = () => {
    if (allowCreate) return;
    setFilterQuery(null);
    if (!entityId && value) {
      onChange({ name: '', entityId: '', isStagedNew: false });
      return;
    }
    if (entityId) {
      const bound = resolvedCandidates.find((c) => c.entity_id === entityId);
      if (bound && bound.name !== value) {
        onChange({ name: bound.name, entityId: bound.entity_id, isStagedNew: false });
      }
    }
  };

  const closeDropdown = () => {
    setIsOpen(false);
    setHasTypedFilter(false);
    setFilterQuery(null);
    setActiveIndex(-1);
  };

  useEffect(() => {
    if (!isOpen || typeof document === 'undefined') return;
    const handleMouseDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
        setHasTypedFilter(false);
        setFilterQuery(null);
        setActiveIndex(-1);
      }
    };
    document.addEventListener('mousedown', handleMouseDown);
    return () => document.removeEventListener('mousedown', handleMouseDown);
  }, [isOpen]);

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
    if (!allowCreate) {
      return Boolean(entityId && cand.entity_id && entityId === cand.entity_id);
    }
    if (entityId && cand.entity_id) {
      return entityId === cand.entity_id;
    }
    const normValue = normalizeEntityName(value);
    return Boolean(
      normValue && normValue === normalizeEntityName(cand.normalized_name || cand.name),
    );
  };

  const selectCandidate = (cand: EntityCandidate) => {
    if (isLocked) return;
    onChange({ name: cand.name, entityId: cand.entity_id, isStagedNew: false });
    closeDropdown();
  };

  const stageCreateCurrent = () => {
    if (isLocked || !state.canStageCreate) return;
    onChange({ name: state.trimmedQuery, entityId: '', isStagedNew: true });
    closeDropdown();
  };

  const handleInputFocus = () => {
    if (isLocked) return;
    if (skipNextFocusOpenRef.current) {
      skipNextFocusOpenRef.current = false;
      return;
    }
    setIsOpen(true);
    setHasTypedFilter(false);
  };

  const handleInputChange = (nextRaw: string) => {
    if (isLocked) return;
    const nextState = computeMetadataComboboxState(resolvedCandidates, nextRaw, {
      filterByQuery: true,
      isLocked,
      allowCreate,
    });
    setHasTypedFilter(true);
    setIsOpen(true);
    setActiveIndex(nextState.filteredCandidates.length > 0 || nextState.canStageCreate ? 0 : -1);

    if (!allowCreate) {
      setFilterQuery(nextRaw);
      if (!nextRaw.trim()) {
        onChange({ name: '', entityId: '', isStagedNew: false });
      }
      return;
    }

    if (nextState.exactActiveMatch) {
      onChange({
        name: nextRaw,
        entityId: nextState.exactActiveMatch.entity_id,
        isStagedNew: false,
      });
    } else if (nextState.exactArchivedMatch) {
      onChange({ name: nextRaw, entityId: nextState.exactArchivedMatch.entity_id, isStagedNew: false });
    } else {
      onChange({ name: nextRaw, entityId: '', isStagedNew: Boolean(nextRaw.trim()) });
    }
  };

  const handleClear = () => {
    if (isLocked) return;
    setFilterQuery(null);
    onChange({ name: '', entityId: '', isStagedNew: false });
    setHasTypedFilter(false);
    setActiveIndex(-1);
    inputRef.current?.focus();
  };

  const handleToggleOpen = () => {
    if (isOpen) {
      closeDropdown();
    } else {
      setIsOpen(true);
      setHasTypedFilter(false);
      inputRef.current?.focus();
    }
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
    if (e.key === 'Enter' && isOpen && activeIndex >= 0 && activeIndex < totalOptions) {
      e.preventDefault();
      if (activeIndex < state.filteredCandidates.length) {
        selectCandidate(state.filteredCandidates[activeIndex]);
      } else if (state.canStageCreate) {
        stageCreateCurrent();
      }
      return;
    }
    if (e.key === 'Escape' && isOpen) {
      e.preventDefault();
      e.stopPropagation();
      e.nativeEvent.stopImmediatePropagation();
      closeDropdown();
    }
  };

  const handleComboboxBlur = (e: FocusEvent<HTMLElement>) => {
    const nextTarget = e.relatedTarget as Node | null;
    if (
      shouldCloseComboboxOnBlur(nextTarget, [
        inputRef.current,
        listboxRef.current,
        toggleRef.current,
      ])
    ) {
      restoreBoundDisplayIfSelectOnly();
      if (isOpen) {
        closeDropdown();
      }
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

  const activeOptionId =
    isOpen && activeIndex >= 0 && activeIndex < totalOptions
      ? `${listboxId}-opt-${activeIndex}`
      : undefined;
  const isCurrentlyLinkedArchived = Boolean(
    entityId && state.exactArchivedMatch && entityId === state.exactArchivedMatch.entity_id,
  );
  const archivedHintText = resolveArchivedHintText(
    state.exactArchivedMatch?.name,
    isCurrentlyLinkedArchived,
    locale,
  );

  return {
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
  };
}
