import { create } from 'zustand';
import type {
  AttachmentCategory,
  AttachmentRecord,
  AttachmentTargetType,
  DatabaseSnapshot,
  EntityCandidate,
  EntityRecord,
  EntityReferenceBreakdown,
  EntityType,
  GoogleUserProfile,
  ItemDecision,
  ItemRecord,
  MismatchReconciliationIssue,
  ReconciliationIssue,
  ReturnStatus,
  ShipmentStatus,
  UnlinkedReconciliationIssue,
  WorkspaceDescriptor,
} from '../types/domain';
import {
  canAttemptSilentReconnect,
  consumeOAuthRedirectHash,
  getRememberedAccount,
  isIosStandalonePwa,
  isStaySignedInEnabled,
  preloadGisScript,
  requestGoogleAccessToken,
  setStaySignedInEnabled,
  signOutGoogle,
  startSilentOAuthReconnect,
  syncCachedSessionFromStorage,
  type StoredToken,
} from '../lib/google/auth';
import {
  pickDriveFolder,
  pickDriveSpreadsheet,
  pickSpecificDriveFiles,
} from '../lib/google/picker';
import {
  DEFAULT_DB_FOLDER_NAME,
  getSavedApplicationsFolder,
  saveApplicationsFolder,
  type SavedApplicationsFolder,
} from '../lib/google/config';
import {
  ensureApplicationsFolder,
  findApplicationsFolder,
  tagApplicationsFolder,
  untagApplicationsFolder,
} from '../lib/google/driveClient';
import {
  countReconciliationIssuesByType,
  detectReconciliationIssues,
  getEntityCandidates,
  getEntityReferenceCounts,
} from '../lib/google/schema';
import {
  buildWorkspaceHash,
  buildWorkspaceLinkParams,
  consumePendingWorkspaceLink,
  getLastWorkspaceLink,
  loadPendingWorkspaceLink,
  parseWorkspaceLinkFromLocation,
  saveLastWorkspaceLink,
  savePendingWorkspaceLink,
  type WorkspaceLinkParams,
} from '../lib/workspaceUrl';
import {
  clearAllAttachmentPreviewCaches,
  clearNegativeAttachmentPreviewCache,
} from '../lib/attachmentPreview';
import {
  clearWorkspaceFolderCaches,
  createGoogleWorkspace,
  listGoogleAppWorkspaces,
  loadRecentWorkspaces,
  moveGoogleWorkspace,
  openGoogleWorkspace,
  persistAddItemsToOrder,
  persistArchiveEntity,
  persistCreateEntity,
  persistCreateReturnWithBinding,
  persistCreateShipmentWithBinding,
  persistDeleteAttachment,
  persistDeleteItems,
  persistDeleteOrderCascade,
  persistDeleteReturn,
  persistDeleteShipment,
  persistDismissUnlinkedIssue,
  persistItemDecisions,
  persistMergeEntities,
  persistNewOrder,
  persistRenameEntity,
  persistReparentAttachmentsToOrder,
  persistResolveMismatchAdopt,
  persistResolveMismatchRevert,
  persistResolveUnlinkedCreate,
  persistResolveUnlinkedMerge,
  persistRestoreEntity,
  persistReturnStatusChangeWithEntities,
  persistShipmentStatusChangeWithEntities,
  persistUnlinkAndRemoveEntity,
  persistUpdateAttachment,
  persistUpdateItem,
  persistUpdateOrder,
  persistUpdateReturnWithEntities,
  persistUpdateShipment,
  persistUploadItemImage,
  persistUploadOrderAttachment,
  persistUploadOrderAttachments,
  removeRecentWorkspace,
  renameGoogleWorkspace,
  trashGoogleWorkspace,
  WorkspaceAccessError,
  type AttachmentUpdatePatch,
  type NewItemInput,
  type NewOrderInput,
  type ReturnStatusTransitionOptions,
  type ReturnUpdatePatch,
  type ShipmentStatusTransitionOptions,
  type UploadAttachmentItemInput,
} from '../services/workspaceService';
import { fmt, getDict } from '../i18n';

export type ActiveTab = 'inbox' | 'orders' | 'refunds' | 'settings';

export interface OrderFocusTarget {
  type: 'shipment' | 'return';
  id: string;
  nonce: number;
}

export interface AccessBlockedState {
  link: WorkspaceLinkParams;
  code: 'NO_ACCESS' | 'NOT_FOUND' | 'READ_ONLY_UNINIT';
  status: number;
  rawMessage: string;
  unlockAttempt: 'none' | 'empty_or_cancelled' | 'picked_still_blocked';
}

const EMPTY_RECONCILIATION_COUNTS: Record<EntityType, number> = {
  merchant: 0,
  carrier: 0,
  payment_card: 0,
};

function mergeCreatedEntities(
  existing: readonly EntityRecord[] | undefined,
  created: readonly EntityRecord[] | undefined,
): EntityRecord[] {
  const base = existing ? [...existing] : [];
  if (!created || created.length === 0) return base;
  const seen = new Set(base.map((e) => e.entity_id));
  for (const entity of created) {
    if (!seen.has(entity.entity_id)) {
      seen.add(entity.entity_id);
      base.push(entity);
    }
  }
  return base;
}

function tallyIssuesByType(issues: readonly ReconciliationIssue[]): Record<EntityType, number> {
  const counts: Record<EntityType, number> = {
    merchant: 0,
    carrier: 0,
    payment_card: 0,
  };
  for (const issue of issues) {
    counts[issue.entityType] += 1;
  }
  return counts;
}

function buildSnapshotStatePatch(snapshot: DatabaseSnapshot | null): {
  snapshot: DatabaseSnapshot | null;
  entities: EntityRecord[];
  reconciliationIssues: ReconciliationIssue[];
  reconciliationCounts: Record<EntityType, number>;
} {
  if (!snapshot) {
    return {
      snapshot: null,
      entities: [],
      reconciliationIssues: [],
      reconciliationCounts: { ...EMPTY_RECONCILIATION_COUNTS },
    };
  }
  const reconciliationIssues = detectReconciliationIssues(snapshot);
  return {
    snapshot,
    entities: snapshot.entities ?? [],
    reconciliationIssues,
    reconciliationCounts: tallyIssuesByType(reconciliationIssues),
  };
}

export function selectEntities(
  snapshot: DatabaseSnapshot | null,
  entityType?: EntityType,
): EntityRecord[] {
  const all = snapshot?.entities ?? [];
  return entityType ? all.filter((e) => e.entity_type === entityType) : all;
}

export function selectEntityCandidates(
  snapshot: DatabaseSnapshot | null,
  entityType: EntityType,
): EntityCandidate[] {
  if (!snapshot) return [];
  return getEntityCandidates(snapshot, entityType);
}

export function selectReconciliationIssues(
  snapshot: DatabaseSnapshot | null,
  entityType?: EntityType,
  options?: { includeIgnored?: boolean },
): ReconciliationIssue[] {
  if (!snapshot) return [];
  return detectReconciliationIssues(snapshot, entityType, options);
}

export function selectReconciliationIssueCounts(
  snapshot: DatabaseSnapshot | null,
): Record<EntityType, number> {
  if (!snapshot) return { ...EMPTY_RECONCILIATION_COUNTS };
  return countReconciliationIssuesByType(snapshot);
}

export function selectEntityReferenceCounts(
  snapshot: DatabaseSnapshot | null,
): Record<string, EntityReferenceBreakdown> {
  if (!snapshot) return {};
  return getEntityReferenceCounts(snapshot);
}

interface AppState {
  // Navigation & Global Sheets
  activeTab: ActiveTab;
  selectedOrderId: string | null;
  orderFocusTarget: OrderFocusTarget | null;
  activeShipmentId: string | null;
  activeReturnId: string | null;
  newOrderSheetOpen: boolean;
  configModalOpen: boolean;
  shareModalOpen: boolean;
  shareTargetWorkspace: WorkspaceDescriptor | null;

  // Auth
  isAuthenticated: boolean;
  userProfile: GoogleUserProfile | null;
  rememberedAccount: GoogleUserProfile | null;
  staySignedIn: boolean;
  sessionExpired: boolean;

  // Workspaces & Derived Entity/Reconciliation State
  discoveredWorkspaces: WorkspaceDescriptor[];
  recentWorkspaces: WorkspaceDescriptor[];
  activeWorkspace: WorkspaceDescriptor | null;
  snapshot: DatabaseSnapshot | null;
  entities: EntityRecord[];
  reconciliationIssues: ReconciliationIssue[];
  reconciliationCounts: Record<EntityType, number>;
  pendingLink: WorkspaceLinkParams | null;
  accessBlocked: AccessBlockedState | null;
  applicationsFolder: SavedApplicationsFolder | null;

  // UI feedback
  busyMessage: string | null;
  errorMessage: string | null;
  toastMessage: string | null;

  // UI setters
  setActiveTab: (tab: ActiveTab) => void;
  setSelectedOrderId: (id: string | null) => void;
  openOrderDetail: (orderId: string, focus?: { type: 'shipment' | 'return'; id: string }) => void;
  openShipmentDetail: (shipmentId: string) => void;
  openReturnDetail: (returnId: string) => void;
  closeShipmentDetail: () => void;
  closeReturnDetail: () => void;
  clearOrderFocusTarget: () => void;
  setNewOrderSheetOpen: (open: boolean) => void;
  setConfigModalOpen: (open: boolean) => void;
  openShareModal: (ws?: WorkspaceDescriptor | null) => void;
  closeShareModal: () => void;
  clearPendingLink: () => void;
  dismissAccessBlocked: () => void;
  clearError: () => void;
  clearToast: () => void;

  // Entity & Reconciliation Selectors
  getEntities: (entityType?: EntityType) => EntityRecord[];
  getEntityCandidates: (entityType: EntityType) => EntityCandidate[];
  getReconciliationIssues: (
    entityType?: EntityType,
    options?: { includeIgnored?: boolean },
  ) => ReconciliationIssue[];
  getReconciliationIssueCounts: () => Record<EntityType, number>;
  getEntityReferenceCounts: () => Record<string, EntityReferenceBreakdown>;

  // Auth & Workspace Lifecycle
  restoreSessionIfPresent: () => Promise<void>;
  signInWithGoogle: (
    options?: boolean | { preferRedirect?: boolean; switchAccount?: boolean },
  ) => Promise<void>;
  reconnectGoogle: () => Promise<void>;
  setStaySignedIn: (enabled: boolean) => void;
  checkSessionStatus: () => void;
  syncAuthFromOtherTab: (
    event: { kind: 'refreshed'; token: StoredToken } | { kind: 'signed_out' },
  ) => void;
  signOut: () => void;
  refreshDiscoveredWorkspaces: (knownAppsFolder?: SavedApplicationsFolder | null) => Promise<void>;
  refreshApplicationsFolder: () => Promise<SavedApplicationsFolder | null>;
  bindExistingApplicationsFolder: () => Promise<void>;
  createWorkspace: (options: {
    locationMode: 'applications' | 'custom';
    customParentFolder?: { id: string; name: string };
    folderName: string;
    includeReadme?: boolean;
  }) => Promise<void>;
  openWorkspaceViaPicker: () => Promise<void>;
  openGoogleWorkspaceByLink: (
    link: WorkspaceLinkParams,
    options?: { isAutoRestore?: boolean },
  ) => Promise<void>;
  unlockBlockedWorkspaceViaPicker: () => Promise<void>;
  renameWorkspace: (ws: WorkspaceDescriptor, newName: string) => Promise<boolean>;
  moveWorkspaceToApplications: (ws: WorkspaceDescriptor) => Promise<boolean>;
  moveWorkspaceToPickedFolder: (ws: WorkspaceDescriptor) => Promise<boolean>;
  trashWorkspace: (ws: WorkspaceDescriptor) => Promise<boolean>;
  removeRecentWorkspaceById: (workspaceId: string) => void;
  syncActiveWorkspace: () => Promise<void>;
  closeWorkspace: () => void;

  // Full Phase 2 CRUD actions
  addOrder: (
    input: NewOrderInput,
    options?: { keepSheetOpen?: boolean },
  ) => Promise<string | null>;
  updateOrder: (
    orderId: string,
    patch: Parameters<typeof persistUpdateOrder>[3],
  ) => Promise<void>;
  deleteOrder: (orderId: string) => Promise<void>;

  addItemsToOrder: (orderId: string, items: NewItemInput[]) => Promise<void>;
  updateItem: (
    itemId: string,
    patch: Parameters<typeof persistUpdateItem>[2],
    syncImageToSiblingIds?: string[],
  ) => Promise<void>;
  uploadItemImage: (file: File, orderId?: string) => Promise<string | null>;
  deleteItems: (itemIds: string[]) => Promise<void>;
  setItemsDecision: (itemIds: string[], decision: ItemDecision) => Promise<void>;

  createShipmentForOrder: (
    orderId: string,
    input: Parameters<typeof persistCreateShipmentWithBinding>[2],
    bindings: Array<{ item: ItemRecord; bindQty: number }>,
  ) => Promise<string | null>;
  updateShipment: (
    shipmentId: string,
    patch: Parameters<typeof persistUpdateShipment>[2],
    itemAdjustments?: Array<{ item: ItemRecord; bindQty: number }>,
  ) => Promise<void>;
  updateShipmentStatus: (
    shipmentId: string,
    status: ShipmentStatus,
    dateOrOptions?: string | ShipmentStatusTransitionOptions,
  ) => Promise<boolean>;
  deleteShipment: (shipmentId: string) => Promise<void>;

  createReturnForOrder: (
    orderId: string,
    input: Parameters<typeof persistCreateReturnWithBinding>[2],
    bindings: Array<{ item: ItemRecord; bindQty: number }>,
  ) => Promise<string | null>;
  updateReturn: (returnId: string, patch: ReturnUpdatePatch) => Promise<void>;
  updateReturnStatus: (
    returnId: string,
    status: ReturnStatus,
    options?: ReturnStatusTransitionOptions,
  ) => Promise<boolean>;
  deleteReturn: (returnId: string) => Promise<void>;

  uploadAttachment: (
    orderId: string,
    options: {
      file: File;
      precompressedFile?: File;
      targetType: AttachmentTargetType;
      targetId: string;
      category: AttachmentCategory;
      notes?: string;
      dateStr?: string;
    },
  ) => Promise<AttachmentRecord | null>;
  uploadAttachments: (
    orderId: string,
    items: readonly UploadAttachmentItemInput[],
    options?: { silentSuccessToast?: boolean },
  ) => Promise<{
    uploaded: AttachmentRecord[];
    uploadedDraftIds: string[];
    failed: Array<{ fileName: string; reason: string; clientDraftId?: string }>;
  }>;
  updateAttachment: (
    attachmentId: string,
    patch: AttachmentUpdatePatch,
  ) => Promise<AttachmentRecord | null>;
  deleteAttachment: (attachmentId: string) => Promise<boolean>;

  // Group 5: Entity Catalog CRUD
  createEntity: (input: {
    entity_type: EntityType;
    name: string;
    notes?: string;
  }) => Promise<EntityRecord | null>;
  renameEntity: (entityId: string, newName: string) => Promise<EntityRecord | null>;
  mergeEntities: (sourceEntityId: string, targetEntityId: string) => Promise<boolean>;
  archiveEntity: (entityId: string) => Promise<EntityRecord | null>;
  restoreEntity: (entityId: string) => Promise<EntityRecord | null>;
  unlinkAndRemoveEntity: (entityId: string) => Promise<boolean>;

  // Group 5: RC2 External-Edit Reconciliation Actions
  resolveUnlinkedMerge: (
    issue: UnlinkedReconciliationIssue,
    targetEntityId: string,
  ) => Promise<boolean>;
  resolveUnlinkedCreate: (
    issue: UnlinkedReconciliationIssue,
    customName?: string,
  ) => Promise<EntityRecord | null>;
  resolveMismatchAdopt: (
    issue: MismatchReconciliationIssue,
  ) => Promise<EntityRecord | null>;
  resolveMismatchRevert: (issue: MismatchReconciliationIssue) => Promise<boolean>;
  dismissUnlinkedIssue: (issue: UnlinkedReconciliationIssue) => Promise<boolean>;
}

function setBrowserHash(hash: string) {
  if (typeof window === 'undefined') return;
  const base = `${window.location.pathname}${window.location.search}`;
  window.history.replaceState(null, '', hash ? `${base}${hash}` : base);
}

function handleErrorMessage(err: unknown): { message: string; isSessionExpired: boolean } {
  const msg = err instanceof Error ? err.message : String(err);
  const isSessionExpired = msg.startsWith('SESSION_EXPIRED:');
  return {
    message: isSessionExpired ? msg.replace('SESSION_EXPIRED:', '').trim() : msg,
    isSessionExpired,
  };
}

let restoreSessionPromise: Promise<void> | null = null;

export const useAppStore = create<AppState>((set, get) => ({
  activeTab: 'inbox',
  selectedOrderId: null,
  orderFocusTarget: null,
  activeShipmentId: null,
  activeReturnId: null,
  newOrderSheetOpen: false,
  configModalOpen: false,
  shareModalOpen: false,
  shareTargetWorkspace: null,

  isAuthenticated: false,
  userProfile: null,
  rememberedAccount: getRememberedAccount(),
  staySignedIn: isStaySignedInEnabled(),
  sessionExpired: false,

  discoveredWorkspaces: [],
  recentWorkspaces: loadRecentWorkspaces(),
  activeWorkspace: null,
  snapshot: null,
  entities: [],
  reconciliationIssues: [],
  reconciliationCounts: { ...EMPTY_RECONCILIATION_COUNTS },
  pendingLink: null,
  accessBlocked: null,
  applicationsFolder: getSavedApplicationsFolder(),

  busyMessage: null,
  errorMessage: null,
  toastMessage: null,

  setActiveTab: (tab) => set({ activeTab: tab === 'refunds' ? 'inbox' : tab }),
  setSelectedOrderId: (id) =>
    set({
      selectedOrderId: id,
      orderFocusTarget: id ? get().orderFocusTarget : null,
      activeShipmentId: id ? null : get().activeShipmentId,
      activeReturnId: id ? null : get().activeReturnId,
    }),
  openOrderDetail: (orderId, focus) =>
    set({
      selectedOrderId: orderId,
      activeShipmentId: null,
      activeReturnId: null,
      orderFocusTarget: focus ? { ...focus, nonce: Date.now() } : null,
    }),
  openShipmentDetail: (shipmentId) =>
    set({
      activeShipmentId: shipmentId,
      activeReturnId: null,
      selectedOrderId: null,
      orderFocusTarget: null,
    }),
  openReturnDetail: (returnId) =>
    set({
      activeReturnId: returnId,
      activeShipmentId: null,
      selectedOrderId: null,
      orderFocusTarget: null,
    }),
  closeShipmentDetail: () => set({ activeShipmentId: null }),
  closeReturnDetail: () => set({ activeReturnId: null }),
  clearOrderFocusTarget: () => set({ orderFocusTarget: null }),
  setNewOrderSheetOpen: (open) => set({ newOrderSheetOpen: open }),
  setConfigModalOpen: (open) => set({ configModalOpen: open }),
  openShareModal: (ws) =>
    set({
      shareModalOpen: true,
      shareTargetWorkspace: ws ?? get().activeWorkspace,
    }),
  closeShareModal: () =>
    set({
      shareModalOpen: false,
      shareTargetWorkspace: null,
    }),
  clearPendingLink: () => {
    savePendingWorkspaceLink(null);
    setBrowserHash('');
    set({ pendingLink: null });
  },
  dismissAccessBlocked: () => {
    savePendingWorkspaceLink(null);
    setBrowserHash('');
    set({ accessBlocked: null, pendingLink: null });
  },
  clearError: () => set({ errorMessage: null }),
  clearToast: () => set({ toastMessage: null }),

  getEntities: (entityType) => selectEntities(get().snapshot, entityType),
  getEntityCandidates: (entityType) => selectEntityCandidates(get().snapshot, entityType),
  getReconciliationIssues: (entityType, options) =>
    selectReconciliationIssues(get().snapshot, entityType, options),
  getReconciliationIssueCounts: () => selectReconciliationIssueCounts(get().snapshot),
  getEntityReferenceCounts: () => selectEntityReferenceCounts(get().snapshot),

  restoreSessionIfPresent: async () => {
    if (restoreSessionPromise) return restoreSessionPromise;
    restoreSessionPromise = (async () => {
      preloadGisScript();

      const urlLink = parseWorkspaceLinkFromLocation(window.location.hash, window.location.search);

      // 1. Check OAuth redirect callback hash first (cold-start silent reconnect OR iOS PWA flow)
      try {
        const redirected = await consumeOAuthRedirectHash();
        if (redirected?.kind === 'success') {
          const email = redirected.profile?.email;
          set({
            isAuthenticated: true,
            userProfile: redirected.profile,
            rememberedAccount: getRememberedAccount() ?? redirected.profile,
            sessionExpired: false,
            accessBlocked: null,
            busyMessage: null,
            applicationsFolder: getSavedApplicationsFolder(email),
            toastMessage: redirected.silent
              ? null
              : redirected.profile
                ? fmt(getDict().messages.signedInAs, { email: redirected.profile.email })
                : getDict().messages.signedInOk,
          });
          const savedPending = consumePendingWorkspaceLink() || urlLink;
          const appsFolder = await get().refreshApplicationsFolder();
          await get().refreshDiscoveredWorkspaces(appsFolder);
          if (get().sessionExpired) return;
          if (savedPending) {
            await get().openGoogleWorkspaceByLink(savedPending);
          } else if (get().staySignedIn) {
            const lastWs = getLastWorkspaceLink(email);
            if (lastWs) {
              await get().openGoogleWorkspaceByLink(lastWs, { isAutoRestore: true });
            }
          }
          return;
        }

        if (redirected?.kind === 'silent_failed') {
          // Cold-start `prompt=none` required interaction; calmly fall back to ConnectScreen
          // without losing any explicit shared deep-link or flashing an error banner.
          const preserved = loadPendingWorkspaceLink() || urlLink;
          if (preserved) {
            setBrowserHash(buildWorkspaceHash(preserved));
            set({ pendingLink: preserved });
          }
          set({ busyMessage: null, rememberedAccount: getRememberedAccount() });
          return;
        }
      } catch (err) {
        const { message } = handleErrorMessage(err);
        set({ errorMessage: message, busyMessage: null });
      }

      if (urlLink) {
        set({ pendingLink: urlLink });
      }

      // 2. Restore cached Google session (persisted in localStorage when staySignedIn is ON)
      const cached = syncCachedSessionFromStorage();
      if (cached) {
        const email = cached.profile?.email;
        set({
          isAuthenticated: true,
          userProfile: cached.profile,
          rememberedAccount: getRememberedAccount() ?? cached.profile,
          sessionExpired: false,
          applicationsFolder: getSavedApplicationsFolder(email),
        });
        const appsFolder = await get().refreshApplicationsFolder();
        await get().refreshDiscoveredWorkspaces(appsFolder);
        if (get().sessionExpired) return;

        if (urlLink) {
          await get().openGoogleWorkspaceByLink(urlLink);
        } else if (get().staySignedIn) {
          const lastWs = getLastWorkspaceLink(email);
          if (lastWs) {
            await get().openGoogleWorkspaceByLink(lastWs, { isAutoRestore: true });
          }
        }
        return;
      }

      // 3. Access token expired (>1h), but user stayed signed in previously:
      //    attempt zero-click top-level silent OAuth redirect (`prompt=none` + `login_hint`).
      if (canAttemptSilentReconnect()) {
        if (urlLink) {
          savePendingWorkspaceLink(urlLink, { persistAcrossRedirect: true });
        }
        set({ busyMessage: getDict().messages.autoReconnecting, errorMessage: null });
        if (startSilentOAuthReconnect()) {
          return;
        }
        set({ busyMessage: null });
      }
    })().finally(() => {
      restoreSessionPromise = null;
    });

    return restoreSessionPromise;
  },

  signInWithGoogle: async (options = false) => {
    const opts = typeof options === 'boolean' ? { preferRedirect: options } : options;
    const preferRedirect = Boolean(opts.preferRedirect);
    const switchAccount = Boolean(opts.switchAccount);
    const rememberedEmail = switchAccount
      ? undefined
      : get().rememberedAccount?.email || getRememberedAccount()?.email;

    const currentPending = get().pendingLink;
    if (currentPending) {
      savePendingWorkspaceLink(currentPending, {
        persistAcrossRedirect: preferRedirect || isIosStandalonePwa(),
      });
    }
    set({ busyMessage: getDict().messages.connectingGoogle, errorMessage: null });
    try {
      const { profile } = await requestGoogleAccessToken({
        interactive: true,
        prompt: !switchAccount && rememberedEmail ? '' : 'select_account',
        hint: rememberedEmail,
        preferRedirect,
        switchAccount,
      });
      const prevEmail = get().userProfile?.email;
      const email = profile?.email;
      if (switchAccount || (prevEmail && email && prevEmail !== email)) {
        clearAllAttachmentPreviewCaches();
        clearWorkspaceFolderCaches();
      } else {
        clearNegativeAttachmentPreviewCache();
      }
      set({
        isAuthenticated: true,
        userProfile: profile,
        rememberedAccount: getRememberedAccount() ?? profile,
        sessionExpired: false,
        accessBlocked: null,
        applicationsFolder: getSavedApplicationsFolder(email),
        toastMessage: profile
          ? fmt(getDict().messages.signedInAs, { email: profile.email })
          : getDict().messages.signedInOk,
      });
      const appsFolder = await get().refreshApplicationsFolder();
      await get().refreshDiscoveredWorkspaces(appsFolder);
      if (get().sessionExpired) return;
      const nextLink = get().pendingLink || consumePendingWorkspaceLink();
      if (nextLink) {
        savePendingWorkspaceLink(null);
        await get().openGoogleWorkspaceByLink(nextLink);
      } else if (!switchAccount && get().staySignedIn) {
        const lastWs = getLastWorkspaceLink(email);
        if (lastWs) {
          await get().openGoogleWorkspaceByLink(lastWs, { isAutoRestore: true });
        }
      }
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
    } finally {
      set({ busyMessage: null });
    }
  },

  reconnectGoogle: async () => {
    const ws = get().activeWorkspace;
    if (ws && isIosStandalonePwa()) {
      savePendingWorkspaceLink(buildWorkspaceLinkParams(ws, get().snapshot?.meta), {
        persistAcrossRedirect: true,
      });
    }
    set({ busyMessage: getDict().messages.reconnecting, errorMessage: null });
    try {
      const hint = get().userProfile?.email || get().rememberedAccount?.email;
      const { profile } = await requestGoogleAccessToken({
        interactive: true,
        prompt: '',
        hint,
      });
      const nextProfile = profile ?? get().userProfile;
      clearNegativeAttachmentPreviewCache();
      set({
        isAuthenticated: true,
        userProfile: nextProfile,
        rememberedAccount: getRememberedAccount() ?? nextProfile,
        sessionExpired: false,
        toastMessage: getDict().messages.sessionRefreshed,
      });
    } catch (err) {
      const { message } = handleErrorMessage(err);
      set({ errorMessage: message });
    } finally {
      set({ busyMessage: null });
    }
  },

  setStaySignedIn: (enabled) => {
    setStaySignedInEnabled(enabled);
    const email = get().userProfile?.email;
    if (!enabled) {
      saveLastWorkspaceLink(null, email);
    } else if (get().activeWorkspace) {
      saveLastWorkspaceLink(
        buildWorkspaceLinkParams(get().activeWorkspace!, get().snapshot?.meta),
        email,
      );
    }
    set({
      staySignedIn: enabled,
      rememberedAccount: enabled ? getRememberedAccount() ?? get().userProfile : null,
      toastMessage: enabled
        ? getDict().messages.staySignedInOn
        : getDict().messages.staySignedInOff,
    });
  },

  checkSessionStatus: () => {
    const state = get();
    if (!state.isAuthenticated) return;
    const valid = syncCachedSessionFromStorage();
    if (valid) {
      if (state.sessionExpired) {
        set({
          sessionExpired: false,
          errorMessage: null,
          userProfile: valid.profile ?? state.userProfile,
          rememberedAccount: getRememberedAccount() ?? valid.profile ?? state.rememberedAccount,
        });
      }
    } else if (!state.sessionExpired) {
      set({ sessionExpired: true });
    }
  },

  syncAuthFromOtherTab: (event) => {
    const state = get();
    if (event.kind === 'refreshed') {
      if (!state.isAuthenticated) return;
      set({
        sessionExpired: false,
        errorMessage: state.sessionExpired ? null : state.errorMessage,
        userProfile: event.token.profile ?? state.userProfile,
        rememberedAccount: getRememberedAccount() ?? event.token.profile ?? state.rememberedAccount,
      });
      return;
    }

    if (!state.isAuthenticated && !state.rememberedAccount) return;
    clearAllAttachmentPreviewCaches();
    clearWorkspaceFolderCaches();
    savePendingWorkspaceLink(null);
    setBrowserHash('');
    set({
      isAuthenticated: false,
      userProfile: null,
      rememberedAccount: null,
      sessionExpired: false,
      discoveredWorkspaces: [],
      activeWorkspace: null,
      ...buildSnapshotStatePatch(null),
      pendingLink: null,
      accessBlocked: null,
      applicationsFolder: null,
      shareModalOpen: false,
      shareTargetWorkspace: null,
      selectedOrderId: null,
      orderFocusTarget: null,
      activeShipmentId: null,
      activeReturnId: null,
    });
  },

  signOut: () => {
    const email = get().userProfile?.email || get().rememberedAccount?.email;
    clearAllAttachmentPreviewCaches();
    clearWorkspaceFolderCaches();
    signOutGoogle();
    savePendingWorkspaceLink(null);
    saveLastWorkspaceLink(null, email);
    setBrowserHash('');
    set({
      isAuthenticated: false,
      userProfile: null,
      rememberedAccount: null,
      sessionExpired: false,
      discoveredWorkspaces: [],
      activeWorkspace: null,
      ...buildSnapshotStatePatch(null),
      pendingLink: null,
      accessBlocked: null,
      applicationsFolder: null,
      shareModalOpen: false,
      shareTargetWorkspace: null,
      selectedOrderId: null,
      orderFocusTarget: null,
      activeShipmentId: null,
      activeReturnId: null,
      toastMessage: getDict().messages.signedOut,
    });
  },

  refreshDiscoveredWorkspaces: async (knownAppsFolder) => {
    try {
      const email = get().userProfile?.email;
      const discovered = await listGoogleAppWorkspaces(email, knownAppsFolder);
      set({ discoveredWorkspaces: discovered, recentWorkspaces: loadRecentWorkspaces() });
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
    }
  },

  refreshApplicationsFolder: async () => {
    const email = get().userProfile?.email;
    try {
      const found = await findApplicationsFolder(email);
      const next = found ? { id: found.id, name: found.name } : null;
      set({ applicationsFolder: next });
      return next;
    } catch {
      const cached = getSavedApplicationsFolder(email);
      set({ applicationsFolder: cached });
      return cached;
    }
  },

  bindExistingApplicationsFolder: async () => {
    set({ busyMessage: getDict().messages.pickingFolder, errorMessage: null });
    try {
      const picked = await pickDriveFolder();
      if (!picked) {
        return;
      }
      const email = get().userProfile?.email;
      const prevBound = get().applicationsFolder;
      const bound: SavedApplicationsFolder = { id: picked.id, name: picked.name };
      // S4: When rebinding to a different folder, best-effort untag the previous folder
      // so other devices don't auto-discover the old folder first.
      if (prevBound?.id && prevBound.id !== picked.id) {
        try {
          await untagApplicationsFolder(prevBound.id);
        } catch {
          // Ignore if previous folder is no longer accessible or editable
        }
      }
      // M1: Best-effort tag picked folder with public `properties` + private `appProperties`
      // so other devices and serverless apps can also auto-discover it
      try {
        await tagApplicationsFolder(picked.id);
      } catch {
        // Ignore if user lacks metadata edit permission on the bound folder
      }
      saveApplicationsFolder(bound, email);
      set({
        applicationsFolder: bound,
        toastMessage: fmt(getDict().messages.boundAppsFolder, { name: picked.name }),
      });
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
    } finally {
      set({ busyMessage: null });
    }
  },

  createWorkspace: async (options) => {
    const displayName = options.folderName.trim() || DEFAULT_DB_FOLDER_NAME;
    set({
      busyMessage: fmt(getDict().messages.creatingDb, { name: displayName }),
      errorMessage: null,
    });
    try {
      const email = get().userProfile?.email;
      const { workspace, snapshot, parentFolder } = await createGoogleWorkspace({
        ...options,
        accountEmail: email,
      });
      clearAllAttachmentPreviewCaches();
      clearWorkspaceFolderCaches();
      const linkParams = buildWorkspaceLinkParams(workspace, snapshot.meta);
      setBrowserHash(buildWorkspaceHash(linkParams));
      if (get().staySignedIn) {
        saveLastWorkspaceLink(linkParams, email);
      }
      const nextApps =
        options.locationMode === 'applications' ? parentFolder : get().applicationsFolder;
      set({
        activeWorkspace: workspace,
        ...buildSnapshotStatePatch(snapshot),
        activeTab: 'inbox',
        pendingLink: null,
        accessBlocked: null,
        selectedOrderId: null,
        orderFocusTarget: null,
        activeShipmentId: null,
        activeReturnId: null,
        recentWorkspaces: loadRecentWorkspaces(),
        applicationsFolder: nextApps,
        toastMessage: fmt(getDict().messages.createdDb, { name: workspace.name }),
      });
      await get().refreshDiscoveredWorkspaces(nextApps);
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
    } finally {
      set({ busyMessage: null });
    }
  },

  openWorkspaceViaPicker: async () => {
    set({ busyMessage: getDict().messages.pickingSheet, errorMessage: null });
    try {
      const file = await pickDriveSpreadsheet();
      if (!file) {
        set({ busyMessage: null });
        return;
      }
      const { discoveredWorkspaces, recentWorkspaces } = get();
      const known =
        discoveredWorkspaces.find((w) => w.id === file.id) ||
        recentWorkspaces.find((w) => w.id === file.id);
      await get().openGoogleWorkspaceByLink(
        known
          ? buildWorkspaceLinkParams(known)
          : { sheetId: file.id, name: file.name },
      );
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
      set({ busyMessage: null });
    }
  },

  openGoogleWorkspaceByLink: async (
    link: WorkspaceLinkParams,
    options?: { isAutoRestore?: boolean },
  ) => {
    const isAutoRestore = Boolean(options?.isAutoRestore);
    set({
      busyMessage: getDict().messages.syncingDb,
      errorMessage: null,
      accessBlocked: null,
      pendingLink: isAutoRestore ? get().pendingLink : link,
    });
    try {
      const email = get().userProfile?.email;
      const prevWorkspaceId = get().activeWorkspace?.id;
      const { workspace, snapshot } = await openGoogleWorkspace(link.sheetId, link, email);
      if (prevWorkspaceId && prevWorkspaceId !== workspace.id) {
        clearAllAttachmentPreviewCaches();
        clearWorkspaceFolderCaches(prevWorkspaceId);
      } else {
        clearNegativeAttachmentPreviewCache();
      }
      const linkParams = buildWorkspaceLinkParams(workspace, snapshot.meta);
      savePendingWorkspaceLink(null);
      if (get().staySignedIn) {
        saveLastWorkspaceLink(linkParams, email);
      }
      setBrowserHash(buildWorkspaceHash(linkParams));
      set({
        activeWorkspace: workspace,
        ...buildSnapshotStatePatch(snapshot),
        pendingLink: null,
        accessBlocked: null,
        recentWorkspaces: loadRecentWorkspaces(),
        selectedOrderId: null,
        orderFocusTarget: null,
        activeShipmentId: null,
        activeReturnId: null,
        toastMessage: isAutoRestore
          ? get().toastMessage
          : workspace.canEdit
            ? fmt(getDict().messages.openedDb, { name: workspace.name })
            : fmt(getDict().messages.openedDbRo, { name: workspace.name }),
      });
    } catch (err) {
      if (err instanceof WorkspaceAccessError) {
        if (isAutoRestore) {
          saveLastWorkspaceLink(null, get().userProfile?.email);
          return;
        }
        set({
          accessBlocked: {
            link: err.link,
            code: err.code,
            status: err.status,
            rawMessage: err.message,
            unlockAttempt: 'none',
          },
          activeWorkspace: null,
          ...buildSnapshotStatePatch(null),
          pendingLink: err.link,
          errorMessage: null,
        });
        return;
      }
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
    } finally {
      set({ busyMessage: null });
    }
  },

  unlockBlockedWorkspaceViaPicker: async () => {
    const blocked = get().accessBlocked;
    if (!blocked) return;

    const ids = Array.from(
      new Set(
        [
          blocked.link.sheetId,
          blocked.link.folderId,
          blocked.link.imagesFolderId,
          blocked.link.attachmentsFolderId,
        ].filter((v): v is string => Boolean(v)),
      ),
    );

    set({ busyMessage: getDict().messages.unlockingShared, errorMessage: null });
    try {
      const picked = await pickSpecificDriveFiles(ids);
      if (picked && picked.length > 0) {
        clearNegativeAttachmentPreviewCache();
        await get().openGoogleWorkspaceByLink(blocked.link);
        const stillBlocked = get().accessBlocked;
        if (stillBlocked) {
          set({
            accessBlocked: { ...stillBlocked, unlockAttempt: 'picked_still_blocked' },
          });
        }
      } else {
        set({
          accessBlocked: { ...blocked, unlockAttempt: 'empty_or_cancelled' },
        });
      }
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
    } finally {
      set({ busyMessage: null });
    }
  },

  renameWorkspace: async (ws, newName) => {
    const clean = newName.trim();
    if (!clean) return false;
    set({ busyMessage: getDict().messages.renamingDb, errorMessage: null });
    try {
      const updated = await renameGoogleWorkspace(ws, clean);
      const isCurrent = get().activeWorkspace?.id === ws.id;
      if (isCurrent) {
        const nextLink = buildWorkspaceLinkParams(updated, get().snapshot?.meta);
        setBrowserHash(buildWorkspaceHash(nextLink));
        if (get().staySignedIn) {
          saveLastWorkspaceLink(nextLink, get().userProfile?.email);
        }
      }
      set({
        activeWorkspace: isCurrent ? updated : get().activeWorkspace,
        shareTargetWorkspace:
          get().shareTargetWorkspace?.id === ws.id ? updated : get().shareTargetWorkspace,
        discoveredWorkspaces: get().discoveredWorkspaces.map((item) =>
          item.id === ws.id ? { ...item, ...updated } : item,
        ),
        recentWorkspaces: loadRecentWorkspaces(),
        toastMessage: fmt(getDict().messages.renamedDb, { name: updated.name }),
      });
      return true;
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
      return false;
    } finally {
      set({ busyMessage: null });
    }
  },

  moveWorkspaceToApplications: async (ws) => {
    set({ busyMessage: getDict().messages.movingDb, errorMessage: null });
    try {
      const email = get().userProfile?.email;
      const apps = await ensureApplicationsFolder(email);
      const target = { id: apps.id, name: apps.name };
      const updated = await moveGoogleWorkspace(ws, target);
      const isCurrent = get().activeWorkspace?.id === ws.id;
      set({
        applicationsFolder: target,
        activeWorkspace: isCurrent ? updated : get().activeWorkspace,
        shareTargetWorkspace:
          get().shareTargetWorkspace?.id === ws.id ? updated : get().shareTargetWorkspace,
        discoveredWorkspaces: get().discoveredWorkspaces.map((item) =>
          item.id === ws.id ? { ...item, ...updated } : item,
        ),
        recentWorkspaces: loadRecentWorkspaces(),
        toastMessage: fmt(getDict().messages.movedDb, {
          name: updated.name,
          target: target.name,
        }),
      });
      return true;
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
      return false;
    } finally {
      set({ busyMessage: null });
    }
  },

  moveWorkspaceToPickedFolder: async (ws) => {
    set({ busyMessage: getDict().messages.pickingFolder, errorMessage: null });
    try {
      const picked = await pickDriveFolder();
      if (!picked) {
        return false;
      }
      set({ busyMessage: getDict().messages.movingDb });
      const target = { id: picked.id, name: picked.name };
      const updated = await moveGoogleWorkspace(ws, target);
      const isCurrent = get().activeWorkspace?.id === ws.id;
      set({
        activeWorkspace: isCurrent ? updated : get().activeWorkspace,
        shareTargetWorkspace:
          get().shareTargetWorkspace?.id === ws.id ? updated : get().shareTargetWorkspace,
        discoveredWorkspaces: get().discoveredWorkspaces.map((item) =>
          item.id === ws.id ? { ...item, ...updated } : item,
        ),
        recentWorkspaces: loadRecentWorkspaces(),
        toastMessage: fmt(getDict().messages.movedDb, {
          name: updated.name,
          target: target.name,
        }),
      });
      return true;
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
      return false;
    } finally {
      set({ busyMessage: null });
    }
  },

  trashWorkspace: async (ws) => {
    set({ busyMessage: getDict().messages.trashingDb, errorMessage: null });
    try {
      await trashGoogleWorkspace(ws);
      const email = get().userProfile?.email;
      const isCurrent = get().activeWorkspace?.id === ws.id;
      if (isCurrent) {
        clearAllAttachmentPreviewCaches();
        clearWorkspaceFolderCaches(ws.id);
        setBrowserHash('');
      }
      if (isCurrent || getLastWorkspaceLink(email)?.sheetId === ws.id) {
        saveLastWorkspaceLink(null, email);
      }
      set({
        activeWorkspace: isCurrent ? null : get().activeWorkspace,
        ...(isCurrent ? buildSnapshotStatePatch(null) : {}),
        selectedOrderId: isCurrent ? null : get().selectedOrderId,
        orderFocusTarget: isCurrent ? null : get().orderFocusTarget,
        activeShipmentId: isCurrent ? null : get().activeShipmentId,
        activeReturnId: isCurrent ? null : get().activeReturnId,
        shareModalOpen: get().shareTargetWorkspace?.id === ws.id ? false : get().shareModalOpen,
        shareTargetWorkspace:
          get().shareTargetWorkspace?.id === ws.id ? null : get().shareTargetWorkspace,
        discoveredWorkspaces: get().discoveredWorkspaces.filter((item) => item.id !== ws.id),
        recentWorkspaces: loadRecentWorkspaces(),
        toastMessage: fmt(getDict().messages.trashedDb, { name: ws.name }),
      });
      return true;
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
      return false;
    } finally {
      set({ busyMessage: null });
    }
  },

  removeRecentWorkspaceById: (workspaceId) => {
    const next = removeRecentWorkspace(workspaceId);
    set({
      recentWorkspaces: next,
      toastMessage: getDict().messages.removedRecent,
    });
  },

  syncActiveWorkspace: async () => {
    const ws = get().activeWorkspace;
    if (!ws) return;
    await get().openGoogleWorkspaceByLink(buildWorkspaceLinkParams(ws, get().snapshot?.meta));
  },

  closeWorkspace: () => {
    const wsId = get().activeWorkspace?.id;
    clearAllAttachmentPreviewCaches();
    clearWorkspaceFolderCaches(wsId);
    saveLastWorkspaceLink(null, get().userProfile?.email);
    setBrowserHash('');
    set({
      activeWorkspace: null,
      ...buildSnapshotStatePatch(null),
      pendingLink: null,
      accessBlocked: null,
      selectedOrderId: null,
      orderFocusTarget: null,
      activeShipmentId: null,
      activeReturnId: null,
    });
  },

  addOrder: async (input, options) => {
    const { activeWorkspace, snapshot } = get();
    if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit) return null;
    set({ busyMessage: getDict().messages.savingOrder, errorMessage: null });
    try {
      const { order, items, nextMeta, createdEntities } = await persistNewOrder(
        activeWorkspace,
        snapshot,
        input,
      );
      const nextSnapshot: DatabaseSnapshot = {
        ...snapshot,
        meta: nextMeta,
        orders: [order, ...snapshot.orders],
        items: [...snapshot.items, ...items],
        entities: mergeCreatedEntities(snapshot.entities, createdEntities),
      };
      set({
        ...buildSnapshotStatePatch(nextSnapshot),
        ...(options?.keepSheetOpen
          ? {}
          : { selectedOrderId: order.order_id, newOrderSheetOpen: false }),
        toastMessage: fmt(getDict().messages.createdOrder, { merchant: order.merchant }),
      });
      return order.order_id;
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
      return null;
    } finally {
      set({ busyMessage: null });
    }
  },

  updateOrder: async (orderId, patch) => {
    const { activeWorkspace, snapshot } = get();
    if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit) return;
    const existing = snapshot.orders.find((o) => o.order_id === orderId);
    if (!existing) return;

    set({ busyMessage: getDict().messages.updatingOrder, errorMessage: null });
    try {
      const { order, nextMeta, createdEntities } = await persistUpdateOrder(
        activeWorkspace,
        snapshot,
        existing,
        patch,
      );
      const nextSnapshot: DatabaseSnapshot = {
        ...snapshot,
        meta: nextMeta,
        orders: snapshot.orders.map((o) => (o.order_id === orderId ? order : o)),
        entities: mergeCreatedEntities(snapshot.entities, createdEntities),
      };
      set({
        ...buildSnapshotStatePatch(nextSnapshot),
        toastMessage: getDict().messages.updatedOrder,
      });
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
    } finally {
      set({ busyMessage: null });
    }
  },

  deleteOrder: async (orderId) => {
    const { activeWorkspace, snapshot } = get();
    if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit) return;
    set({ busyMessage: getDict().messages.deletingOrder, errorMessage: null });
    try {
      await persistDeleteOrderCascade(activeWorkspace, snapshot, orderId);
      const nextSnapshot: DatabaseSnapshot = {
        ...snapshot,
        orders: snapshot.orders.filter((o) => o.order_id !== orderId),
        items: snapshot.items.filter((i) => i.order_id !== orderId),
        shipments: snapshot.shipments.filter((s) => s.order_id !== orderId),
        returns: snapshot.returns.filter((r) => r.order_id !== orderId),
        attachments: snapshot.attachments.filter((a) => a.order_id !== orderId),
      };
      set({
        ...buildSnapshotStatePatch(nextSnapshot),
        selectedOrderId: get().selectedOrderId === orderId ? null : get().selectedOrderId,
        activeShipmentId: null,
        activeReturnId: null,
        orderFocusTarget: null,
        toastMessage: getDict().messages.deletedOrder,
      });
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
    } finally {
      set({ busyMessage: null });
    }
  },

  addItemsToOrder: async (orderId, newItems) => {
    const { activeWorkspace, snapshot } = get();
    if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit) return;
    set({ busyMessage: getDict().messages.addingItems, errorMessage: null });
    try {
      const created = await persistAddItemsToOrder(activeWorkspace, orderId, newItems);
      const nextSnapshot: DatabaseSnapshot = {
        ...snapshot,
        items: [...snapshot.items, ...created],
      };
      set({
        ...buildSnapshotStatePatch(nextSnapshot),
        toastMessage: fmt(getDict().messages.addedItems, { count: created.length }),
      });
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
    } finally {
      set({ busyMessage: null });
    }
  },

  updateItem: async (itemId, patch, syncImageToSiblingIds = []) => {
    const { activeWorkspace, snapshot } = get();
    if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit) return;
    const existing = snapshot.items.find((i) => i.item_id === itemId);
    if (!existing) return;

    const siblingIdSet = new Set(syncImageToSiblingIds);
    const siblings = snapshot.items.filter((i) => siblingIdSet.has(i.item_id));

    set({ busyMessage: getDict().messages.updatingItem, errorMessage: null });
    try {
      const updatedRows = await persistUpdateItem(activeWorkspace, existing, patch, siblings);
      const updatedMap = new Map(updatedRows.map((u) => [u.item_id, u]));
      const nextSnapshot: DatabaseSnapshot = {
        ...snapshot,
        items: snapshot.items.map((i) => updatedMap.get(i.item_id) ?? i),
      };
      set({
        ...buildSnapshotStatePatch(nextSnapshot),
        toastMessage:
          updatedRows.length > 1
            ? fmt(getDict().messages.updatedItemSyncedImage, { count: updatedRows.length - 1 })
            : getDict().messages.updatedItem,
      });
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
    } finally {
      set({ busyMessage: null });
    }
  },

  uploadItemImage: async (file, orderId) => {
    const { activeWorkspace, snapshot } = get();
    if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit) return null;
    const order = orderId ? snapshot.orders.find((o) => o.order_id === orderId) : undefined;
    set({
      busyMessage:
        activeWorkspace.mode === 'google'
          ? getDict().messages.compressingImage
          : getDict().messages.uploadingImage,
      errorMessage: null,
    });
    try {
      const { imageUrl, updatedOrder, updatedMeta } = await persistUploadItemImage(
        activeWorkspace,
        snapshot.meta,
        file,
        order,
      );
      const latestSnapshot = get().snapshot;
      const latestWorkspace = get().activeWorkspace;
      if (!latestSnapshot || !latestWorkspace || latestWorkspace.id !== activeWorkspace.id) {
        return null;
      }
      if (updatedOrder || updatedMeta) {
        const nextSnapshot: DatabaseSnapshot = {
          ...latestSnapshot,
          meta: updatedMeta ?? latestSnapshot.meta,
          orders: updatedOrder
            ? latestSnapshot.orders.map((o) =>
                o.order_id === updatedOrder.order_id
                  ? {
                      ...o,
                      attachments_folder_id: updatedOrder.attachments_folder_id,
                      updated_at: updatedOrder.updated_at,
                    }
                  : o,
              )
            : latestSnapshot.orders,
        };

        let nextWorkspace = latestWorkspace;
        if (
          updatedMeta &&
          (updatedMeta.images_folder_id !== latestWorkspace.imagesFolderId ||
            updatedMeta.attachments_folder_id !== latestWorkspace.attachmentsFolderId)
        ) {
          nextWorkspace = {
            ...latestWorkspace,
            imagesFolderId: updatedMeta.images_folder_id || latestWorkspace.imagesFolderId,
            attachmentsFolderId:
              updatedMeta.attachments_folder_id || latestWorkspace.attachmentsFolderId,
          };
          if (nextWorkspace.mode === 'google') {
            const linkParams = buildWorkspaceLinkParams(nextWorkspace, nextSnapshot.meta);
            setBrowserHash(buildWorkspaceHash(linkParams));
            if (get().staySignedIn) {
              saveLastWorkspaceLink(linkParams, get().userProfile?.email);
            }
          }
        }

        set({ ...buildSnapshotStatePatch(nextSnapshot), activeWorkspace: nextWorkspace });
      }
      set({ toastMessage: getDict().messages.imageReady });
      return imageUrl;
    } catch (err) {
      if (get().activeWorkspace?.id !== activeWorkspace.id) return null;
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
      return null;
    } finally {
      set({ busyMessage: null });
    }
  },

  deleteItems: async (itemIds) => {
    const { activeWorkspace, snapshot } = get();
    if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit || itemIds.length === 0) return;
    const idSet = new Set(itemIds);
    const boundAttachments = snapshot.attachments.filter(
      (a) => a.target_type === 'item' && idSet.has(a.target_id),
    );
    set({ busyMessage: getDict().messages.deletingItems, errorMessage: null });
    try {
      const reparented = await persistReparentAttachmentsToOrder(activeWorkspace, boundAttachments);
      const reparentedById = new Map(reparented.map((a) => [a.attachment_id, a]));
      await persistDeleteItems(activeWorkspace, itemIds);
      const latestSnapshot = get().snapshot ?? snapshot;
      const nextSnapshot: DatabaseSnapshot = {
        ...latestSnapshot,
        items: latestSnapshot.items.filter((i) => !idSet.has(i.item_id)),
        attachments: latestSnapshot.attachments.map(
          (a) => reparentedById.get(a.attachment_id) ?? a,
        ),
      };
      set({
        ...buildSnapshotStatePatch(nextSnapshot),
        toastMessage: fmt(getDict().messages.deletedItems, { count: itemIds.length }),
      });
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
    } finally {
      set({ busyMessage: null });
    }
  },

  setItemsDecision: async (itemIds, decision) => {
    const { activeWorkspace, snapshot } = get();
    if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit) return;
    const idSet = new Set(itemIds);
    const targets = snapshot.items.filter((i) => idSet.has(i.item_id));
    if (targets.length === 0) return;

    set({ busyMessage: getDict().messages.updatingDecisions, errorMessage: null });
    try {
      const updated = await persistItemDecisions(activeWorkspace, targets, decision);
      const updatedMap = new Map(updated.map((u) => [u.item_id, u]));
      const nextSnapshot: DatabaseSnapshot = {
        ...snapshot,
        items: snapshot.items.map((i) => updatedMap.get(i.item_id) ?? i),
      };
      set({
        ...buildSnapshotStatePatch(nextSnapshot),
        toastMessage: getDict().messages.updatedDecisions,
      });
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
    } finally {
      set({ busyMessage: null });
    }
  },

  createShipmentForOrder: async (orderId, input, bindings) => {
    const { activeWorkspace, snapshot } = get();
    if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit) return null;
    set({ busyMessage: getDict().messages.creatingShipment, errorMessage: null });
    try {
      const { shipment, updatedItems, splitNewItems, createdEntities } =
        await persistCreateShipmentWithBinding(
          activeWorkspace,
          orderId,
          input,
          bindings,
          snapshot,
        );
      const updatedMap = new Map(updatedItems.map((u) => [u.item_id, u]));
      const nextSnapshot: DatabaseSnapshot = {
        ...snapshot,
        shipments: [...snapshot.shipments, shipment],
        items: [...snapshot.items.map((i) => updatedMap.get(i.item_id) ?? i), ...splitNewItems],
        entities: mergeCreatedEntities(snapshot.entities, createdEntities),
      };
      set({
        ...buildSnapshotStatePatch(nextSnapshot),
        toastMessage:
          splitNewItems.length > 0
            ? fmt(getDict().messages.createdShipmentSplit, { count: splitNewItems.length })
            : getDict().messages.createdShipment,
      });
      return shipment.shipment_id;
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
      return null;
    } finally {
      set({ busyMessage: null });
    }
  },

  updateShipment: async (shipmentId, patch, itemAdjustments) => {
    const { activeWorkspace, snapshot } = get();
    if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit) return;
    const existing = snapshot.shipments.find((s) => s.shipment_id === shipmentId);
    if (!existing) return;

    set({ busyMessage: getDict().messages.updatingShipment, errorMessage: null });
    try {
      const { shipment: updated, updatedItems, splitNewItems, createdEntities } =
        await persistUpdateShipment(activeWorkspace, existing, patch, itemAdjustments, snapshot);
      const updatedItemMap = new Map(updatedItems.map((u) => [u.item_id, u]));
      const nextSnapshot: DatabaseSnapshot = {
        ...snapshot,
        shipments: snapshot.shipments.map((s) => (s.shipment_id === shipmentId ? updated : s)),
        items: [
          ...snapshot.items.map((i) => updatedItemMap.get(i.item_id) ?? i),
          ...splitNewItems,
        ],
        entities: mergeCreatedEntities(snapshot.entities, createdEntities),
      };
      set({
        ...buildSnapshotStatePatch(nextSnapshot),
        toastMessage: getDict().messages.updatedShipment,
      });
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
    } finally {
      set({ busyMessage: null });
    }
  },

  updateShipmentStatus: async (shipmentId, status, dateOrOptions) => {
    const { activeWorkspace, snapshot } = get();
    if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit) return false;
    const target = snapshot.shipments.find((s) => s.shipment_id === shipmentId);
    if (!target) return false;

    set({ busyMessage: getDict().messages.updatingShipmentStatus, errorMessage: null });
    try {
      const {
        shipment: updated,
        createdEntities,
        nextMeta,
      } = await persistShipmentStatusChangeWithEntities(
        activeWorkspace,
        snapshot,
        target,
        status,
        dateOrOptions,
      );
      const nextSnapshot: DatabaseSnapshot = {
        ...snapshot,
        meta: nextMeta,
        shipments: snapshot.shipments.map((s) => (s.shipment_id === shipmentId ? updated : s)),
        entities: mergeCreatedEntities(snapshot.entities, createdEntities),
      };
      set({
        ...buildSnapshotStatePatch(nextSnapshot),
        toastMessage:
          status === 'delivered'
            ? getDict().messages.markedDelivered
            : getDict().messages.updatedShipmentStatus,
      });
      return true;
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
      return false;
    } finally {
      set({ busyMessage: null });
    }
  },

  deleteShipment: async (shipmentId) => {
    const { activeWorkspace, snapshot } = get();
    if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit) return;
    const boundItems = snapshot.items.filter((i) => i.shipment_id === shipmentId);
    const boundAttachments = snapshot.attachments.filter(
      (a) => a.target_type === 'shipment' && a.target_id === shipmentId,
    );

    set({ busyMessage: getDict().messages.deletingShipment, errorMessage: null });
    try {
      const unbound = await persistDeleteShipment(activeWorkspace, shipmentId, boundItems);
      const reparented = await persistReparentAttachmentsToOrder(activeWorkspace, boundAttachments);
      const unboundMap = new Map(unbound.map((u) => [u.item_id, u]));
      const reparentedMap = new Map(reparented.map((a) => [a.attachment_id, a]));
      const nextSnapshot: DatabaseSnapshot = {
        ...snapshot,
        shipments: snapshot.shipments.filter((s) => s.shipment_id !== shipmentId),
        items: snapshot.items.map((i) => unboundMap.get(i.item_id) ?? i),
        attachments: snapshot.attachments.map((a) => reparentedMap.get(a.attachment_id) ?? a),
      };
      set({
        ...buildSnapshotStatePatch(nextSnapshot),
        activeShipmentId: get().activeShipmentId === shipmentId ? null : get().activeShipmentId,
        toastMessage: getDict().messages.deletedShipment,
      });
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
    } finally {
      set({ busyMessage: null });
    }
  },

  createReturnForOrder: async (orderId, input, bindings) => {
    const { activeWorkspace, snapshot } = get();
    if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit) return null;
    set({ busyMessage: getDict().messages.creatingReturn, errorMessage: null });
    try {
      const { ret, updatedItems, splitNewItems, createdEntities } =
        await persistCreateReturnWithBinding(activeWorkspace, orderId, input, bindings, snapshot);
      const updatedMap = new Map(updatedItems.map((u) => [u.item_id, u]));
      const nextSnapshot: DatabaseSnapshot = {
        ...snapshot,
        returns: [...snapshot.returns, ret],
        items: [...snapshot.items.map((i) => updatedMap.get(i.item_id) ?? i), ...splitNewItems],
        entities: mergeCreatedEntities(snapshot.entities, createdEntities),
      };
      set({
        ...buildSnapshotStatePatch(nextSnapshot),
        toastMessage:
          splitNewItems.length > 0
            ? fmt(getDict().messages.createdReturnSplit, { count: splitNewItems.length })
            : getDict().messages.createdReturn,
      });
      return ret.return_id;
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
      return null;
    } finally {
      set({ busyMessage: null });
    }
  },

  updateReturn: async (returnId, patch) => {
    const { activeWorkspace, snapshot } = get();
    if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit) return;
    const existing = snapshot.returns.find((r) => r.return_id === returnId);
    if (!existing) return;

    set({ busyMessage: getDict().messages.updatingReturn, errorMessage: null });
    try {
      const {
        ret: updated,
        createdEntities,
        nextMeta,
      } = await persistUpdateReturnWithEntities(activeWorkspace, snapshot, existing, patch);
      const nextSnapshot: DatabaseSnapshot = {
        ...snapshot,
        meta: nextMeta,
        returns: snapshot.returns.map((r) => (r.return_id === returnId ? updated : r)),
        entities: mergeCreatedEntities(snapshot.entities, createdEntities),
      };
      set({
        ...buildSnapshotStatePatch(nextSnapshot),
        toastMessage: getDict().messages.updatedReturn,
      });
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
    } finally {
      set({ busyMessage: null });
    }
  },

  updateReturnStatus: async (returnId, status, options) => {
    const { activeWorkspace, snapshot } = get();
    if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit) return false;
    const target = snapshot.returns.find((r) => r.return_id === returnId);
    if (!target) return false;

    set({ busyMessage: getDict().messages.updatingReturnStatus, errorMessage: null });
    try {
      const {
        ret: updated,
        createdEntities,
        nextMeta,
      } = await persistReturnStatusChangeWithEntities(
        activeWorkspace,
        snapshot,
        target,
        status,
        options,
      );
      const nextSnapshot: DatabaseSnapshot = {
        ...snapshot,
        meta: nextMeta,
        returns: snapshot.returns.map((r) => (r.return_id === returnId ? updated : r)),
        entities: mergeCreatedEntities(snapshot.entities, createdEntities),
      };
      set({
        ...buildSnapshotStatePatch(nextSnapshot),
        toastMessage:
          status === 'refunded'
            ? getDict().messages.markedRefunded
            : getDict().messages.updatedReturnStatus,
      });
      return true;
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
      return false;
    } finally {
      set({ busyMessage: null });
    }
  },

  deleteReturn: async (returnId) => {
    const { activeWorkspace, snapshot } = get();
    if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit) return;
    const boundItems = snapshot.items.filter((i) => i.return_id === returnId);
    const boundAttachments = snapshot.attachments.filter(
      (a) => a.target_type === 'return' && a.target_id === returnId,
    );

    set({ busyMessage: getDict().messages.deletingReturn, errorMessage: null });
    try {
      const unbound = await persistDeleteReturn(activeWorkspace, returnId, boundItems);
      const reparented = await persistReparentAttachmentsToOrder(activeWorkspace, boundAttachments);
      const unboundMap = new Map(unbound.map((u) => [u.item_id, u]));
      const reparentedMap = new Map(reparented.map((a) => [a.attachment_id, a]));
      const nextSnapshot: DatabaseSnapshot = {
        ...snapshot,
        returns: snapshot.returns.filter((r) => r.return_id !== returnId),
        items: snapshot.items.map((i) => unboundMap.get(i.item_id) ?? i),
        attachments: snapshot.attachments.map((a) => reparentedMap.get(a.attachment_id) ?? a),
      };
      set({
        ...buildSnapshotStatePatch(nextSnapshot),
        activeReturnId: get().activeReturnId === returnId ? null : get().activeReturnId,
        toastMessage: getDict().messages.deletedReturn,
      });
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
    } finally {
      set({ busyMessage: null });
    }
  },

  uploadAttachment: async (orderId, options) => {
    const { activeWorkspace, snapshot, userProfile } = get();
    if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit) return null;
    const order = snapshot.orders.find((o) => o.order_id === orderId);
    if (!order) return null;

    set({
      busyMessage: fmt(getDict().messages.uploadingAttachment, { name: options.file.name }),
      errorMessage: null,
    });
    try {
      const { attachment, updatedOrder, updatedMeta } = await persistUploadOrderAttachment(
        activeWorkspace,
        snapshot.meta,
        order,
        {
          ...options,
          uploadedBy: userProfile?.email || 'demo@local',
          snapshot,
        },
      );
      const latestSnapshot = get().snapshot;
      const latestWorkspace = get().activeWorkspace;
      if (!latestSnapshot || !latestWorkspace || latestWorkspace.id !== activeWorkspace.id) {
        return null;
      }
      const nextSnapshot: DatabaseSnapshot = {
        ...latestSnapshot,
        meta: updatedMeta ?? latestSnapshot.meta,
        orders: updatedOrder
          ? latestSnapshot.orders.map((o) =>
              o.order_id === orderId
                ? {
                    ...o,
                    attachments_folder_id: updatedOrder.attachments_folder_id,
                    updated_at: updatedOrder.updated_at,
                  }
                : o,
            )
          : latestSnapshot.orders,
        attachments: [...latestSnapshot.attachments, attachment],
      };
      const metaChanged =
        Boolean(updatedMeta) &&
        updatedMeta!.attachments_folder_id !== latestWorkspace.attachmentsFolderId;
      const nextWorkspace = metaChanged
        ? {
            ...latestWorkspace,
            attachmentsFolderId:
              updatedMeta!.attachments_folder_id || latestWorkspace.attachmentsFolderId,
          }
        : latestWorkspace;
      if (metaChanged && nextWorkspace.mode === 'google') {
        const linkParams = buildWorkspaceLinkParams(nextWorkspace, nextSnapshot.meta);
        setBrowserHash(buildWorkspaceHash(linkParams));
        if (get().staySignedIn) {
          saveLastWorkspaceLink(linkParams, get().userProfile?.email);
        }
      }
      set({
        activeWorkspace: nextWorkspace,
        ...buildSnapshotStatePatch(nextSnapshot),
        toastMessage: fmt(getDict().messages.uploadedAttachment, { name: attachment.file_name }),
      });
      return attachment;
    } catch (err) {
      if (get().activeWorkspace?.id !== activeWorkspace.id) return null;
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
      return null;
    } finally {
      set({ busyMessage: null });
    }
  },

  uploadAttachments: async (orderId, items, options) => {
    const { activeWorkspace, snapshot, userProfile } = get();
    if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit || items.length === 0) {
      return { uploaded: [], uploadedDraftIds: [], failed: [] };
    }
    const order = snapshot.orders.find((o) => o.order_id === orderId);
    if (!order) return { uploaded: [], uploadedDraftIds: [], failed: [] };

    set({
      busyMessage:
        items.length === 1
          ? fmt(getDict().messages.uploadingAttachment, { name: items[0].file.name })
          : fmt(getDict().messages.uploadingAttachments, { count: items.length }),
      errorMessage: null,
    });
    try {
      const { uploaded, uploadedDraftIds, failed, updatedOrder, updatedMeta } =
        await persistUploadOrderAttachments(activeWorkspace, snapshot.meta, order, items, {
          uploadedBy: userProfile?.email || 'demo@local',
          snapshot,
        });
      const latestSnapshot = get().snapshot;
      const latestWorkspace = get().activeWorkspace;
      if (!latestSnapshot || !latestWorkspace || latestWorkspace.id !== activeWorkspace.id) {
        return { uploaded: [], uploadedDraftIds: [], failed: [] };
      }
      const nextSnapshot: DatabaseSnapshot = {
        ...latestSnapshot,
        meta: updatedMeta ?? latestSnapshot.meta,
        orders: updatedOrder
          ? latestSnapshot.orders.map((o) =>
              o.order_id === orderId
                ? {
                    ...o,
                    attachments_folder_id: updatedOrder.attachments_folder_id,
                    updated_at: updatedOrder.updated_at,
                  }
                : o,
            )
          : latestSnapshot.orders,
        attachments: [...latestSnapshot.attachments, ...uploaded],
      };
      const metaChanged =
        Boolean(updatedMeta) &&
        updatedMeta!.attachments_folder_id !== latestWorkspace.attachmentsFolderId;
      const nextWorkspace = metaChanged
        ? {
            ...latestWorkspace,
            attachmentsFolderId:
              updatedMeta!.attachments_folder_id || latestWorkspace.attachmentsFolderId,
          }
        : latestWorkspace;
      if (metaChanged && nextWorkspace.mode === 'google') {
        const linkParams = buildWorkspaceLinkParams(nextWorkspace, nextSnapshot.meta);
        setBrowserHash(buildWorkspaceHash(linkParams));
        if (get().staySignedIn) {
          saveLastWorkspaceLink(linkParams, get().userProfile?.email);
        }
      }

      let toastMessage: string | null = get().toastMessage;
      let errorMessage: string | null = null;
      const failureDetail = failed.map((f) => `${f.fileName}: ${f.reason}`).join(' · ');

      if (failed.length > 0) {
        if (options?.silentSuccessToast) {
          // Never leave a green status-success toast masking attachment upload failures
          toastMessage = null;
          const prefix = fmt(getDict().messages.statusUpdatedAttachmentFailed, {
            failed: failed.length,
          });
          errorMessage = failureDetail ? `${prefix} (${failureDetail})` : prefix;
        } else if (uploaded.length > 0) {
          toastMessage = fmt(getDict().messages.partialUploadAttachments, {
            uploaded: uploaded.length,
            failed: failed.length,
          });
          errorMessage = failureDetail;
        } else {
          toastMessage = null;
          errorMessage = failureDetail;
        }
      } else if (uploaded.length > 0 && !options?.silentSuccessToast) {
        toastMessage =
          uploaded.length === 1
            ? fmt(getDict().messages.uploadedAttachment, { name: uploaded[0].file_name })
            : fmt(getDict().messages.uploadedAttachments, { count: uploaded.length });
      }

      set({
        activeWorkspace: nextWorkspace,
        ...buildSnapshotStatePatch(nextSnapshot),
        toastMessage,
        ...(errorMessage ? { errorMessage } : {}),
      });
      return { uploaded, uploadedDraftIds, failed };
    } catch (err) {
      if (get().activeWorkspace?.id !== activeWorkspace.id) {
        return { uploaded: [], uploadedDraftIds: [], failed: [] };
      }
      const { message, isSessionExpired } = handleErrorMessage(err);
      const errorMessage = options?.silentSuccessToast
        ? `${fmt(getDict().messages.statusUpdatedAttachmentFailed, { failed: items.length })} (${message})`
        : message;
      set({
        errorMessage,
        sessionExpired: isSessionExpired,
        ...(options?.silentSuccessToast ? { toastMessage: null } : {}),
      });
      return {
        uploaded: [],
        uploadedDraftIds: [],
        failed: items.map((item) => ({
          fileName: item.file.name,
          reason: message,
          clientDraftId: item.clientDraftId,
        })),
      };
    } finally {
      set({ busyMessage: null });
    }
  },

  updateAttachment: async (attachmentId, patch) => {
    const { activeWorkspace, snapshot } = get();
    if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit) return null;
    const existing = snapshot.attachments.find((a) => a.attachment_id === attachmentId);
    if (!existing) return null;

    set({ busyMessage: getDict().messages.updatingAttachment, errorMessage: null });
    try {
      const updated = await persistUpdateAttachment(activeWorkspace, existing, patch, snapshot);
      const latestSnapshot = get().snapshot ?? snapshot;
      const nextSnapshot: DatabaseSnapshot = {
        ...latestSnapshot,
        attachments: latestSnapshot.attachments.map((a) =>
          a.attachment_id === attachmentId ? updated : a,
        ),
      };
      set({
        ...buildSnapshotStatePatch(nextSnapshot),
        toastMessage: getDict().messages.updatedAttachment,
      });
      return updated;
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
      return null;
    } finally {
      set({ busyMessage: null });
    }
  },

  deleteAttachment: async (attachmentId) => {
    const { activeWorkspace, snapshot } = get();
    if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit) return false;
    const existing = snapshot.attachments.find((a) => a.attachment_id === attachmentId);
    if (!existing) return false;

    set({ busyMessage: getDict().messages.deletingAttachment, errorMessage: null });
    try {
      await persistDeleteAttachment(activeWorkspace, existing);
      const latestSnapshot = get().snapshot ?? snapshot;
      const nextSnapshot: DatabaseSnapshot = {
        ...latestSnapshot,
        attachments: latestSnapshot.attachments.filter((a) => a.attachment_id !== attachmentId),
      };
      set({
        ...buildSnapshotStatePatch(nextSnapshot),
        toastMessage: getDict().messages.deletedAttachment,
      });
      return true;
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
      return false;
    } finally {
      set({ busyMessage: null });
    }
  },

  // ============================================================================
  // Group 5: Entity Catalog CRUD
  // ============================================================================

  createEntity: async (input) => {
    const { activeWorkspace, snapshot } = get();
    if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit) return null;
    set({
      busyMessage: fmt(getDict().messages.creatingEntity, { name: input.name.trim() }),
      errorMessage: null,
    });
    try {
      const { entity, nextSnapshot } = await persistCreateEntity(activeWorkspace, snapshot, input);
      set({
        ...buildSnapshotStatePatch(nextSnapshot),
        toastMessage: fmt(getDict().messages.createdEntity, { name: entity.name }),
      });
      return entity;
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
      return null;
    } finally {
      set({ busyMessage: null });
    }
  },

  renameEntity: async (entityId, newName) => {
    const { activeWorkspace, snapshot } = get();
    if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit) return null;
    set({
      busyMessage: fmt(getDict().messages.renamingEntity, { name: newName.trim() }),
      errorMessage: null,
    });
    try {
      const { entity, nextSnapshot } = await persistRenameEntity(
        activeWorkspace,
        snapshot,
        entityId,
        newName,
      );
      set({
        ...buildSnapshotStatePatch(nextSnapshot),
        toastMessage: fmt(getDict().messages.renamedEntity, { name: entity.name }),
      });
      return entity;
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
      return null;
    } finally {
      set({ busyMessage: null });
    }
  },

  mergeEntities: async (sourceEntityId, targetEntityId) => {
    const { activeWorkspace, snapshot } = get();
    if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit) return false;
    set({ busyMessage: getDict().messages.mergingEntity, errorMessage: null });
    try {
      const { target, migratedCount, nextSnapshot } = await persistMergeEntities(
        activeWorkspace,
        snapshot,
        sourceEntityId,
        targetEntityId,
      );
      set({
        ...buildSnapshotStatePatch(nextSnapshot),
        toastMessage: fmt(getDict().messages.mergedEntity, {
          name: target.name,
          count: migratedCount,
        }),
      });
      return true;
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
      return false;
    } finally {
      set({ busyMessage: null });
    }
  },

  archiveEntity: async (entityId) => {
    const { activeWorkspace, snapshot } = get();
    if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit) return null;
    const targetName =
      (snapshot.entities ?? []).find((e) => e.entity_id === entityId)?.name ?? entityId;
    set({
      busyMessage: fmt(getDict().messages.archivingEntity, { name: targetName }),
      errorMessage: null,
    });
    try {
      const { entity, nextSnapshot } = await persistArchiveEntity(
        activeWorkspace,
        snapshot,
        entityId,
      );
      set({
        ...buildSnapshotStatePatch(nextSnapshot),
        toastMessage: fmt(getDict().messages.archivedEntity, { name: entity.name }),
      });
      return entity;
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
      return null;
    } finally {
      set({ busyMessage: null });
    }
  },

  restoreEntity: async (entityId) => {
    const { activeWorkspace, snapshot } = get();
    if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit) return null;
    const targetName =
      (snapshot.entities ?? []).find((e) => e.entity_id === entityId)?.name ?? entityId;
    set({
      busyMessage: fmt(getDict().messages.restoringEntity, { name: targetName }),
      errorMessage: null,
    });
    try {
      const { entity, nextSnapshot } = await persistRestoreEntity(
        activeWorkspace,
        snapshot,
        entityId,
      );
      set({
        ...buildSnapshotStatePatch(nextSnapshot),
        toastMessage: fmt(getDict().messages.restoredEntity, { name: entity.name }),
      });
      return entity;
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
      return null;
    } finally {
      set({ busyMessage: null });
    }
  },

  unlinkAndRemoveEntity: async (entityId) => {
    const { activeWorkspace, snapshot } = get();
    if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit) return false;
    const targetName =
      (snapshot.entities ?? []).find((e) => e.entity_id === entityId)?.name ?? entityId;
    set({
      busyMessage: fmt(getDict().messages.unlinkingEntity, { name: targetName }),
      errorMessage: null,
    });
    try {
      const { unlinkedCount, nextSnapshot } = await persistUnlinkAndRemoveEntity(
        activeWorkspace,
        snapshot,
        entityId,
      );
      set({
        ...buildSnapshotStatePatch(nextSnapshot),
        toastMessage: fmt(getDict().messages.unlinkedRemovedEntity, {
          name: targetName,
          count: unlinkedCount,
        }),
      });
      return true;
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
      return false;
    } finally {
      set({ busyMessage: null });
    }
  },

  // ============================================================================
  // Group 5: RC2 External-Edit Reconciliation Actions
  // ============================================================================

  resolveUnlinkedMerge: async (issue, targetEntityId) => {
    const { activeWorkspace, snapshot } = get();
    if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit) return false;
    set({ busyMessage: getDict().messages.reconciling, errorMessage: null });
    try {
      const { target, nextSnapshot } = await persistResolveUnlinkedMerge(
        activeWorkspace,
        snapshot,
        issue,
        targetEntityId,
      );
      set({
        ...buildSnapshotStatePatch(nextSnapshot),
        toastMessage: fmt(getDict().messages.reconcileMerged, {
          count: issue.count,
          name: target.name,
        }),
      });
      return true;
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
      return false;
    } finally {
      set({ busyMessage: null });
    }
  },

  resolveUnlinkedCreate: async (issue, customName) => {
    const { activeWorkspace, snapshot } = get();
    if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit) return null;
    set({ busyMessage: getDict().messages.reconciling, errorMessage: null });
    try {
      const { entity, created, nextSnapshot } = await persistResolveUnlinkedCreate(
        activeWorkspace,
        snapshot,
        issue,
        customName,
      );
      set({
        ...buildSnapshotStatePatch(nextSnapshot),
        toastMessage: fmt(
          created ? getDict().messages.reconcileCreated : getDict().messages.reconcileMerged,
          {
            name: entity.name,
            count: issue.count,
          },
        ),
      });
      return entity;
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
      return null;
    } finally {
      set({ busyMessage: null });
    }
  },

  resolveMismatchAdopt: async (issue) => {
    const { activeWorkspace, snapshot } = get();
    if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit) return null;
    set({ busyMessage: getDict().messages.reconciling, errorMessage: null });
    try {
      const { entity, nextSnapshot } = await persistResolveMismatchAdopt(
        activeWorkspace,
        snapshot,
        issue,
      );
      set({
        ...buildSnapshotStatePatch(nextSnapshot),
        toastMessage: fmt(getDict().messages.reconcileAdopted, { name: entity.name }),
      });
      return entity;
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
      return null;
    } finally {
      set({ busyMessage: null });
    }
  },

  resolveMismatchRevert: async (issue) => {
    const { activeWorkspace, snapshot } = get();
    if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit) return false;
    set({ busyMessage: getDict().messages.reconciling, errorMessage: null });
    try {
      const { entity, nextSnapshot } = await persistResolveMismatchRevert(
        activeWorkspace,
        snapshot,
        issue,
      );
      set({
        ...buildSnapshotStatePatch(nextSnapshot),
        toastMessage: fmt(getDict().messages.reconcileReverted, {
          count: issue.count,
          name: entity.name,
        }),
      });
      return true;
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
      return false;
    } finally {
      set({ busyMessage: null });
    }
  },

  dismissUnlinkedIssue: async (issue) => {
    const { activeWorkspace, snapshot } = get();
    if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit) return false;
    set({ busyMessage: getDict().messages.reconciling, errorMessage: null });
    try {
      const { nextSnapshot } = await persistDismissUnlinkedIssue(activeWorkspace, snapshot, issue);
      set({
        ...buildSnapshotStatePatch(nextSnapshot),
        toastMessage: fmt(getDict().messages.reconcileDismissed, { text: issue.rawText }),
      });
      return true;
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
      return false;
    } finally {
      set({ busyMessage: null });
    }
  },
}));
