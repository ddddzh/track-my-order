import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type MutableRefObject,
  type RefObject,
} from 'react';
import type { EntityCandidate, EntityType } from '../../../types/domain';
import type { TranslationDict } from '../../../i18n/en';
import { getEntityCandidates, normalizeEntityName } from '../../../lib/google/schema';
import { useI18n } from '../../../i18n';
import { useAppStore } from '../../../store/useAppStore';
import {
  computeMetadataComboboxState,
  shouldCloseComboboxOnBlur,
  type MetadataComboboxValue,
} from './metadataComboboxLogic';

type ComputedComboboxState = ReturnType<typeof computeMetadataComboboxState>;

function resolveArchivedHintText(
  archivedName: string | undefined,
  isCurrentlyLinkedArchived: boolean,
  keepLinkTemplate: string,
  reuseExistingTemplate: string,
  fmt: (template: string, vars?: Record<string, string | number>) => string,
): string {
  if (!archivedName) return '';
  return fmt(isCurrentlyLinkedArchived ? keepLinkTemplate : reuseExistingTemplate, {
    name: archivedName,
  });
}

function resolveComboboxEntityCopy(
  entityType: EntityType,
  allowCreate: boolean,
  placeholder: string | undefined,
  dict: TranslationDict,
  fmt: (template: string, vars?: Record<string, string | number>) => string,
) {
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
  return { typeSingular, typePlural, resolvedPlaceholder };
}

function checkCandidateSelected(
  cand: EntityCandidate,
  allowCreate: boolean,
  entityId: string,
  value: string,
): boolean {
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
}

function useComboboxDropdownLifecycle(params: {
  isOpen: boolean;
  totalOptions: number;
  activeIndex: number;
  containerRef: RefObject<HTMLDivElement>;
  setIsOpen: (open: boolean) => void;
  setHasTypedFilter: (typed: boolean) => void;
  setFilterQuery: (query: string | null) => void;
  setActiveIndex: React.Dispatch<React.SetStateAction<number>>;
}) {
  const {
    isOpen,
    totalOptions,
    activeIndex,
    containerRef,
    setIsOpen,
    setHasTypedFilter,
    setFilterQuery,
    setActiveIndex,
  } = params;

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
  }, [containerRef, isOpen, setActiveIndex, setFilterQuery, setHasTypedFilter, setIsOpen]);

  useEffect(() => {
    if (!isOpen) {
      setActiveIndex(-1);
      return;
    }
    if (activeIndex >= totalOptions) {
      setActiveIndex(totalOptions > 0 ? totalOptions - 1 : -1);
    }
  }, [isOpen, totalOptions, activeIndex, setActiveIndex]);

  return closeDropdown;
}

function createComboboxInteractionHandlers(params: {
  allowCreate: boolean;
  isLocked: boolean;
  isOpen: boolean;
  value: string;
  entityId: string;
  resolvedCandidates: readonly EntityCandidate[];
  state: ComputedComboboxState;
  inputRef: RefObject<HTMLInputElement>;
  skipNextFocusOpenRef: MutableRefObject<boolean>;
  onChange: (next: MetadataComboboxValue) => void;
  setIsOpen: (open: boolean) => void;
  setHasTypedFilter: (typed: boolean) => void;
  setFilterQuery: (query: string | null) => void;
  setActiveIndex: React.Dispatch<React.SetStateAction<number>>;
  closeDropdown: () => void;
}) {
  const {
    allowCreate,
    isLocked,
    isOpen,
    value,
    entityId,
    resolvedCandidates,
    state,
    inputRef,
    skipNextFocusOpenRef,
    onChange,
    setIsOpen,
    setHasTypedFilter,
    setFilterQuery,
    setActiveIndex,
    closeDropdown,
  } = params;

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
      if (!nextRaw.trim()) onChange({ name: '', entityId: '', isStagedNew: false });
      return;
    }
    const matched = nextState.exactActiveMatch ?? nextState.exactArchivedMatch;
    onChange({
      name: nextRaw,
      entityId: matched ? matched.entity_id : '',
      isStagedNew: !matched && Boolean(nextRaw.trim()),
    });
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

  return {
    restoreBoundDisplayIfSelectOnly,
    selectCandidate,
    stageCreateCurrent,
    handleInputFocus,
    handleInputChange,
    handleClear,
    handleToggleOpen,
  };
}

function createComboboxKeyboardHandlers(params: {
  isLocked: boolean;
  isOpen: boolean;
  activeIndex: number;
  totalOptions: number;
  state: ComputedComboboxState;
  inputRef: RefObject<HTMLInputElement>;
  listboxRef: RefObject<HTMLDivElement>;
  toggleRef: RefObject<HTMLButtonElement>;
  skipNextFocusOpenRef: MutableRefObject<boolean>;
  setIsOpen: (open: boolean) => void;
  setActiveIndex: React.Dispatch<React.SetStateAction<number>>;
  selectCandidate: (cand: EntityCandidate) => void;
  stageCreateCurrent: () => void;
  closeDropdown: () => void;
  restoreBoundDisplayIfSelectOnly: () => void;
}) {
  const {
    isLocked,
    isOpen,
    activeIndex,
    totalOptions,
    state,
    inputRef,
    listboxRef,
    toggleRef,
    skipNextFocusOpenRef,
    setIsOpen,
    setActiveIndex,
    selectCandidate,
    stageCreateCurrent,
    closeDropdown,
    restoreBoundDisplayIfSelectOnly,
  } = params;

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
      if (isOpen) closeDropdown();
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

  return { handleKeyDown, handleComboboxBlur, handleListboxKeyDown };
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
  const { dict, fmt } = useI18n();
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
    return snapshot ? getEntityCandidates(snapshot, entityType) : [];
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

  const { typeSingular, typePlural, resolvedPlaceholder } = resolveComboboxEntityCopy(
    entityType,
    allowCreate,
    placeholder,
    dict,
    fmt,
  );
  const totalOptions = state.filteredCandidates.length + (state.canStageCreate ? 1 : 0);

  const closeDropdown = useComboboxDropdownLifecycle({
    isOpen,
    totalOptions,
    activeIndex,
    containerRef,
    setIsOpen,
    setHasTypedFilter,
    setFilterQuery,
    setActiveIndex,
  });

  const interactions = createComboboxInteractionHandlers({
    allowCreate,
    isLocked,
    isOpen,
    value,
    entityId,
    resolvedCandidates,
    state,
    inputRef,
    skipNextFocusOpenRef,
    onChange,
    setIsOpen,
    setHasTypedFilter,
    setFilterQuery,
    setActiveIndex,
    closeDropdown,
  });

  const keyboardHandlers = createComboboxKeyboardHandlers({
    isLocked,
    isOpen,
    activeIndex,
    totalOptions,
    state,
    inputRef,
    listboxRef,
    toggleRef,
    skipNextFocusOpenRef,
    setIsOpen,
    setActiveIndex,
    selectCandidate: interactions.selectCandidate,
    stageCreateCurrent: interactions.stageCreateCurrent,
    closeDropdown,
    restoreBoundDisplayIfSelectOnly: interactions.restoreBoundDisplayIfSelectOnly,
  });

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
    dict.entities.combobox.archivedKeepLinkHint,
    dict.entities.combobox.archivedReuseExistingHint,
    fmt,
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
    frequentPrefix: dict.entities.combobox.frequentPrefix,
    savedWithFormHint: dict.entities.combobox.savedWithFormHint,
    activeOptionId,
    isCurrentlyLinkedArchived,
    archivedHintText,
    isCandidateSelected: (cand: EntityCandidate) =>
      checkCandidateSelected(cand, allowCreate, entityId, value),
    selectCandidate: interactions.selectCandidate,
    stageCreateCurrent: interactions.stageCreateCurrent,
    handleInputFocus: interactions.handleInputFocus,
    handleInputChange: interactions.handleInputChange,
    handleClear: interactions.handleClear,
    handleToggleOpen: interactions.handleToggleOpen,
    ...keyboardHandlers,
  };
}
