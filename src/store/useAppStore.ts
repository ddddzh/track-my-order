import { create } from 'zustand';
import type {
  AttachmentCategory,
  AttachmentTargetType,
  DatabaseSnapshot,
  GoogleUserProfile,
  ItemDecision,
  ItemRecord,
  ReturnStatus,
  ShipmentStatus,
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
  createGoogleWorkspace,
  listGoogleAppWorkspaces,
  loadRecentWorkspaces,
  moveGoogleWorkspace,
  openGoogleWorkspace,
  persistAddItemsToOrder,
  persistCreateReturnWithBinding,
  persistCreateShipmentWithBinding,
  persistDeleteItems,
  persistDeleteOrderCascade,
  persistDeleteReturn,
  persistDeleteShipment,
  persistImportedMarkdownOrders,
  persistItemDecisions,
  persistNewOrder,
  persistReturnStatusChange,
  persistShipmentStatusChange,
  persistUpdateItem,
  persistUpdateOrder,
  persistUpdateReturn,
  persistUpdateShipment,
  persistUploadItemImage,
  persistUploadOrderAttachment,
  removeRecentWorkspace,
  renameGoogleWorkspace,
  trashGoogleWorkspace,
  WorkspaceAccessError,
  type NewItemInput,
  type NewOrderInput,
  type ReturnStatusTransitionOptions,
  type ShipmentStatusTransitionOptions,
} from '../services/workspaceService';
import type { ParsedMarkdownOrder } from '../lib/markdownImporter';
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

interface AppState {
  // Navigation & Global Sheets
  activeTab: ActiveTab;
  selectedOrderId: string | null;
  orderFocusTarget: OrderFocusTarget | null;
  activeShipmentId: string | null;
  activeReturnId: string | null;
  newOrderSheetOpen: boolean;
  importSheetOpen: boolean;
  configModalOpen: boolean;
  shareModalOpen: boolean;
  shareTargetWorkspace: WorkspaceDescriptor | null;

  // Auth
  isAuthenticated: boolean;
  userProfile: GoogleUserProfile | null;
  rememberedAccount: GoogleUserProfile | null;
  staySignedIn: boolean;
  sessionExpired: boolean;

  // Workspaces
  discoveredWorkspaces: WorkspaceDescriptor[];
  recentWorkspaces: WorkspaceDescriptor[];
  activeWorkspace: WorkspaceDescriptor | null;
  snapshot: DatabaseSnapshot | null;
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
  setImportSheetOpen: (open: boolean) => void;
  setConfigModalOpen: (open: boolean) => void;
  openShareModal: (ws?: WorkspaceDescriptor | null) => void;
  closeShareModal: () => void;
  clearPendingLink: () => void;
  dismissAccessBlocked: () => void;
  clearError: () => void;
  clearToast: () => void;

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
  addOrder: (input: NewOrderInput) => Promise<string | null>;
  importMarkdownOrders: (parsedOrders: ParsedMarkdownOrder[]) => Promise<number>;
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
  ) => Promise<void>;
  updateShipment: (
    shipmentId: string,
    patch: Parameters<typeof persistUpdateShipment>[2],
    itemAdjustments?: Array<{ item: ItemRecord; bindQty: number }>,
  ) => Promise<void>;
  updateShipmentStatus: (
    shipmentId: string,
    status: ShipmentStatus,
    dateOrOptions?: string | ShipmentStatusTransitionOptions,
  ) => Promise<void>;
  deleteShipment: (shipmentId: string) => Promise<void>;

  createReturnForOrder: (
    orderId: string,
    input: Parameters<typeof persistCreateReturnWithBinding>[2],
    bindings: Array<{ item: ItemRecord; bindQty: number }>,
  ) => Promise<void>;
  updateReturn: (
    returnId: string,
    patch: Parameters<typeof persistUpdateReturn>[2],
  ) => Promise<void>;
  updateReturnStatus: (
    returnId: string,
    status: ReturnStatus,
    options?: ReturnStatusTransitionOptions,
  ) => Promise<void>;
  deleteReturn: (returnId: string) => Promise<void>;

  uploadAttachment: (
    orderId: string,
    options: {
      file: File;
      targetType: AttachmentTargetType;
      targetId: string;
      category: AttachmentCategory;
      notes?: string;
    },
  ) => Promise<void>;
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
  importSheetOpen: false,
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
  pendingLink: null,
  accessBlocked: null,
  applicationsFolder: getSavedApplicationsFolder(),

  busyMessage: null,
  errorMessage: null,
  toastMessage: null,

  setActiveTab: (tab) => set({ activeTab: tab }),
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
  setImportSheetOpen: (open) => set({ importSheetOpen: open }),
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
      const email = profile?.email;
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
    savePendingWorkspaceLink(null);
    setBrowserHash('');
    set({
      isAuthenticated: false,
      userProfile: null,
      rememberedAccount: null,
      sessionExpired: false,
      discoveredWorkspaces: [],
      activeWorkspace: null,
      snapshot: null,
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
      snapshot: null,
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
      const linkParams = buildWorkspaceLinkParams(workspace, snapshot.meta);
      setBrowserHash(buildWorkspaceHash(linkParams));
      if (get().staySignedIn) {
        saveLastWorkspaceLink(linkParams, email);
      }
      const nextApps =
        options.locationMode === 'applications' ? parentFolder : get().applicationsFolder;
      set({
        activeWorkspace: workspace,
        snapshot,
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
      const { workspace, snapshot } = await openGoogleWorkspace(link.sheetId, link, email);
      const linkParams = buildWorkspaceLinkParams(workspace, snapshot.meta);
      savePendingWorkspaceLink(null);
      if (get().staySignedIn) {
        saveLastWorkspaceLink(linkParams, email);
      }
      setBrowserHash(buildWorkspaceHash(linkParams));
      set({
        activeWorkspace: workspace,
        snapshot,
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
          snapshot: null,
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
        setBrowserHash('');
      }
      if (isCurrent || getLastWorkspaceLink(email)?.sheetId === ws.id) {
        saveLastWorkspaceLink(null, email);
      }
      set({
        activeWorkspace: isCurrent ? null : get().activeWorkspace,
        snapshot: isCurrent ? null : get().snapshot,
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
    saveLastWorkspaceLink(null, get().userProfile?.email);
    setBrowserHash('');
    set({
      activeWorkspace: null,
      snapshot: null,
      pendingLink: null,
      accessBlocked: null,
      selectedOrderId: null,
      orderFocusTarget: null,
      activeShipmentId: null,
      activeReturnId: null,
    });
  },

  addOrder: async (input) => {
    const { activeWorkspace, snapshot } = get();
    if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit) return null;
    set({ busyMessage: getDict().messages.savingOrder, errorMessage: null });
    try {
      const { order, items, nextMeta } = await persistNewOrder(activeWorkspace, snapshot, input);
      const nextSnapshot: DatabaseSnapshot = {
        ...snapshot,
        meta: nextMeta,
        orders: [order, ...snapshot.orders],
        items: [...snapshot.items, ...items],
      };
      set({
        snapshot: nextSnapshot,
        selectedOrderId: order.order_id,
        newOrderSheetOpen: false,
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

  importMarkdownOrders: async (parsedOrders) => {
    const { activeWorkspace, snapshot } = get();
    if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit || parsedOrders.length === 0) {
      return 0;
    }
    set({
      busyMessage: fmt(getDict().messages.importingOrders, { count: parsedOrders.length }),
      errorMessage: null,
    });
    try {
      const { orders, items, shipments, returns, nextMeta } = await persistImportedMarkdownOrders(
        activeWorkspace,
        snapshot,
        parsedOrders,
      );
      const nextSnapshot: DatabaseSnapshot = {
        ...snapshot,
        meta: nextMeta,
        orders: [...orders, ...snapshot.orders],
        items: [...snapshot.items, ...items],
        shipments: [...snapshot.shipments, ...shipments],
        returns: [...snapshot.returns, ...returns],
      };
      set({
        snapshot: nextSnapshot,
        importSheetOpen: false,
        selectedOrderId: orders.length === 1 ? orders[0].order_id : get().selectedOrderId,
        toastMessage: fmt(getDict().messages.importedOrders, {
          orders: orders.length,
          items: items.length,
          shipments: shipments.length,
        }),
      });
      return orders.length;
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
      return 0;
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
      const { order, nextMeta } = await persistUpdateOrder(activeWorkspace, snapshot, existing, patch);
      const nextSnapshot: DatabaseSnapshot = {
        ...snapshot,
        meta: nextMeta,
        orders: snapshot.orders.map((o) => (o.order_id === orderId ? order : o)),
      };
      set({ snapshot: nextSnapshot, toastMessage: getDict().messages.updatedOrder });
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
        snapshot: nextSnapshot,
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
        snapshot: nextSnapshot,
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
        snapshot: nextSnapshot,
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
      if (updatedOrder || updatedMeta) {
        const nextSnapshot: DatabaseSnapshot = {
          ...snapshot,
          meta: updatedMeta ?? snapshot.meta,
          orders: updatedOrder
            ? snapshot.orders.map((o) => (o.order_id === updatedOrder.order_id ? updatedOrder : o))
            : snapshot.orders,
        };
  
        let nextWorkspace = activeWorkspace;
        if (
          updatedMeta &&
          (updatedMeta.images_folder_id !== activeWorkspace.imagesFolderId ||
            updatedMeta.attachments_folder_id !== activeWorkspace.attachmentsFolderId)
        ) {
          nextWorkspace = {
            ...activeWorkspace,
            imagesFolderId: updatedMeta.images_folder_id || activeWorkspace.imagesFolderId,
            attachmentsFolderId:
              updatedMeta.attachments_folder_id || activeWorkspace.attachmentsFolderId,
          };
          if (nextWorkspace.mode === 'google') {
            setBrowserHash(
              buildWorkspaceHash(buildWorkspaceLinkParams(nextWorkspace, nextSnapshot.meta)),
            );
          }
        }

        set({ snapshot: nextSnapshot, activeWorkspace: nextWorkspace });
      }
      set({ toastMessage: getDict().messages.imageReady });
      return imageUrl;
    } catch (err) {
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
    set({ busyMessage: getDict().messages.deletingItems, errorMessage: null });
    try {
      await persistDeleteItems(activeWorkspace, itemIds);
      const nextSnapshot: DatabaseSnapshot = {
        ...snapshot,
        items: snapshot.items.filter((i) => !idSet.has(i.item_id)),
      };
      set({
        snapshot: nextSnapshot,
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
      set({ snapshot: nextSnapshot, toastMessage: getDict().messages.updatedDecisions });
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
    } finally {
      set({ busyMessage: null });
    }
  },

  createShipmentForOrder: async (orderId, input, bindings) => {
    const { activeWorkspace, snapshot } = get();
    if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit) return;
    set({ busyMessage: getDict().messages.creatingShipment, errorMessage: null });
    try {
      const { shipment, updatedItems, splitNewItems } = await persistCreateShipmentWithBinding(
        activeWorkspace,
        orderId,
        input,
        bindings,
      );
      const updatedMap = new Map(updatedItems.map((u) => [u.item_id, u]));
      const nextSnapshot: DatabaseSnapshot = {
        ...snapshot,
        shipments: [...snapshot.shipments, shipment],
        items: [...snapshot.items.map((i) => updatedMap.get(i.item_id) ?? i), ...splitNewItems],
      };
      set({
        snapshot: nextSnapshot,
        toastMessage:
          splitNewItems.length > 0
            ? fmt(getDict().messages.createdShipmentSplit, { count: splitNewItems.length })
            : getDict().messages.createdShipment,
      });
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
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
      const { shipment: updated, updatedItems, splitNewItems } = await persistUpdateShipment(
        activeWorkspace,
        existing,
        patch,
        itemAdjustments,
      );
      const updatedItemMap = new Map(updatedItems.map((u) => [u.item_id, u]));
      const nextSnapshot: DatabaseSnapshot = {
        ...snapshot,
        shipments: snapshot.shipments.map((s) => (s.shipment_id === shipmentId ? updated : s)),
        items: [
          ...snapshot.items.map((i) => updatedItemMap.get(i.item_id) ?? i),
          ...splitNewItems,
        ],
      };
      set({ snapshot: nextSnapshot, toastMessage: getDict().messages.updatedShipment });
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
    } finally {
      set({ busyMessage: null });
    }
  },

  updateShipmentStatus: async (shipmentId, status, dateOrOptions) => {
    const { activeWorkspace, snapshot } = get();
    if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit) return;
    const target = snapshot.shipments.find((s) => s.shipment_id === shipmentId);
    if (!target) return;

    set({ busyMessage: getDict().messages.updatingShipmentStatus, errorMessage: null });
    try {
      const updated = await persistShipmentStatusChange(
        activeWorkspace,
        target,
        status,
        dateOrOptions,
      );
      const nextSnapshot: DatabaseSnapshot = {
        ...snapshot,
        shipments: snapshot.shipments.map((s) => (s.shipment_id === shipmentId ? updated : s)),
      };
      set({
        snapshot: nextSnapshot,
        toastMessage:
          status === 'delivered'
            ? getDict().messages.markedDelivered
            : getDict().messages.updatedShipmentStatus,
      });
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
    } finally {
      set({ busyMessage: null });
    }
  },

  deleteShipment: async (shipmentId) => {
    const { activeWorkspace, snapshot } = get();
    if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit) return;
    const boundItems = snapshot.items.filter((i) => i.shipment_id === shipmentId);

    set({ busyMessage: getDict().messages.deletingShipment, errorMessage: null });
    try {
      const unbound = await persistDeleteShipment(activeWorkspace, shipmentId, boundItems);
      const unboundMap = new Map(unbound.map((u) => [u.item_id, u]));
      const nextSnapshot: DatabaseSnapshot = {
        ...snapshot,
        shipments: snapshot.shipments.filter((s) => s.shipment_id !== shipmentId),
        items: snapshot.items.map((i) => unboundMap.get(i.item_id) ?? i),
      };
      set({
        snapshot: nextSnapshot,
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
    if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit) return;
    set({ busyMessage: getDict().messages.creatingReturn, errorMessage: null });
    try {
      const { ret, updatedItems, splitNewItems } = await persistCreateReturnWithBinding(
        activeWorkspace,
        orderId,
        input,
        bindings,
      );
      const updatedMap = new Map(updatedItems.map((u) => [u.item_id, u]));
      const nextSnapshot: DatabaseSnapshot = {
        ...snapshot,
        returns: [...snapshot.returns, ret],
        items: [...snapshot.items.map((i) => updatedMap.get(i.item_id) ?? i), ...splitNewItems],
      };
      set({
        snapshot: nextSnapshot,
        toastMessage:
          splitNewItems.length > 0
            ? fmt(getDict().messages.createdReturnSplit, { count: splitNewItems.length })
            : getDict().messages.createdReturn,
      });
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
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
      const updated = await persistUpdateReturn(activeWorkspace, existing, patch);
      const nextSnapshot: DatabaseSnapshot = {
        ...snapshot,
        returns: snapshot.returns.map((r) => (r.return_id === returnId ? updated : r)),
      };
      set({ snapshot: nextSnapshot, toastMessage: getDict().messages.updatedReturn });
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
    } finally {
      set({ busyMessage: null });
    }
  },

  updateReturnStatus: async (returnId, status, options) => {
    const { activeWorkspace, snapshot } = get();
    if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit) return;
    const target = snapshot.returns.find((r) => r.return_id === returnId);
    if (!target) return;

    set({ busyMessage: getDict().messages.updatingReturnStatus, errorMessage: null });
    try {
      const updated = await persistReturnStatusChange(activeWorkspace, target, status, options);
      const nextSnapshot: DatabaseSnapshot = {
        ...snapshot,
        returns: snapshot.returns.map((r) => (r.return_id === returnId ? updated : r)),
      };
      set({
        snapshot: nextSnapshot,
        toastMessage:
          status === 'refunded'
            ? getDict().messages.markedRefunded
            : getDict().messages.updatedReturnStatus,
      });
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
    } finally {
      set({ busyMessage: null });
    }
  },

  deleteReturn: async (returnId) => {
    const { activeWorkspace, snapshot } = get();
    if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit) return;
    const boundItems = snapshot.items.filter((i) => i.return_id === returnId);

    set({ busyMessage: getDict().messages.deletingReturn, errorMessage: null });
    try {
      const unbound = await persistDeleteReturn(activeWorkspace, returnId, boundItems);
      const unboundMap = new Map(unbound.map((u) => [u.item_id, u]));
      const nextSnapshot: DatabaseSnapshot = {
        ...snapshot,
        returns: snapshot.returns.filter((r) => r.return_id !== returnId),
        items: snapshot.items.map((i) => unboundMap.get(i.item_id) ?? i),
      };
      set({
        snapshot: nextSnapshot,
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
    if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit) return;
    const order = snapshot.orders.find((o) => o.order_id === orderId);
    if (!order) return;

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
        },
      );
      const nextSnapshot: DatabaseSnapshot = {
        ...snapshot,
        meta: updatedMeta ?? snapshot.meta,
        orders: updatedOrder
          ? snapshot.orders.map((o) => (o.order_id === orderId ? updatedOrder : o))
          : snapshot.orders,
        attachments: [...snapshot.attachments, attachment],
      };
      set({
        snapshot: nextSnapshot,
        toastMessage: fmt(getDict().messages.uploadedAttachment, { name: attachment.file_name }),
      });
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
    } finally {
      set({ busyMessage: null });
    }
  },
}));
