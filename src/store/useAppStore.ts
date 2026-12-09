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
  consumeOAuthRedirectHash,
  getCachedSession,
  preloadGisScript,
  requestGoogleAccessToken,
  signOutGoogle,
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
import { ensureApplicationsFolder, findApplicationsFolder } from '../lib/google/driveClient';
import {
  buildWorkspaceHash,
  consumePendingWorkspaceLink,
  parseWorkspaceLinkFromLocation,
  savePendingWorkspaceLink,
  type WorkspaceLinkParams,
} from '../lib/workspaceUrl';
import {
  createDemoWorkspaceDescriptor,
  createGoogleFolderWorkspace,
  createGoogleWorkspace,
  createQuickGoogleFolderWorkspace,
  DEMO_WORKSPACE_ID,
  listGoogleAppWorkspaces,
  loadDemoSnapshot,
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
  resetDemoSnapshot,
  saveDemoSnapshot,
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
  status: number;
  rawMessage: string;
  triedUnlock: boolean;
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
  signInWithGoogle: (preferRedirect?: boolean) => Promise<void>;
  reconnectGoogle: () => Promise<void>;
  signOut: () => void;
  refreshDiscoveredWorkspaces: () => Promise<void>;
  refreshApplicationsFolder: () => Promise<void>;
  bindExistingApplicationsFolder: () => Promise<void>;
  openDemoWorkspace: () => void;
  resetDemoWorkspace: () => void;
  createWorkspace: (options: {
    locationMode: 'applications' | 'custom';
    customParentFolder?: { id: string; name: string };
    folderName: string;
    includeReadme?: boolean;
  }) => Promise<void>;
  createWorkspaceInPickedFolder: (
    customName?: string,
    createSubfolderNamed?: boolean,
  ) => Promise<void>;
  createQuickWorkspaceFolder: (folderName: string) => Promise<void>;
  openWorkspaceViaPicker: () => Promise<void>;
  openGoogleWorkspaceByLink: (link: WorkspaceLinkParams) => Promise<void>;
  openGoogleWorkspaceById: (spreadsheetId: string) => Promise<void>;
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

function syncDemoIfNeeded(workspace: WorkspaceDescriptor | null, snapshot: DatabaseSnapshot | null) {
  if (workspace?.mode === 'demo' && snapshot) {
    saveDemoSnapshot(snapshot);
  }
}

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
    preloadGisScript();

    const urlLink = parseWorkspaceLinkFromLocation(window.location.hash, window.location.search);

    // 1. Check OAuth redirect callback hash first (iOS Standalone PWA flow)
    try {
      const redirected = await consumeOAuthRedirectHash();
      if (redirected) {
        set({
          isAuthenticated: true,
          userProfile: redirected.profile,
          sessionExpired: false,
          accessBlocked: null,
          toastMessage: redirected.profile
            ? fmt(getDict().messages.signedInAs, { email: redirected.profile.email })
            : getDict().messages.signedInOk,
        });
        const savedPending = consumePendingWorkspaceLink() || urlLink;
        await Promise.all([
          get().refreshDiscoveredWorkspaces(),
          get().refreshApplicationsFolder(),
        ]);
        if (savedPending) {
          if (savedPending.sheetId === DEMO_WORKSPACE_ID) {
            get().openDemoWorkspace();
          } else {
            await get().openGoogleWorkspaceByLink(savedPending);
          }
        }
        return;
      }
    } catch (err) {
      const { message } = handleErrorMessage(err);
      set({ errorMessage: message });
    }

    // 2. Check URL link for Demo mode even if not Google-signed-in
    if (urlLink?.sheetId === DEMO_WORKSPACE_ID) {
      get().openDemoWorkspace();
      return;
    }

    if (urlLink) {
      set({ pendingLink: urlLink });
    }

    // 3. Restore cached Google session
    const cached = getCachedSession();
    if (!cached) return;
    set({
      isAuthenticated: true,
      userProfile: cached.profile,
      sessionExpired: false,
    });
    await Promise.all([
      get().refreshDiscoveredWorkspaces(),
      get().refreshApplicationsFolder(),
    ]);

    if (urlLink) {
      await get().openGoogleWorkspaceByLink(urlLink);
    }
  },

  signInWithGoogle: async (preferRedirect = false) => {
    const currentPending = get().pendingLink;
    if (currentPending) {
      savePendingWorkspaceLink(currentPending);
    }
    set({ busyMessage: getDict().messages.connectingGoogle, errorMessage: null });
    try {
      const { profile } = await requestGoogleAccessToken({
        interactive: true,
        prompt: 'select_account',
        preferRedirect,
      });
      set({
        isAuthenticated: true,
        userProfile: profile,
        sessionExpired: false,
        accessBlocked: null,
        toastMessage: profile
          ? fmt(getDict().messages.signedInAs, { email: profile.email })
          : getDict().messages.signedInOk,
      });
      await Promise.all([
        get().refreshDiscoveredWorkspaces(),
        get().refreshApplicationsFolder(),
      ]);
      const nextLink = get().pendingLink || consumePendingWorkspaceLink();
      if (nextLink) {
        savePendingWorkspaceLink(null);
        if (nextLink.sheetId === DEMO_WORKSPACE_ID) {
          get().openDemoWorkspace();
        } else {
          await get().openGoogleWorkspaceByLink(nextLink);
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
    set({ busyMessage: getDict().messages.reconnecting, errorMessage: null });
    try {
      const { profile } = await requestGoogleAccessToken({
        interactive: true,
        prompt: '',
      });
      set({
        isAuthenticated: true,
        userProfile: profile ?? get().userProfile,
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

  signOut: () => {
    signOutGoogle();
    savePendingWorkspaceLink(null);
    setBrowserHash('');
    set({
      isAuthenticated: false,
      userProfile: null,
      sessionExpired: false,
      discoveredWorkspaces: [],
      activeWorkspace: null,
      snapshot: null,
      pendingLink: null,
      accessBlocked: null,
      applicationsFolder: getSavedApplicationsFolder(),
      shareModalOpen: false,
      shareTargetWorkspace: null,
      selectedOrderId: null,
      orderFocusTarget: null,
      activeShipmentId: null,
      activeReturnId: null,
      toastMessage: getDict().messages.signedOut,
    });
  },

  refreshDiscoveredWorkspaces: async () => {
    try {
      const discovered = await listGoogleAppWorkspaces();
      set({ discoveredWorkspaces: discovered, recentWorkspaces: loadRecentWorkspaces() });
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
    }
  },

  refreshApplicationsFolder: async () => {
    try {
      const found = await findApplicationsFolder();
      set({
        applicationsFolder: found ? { id: found.id, name: found.name } : null,
      });
    } catch {
      set({ applicationsFolder: getSavedApplicationsFolder() });
    }
  },

  bindExistingApplicationsFolder: async () => {
    set({ busyMessage: getDict().messages.pickingFolder, errorMessage: null });
    try {
      const picked = await pickDriveFolder();
      if (!picked) {
        return;
      }
      const bound: SavedApplicationsFolder = { id: picked.id, name: picked.name };
      saveApplicationsFolder(bound);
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

  openDemoWorkspace: () => {
    const snapshot = loadDemoSnapshot();
    const workspace = createDemoWorkspaceDescriptor();
    setBrowserHash(`#/db/${DEMO_WORKSPACE_ID}`);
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
      errorMessage: null,
    });
  },

  resetDemoWorkspace: () => {
    if (get().activeWorkspace?.mode !== 'demo') return;
    const snapshot = resetDemoSnapshot();
    set({
      snapshot,
      selectedOrderId: null,
      orderFocusTarget: null,
      activeShipmentId: null,
      activeReturnId: null,
      toastMessage: getDict().messages.demoReset,
    });
  },

  createWorkspace: async (options) => {
    const displayName = options.folderName.trim() || DEFAULT_DB_FOLDER_NAME;
    set({
      busyMessage: fmt(getDict().messages.creatingDb, { name: displayName }),
      errorMessage: null,
    });
    try {
      const { workspace, snapshot, parentFolder } = await createGoogleWorkspace(options);
      setBrowserHash(
        buildWorkspaceHash({
          sheetId: workspace.id,
          folderId: workspace.rootFolderId,
          imagesFolderId: workspace.imagesFolderId,
          attachmentsFolderId: workspace.attachmentsFolderId,
          name: workspace.rootFolderName || workspace.name,
        }),
      );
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
        applicationsFolder:
          options.locationMode === 'applications' ? parentFolder : get().applicationsFolder,
        toastMessage: fmt(getDict().messages.createdDb, { name: workspace.name }),
      });
      await get().refreshDiscoveredWorkspaces();
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
    } finally {
      set({ busyMessage: null });
    }
  },

  createWorkspaceInPickedFolder: async (customName?: string, createSubfolderNamed = false) => {
    set({ busyMessage: getDict().messages.pickingFolder, errorMessage: null });
    try {
      const folder = await pickDriveFolder();
      if (!folder) {
        set({ busyMessage: null });
        return;
      }

      const trimmedName = (customName ?? '').trim();
      const subfolderLabel = trimmedName || DEFAULT_DB_FOLDER_NAME;
      const targetDisplayName = createSubfolderNamed
        ? `${folder.name}/${subfolderLabel}`
        : folder.name;

      set({
        busyMessage: fmt(getDict().messages.initializingFolder, { name: targetDisplayName }),
      });
      const { workspace, snapshot } = await createGoogleFolderWorkspace({
        rootFolderId: folder.id,
        rootFolderName: folder.name,
        databaseName: customName,
        createSubfolderNamed,
      });

      setBrowserHash(
        buildWorkspaceHash({
          sheetId: workspace.id,
          folderId: workspace.rootFolderId,
          imagesFolderId: workspace.imagesFolderId,
          attachmentsFolderId: workspace.attachmentsFolderId,
          name: workspace.rootFolderName || workspace.name,
        }),
      );
      set({
        activeWorkspace: workspace,
        snapshot,
        activeTab: 'inbox',
        pendingLink: null,
        accessBlocked: null,
        recentWorkspaces: loadRecentWorkspaces(),
        toastMessage: fmt(getDict().messages.createdDbInFolder, { name: targetDisplayName }),
      });
      await get().refreshDiscoveredWorkspaces();
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
    } finally {
      set({ busyMessage: null });
    }
  },

  createQuickWorkspaceFolder: async (folderName: string) => {
    set({
      busyMessage: fmt(getDict().messages.creatingQuickFolder, {
        name: folderName || DEFAULT_DB_FOLDER_NAME,
      }),
      errorMessage: null,
    });
    try {
      const { workspace, snapshot } = await createQuickGoogleFolderWorkspace(folderName);
      setBrowserHash(
        buildWorkspaceHash({
          sheetId: workspace.id,
          folderId: workspace.rootFolderId,
          imagesFolderId: workspace.imagesFolderId,
          attachmentsFolderId: workspace.attachmentsFolderId,
          name: workspace.rootFolderName || workspace.name,
        }),
      );
      set({
        activeWorkspace: workspace,
        snapshot,
        activeTab: 'inbox',
        pendingLink: null,
        accessBlocked: null,
        recentWorkspaces: loadRecentWorkspaces(),
        toastMessage: fmt(getDict().messages.createdQuickDb, { name: workspace.name }),
      });
      await get().refreshDiscoveredWorkspaces();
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
      await get().openGoogleWorkspaceByLink({
        sheetId: file.id,
        folderId: known?.rootFolderId,
        imagesFolderId: known?.imagesFolderId,
        attachmentsFolderId: known?.attachmentsFolderId,
        name: known?.rootFolderName || known?.name || file.name,
      });
    } catch (err) {
      const { message, isSessionExpired } = handleErrorMessage(err);
      set({ errorMessage: message, sessionExpired: isSessionExpired });
      set({ busyMessage: null });
    }
  },

  openGoogleWorkspaceByLink: async (link: WorkspaceLinkParams) => {
    set({
      busyMessage: getDict().messages.syncingDb,
      errorMessage: null,
      accessBlocked: null,
      pendingLink: link,
    });
    try {
      const { workspace, snapshot } = await openGoogleWorkspace(link.sheetId, link);
      savePendingWorkspaceLink(null);
      setBrowserHash(
        buildWorkspaceHash({
          sheetId: workspace.id,
          folderId: workspace.rootFolderId,
          imagesFolderId: workspace.imagesFolderId,
          attachmentsFolderId: workspace.attachmentsFolderId,
          name: workspace.rootFolderName || workspace.name,
        }),
      );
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
        toastMessage: workspace.canEdit
          ? fmt(getDict().messages.openedDb, { name: workspace.name })
          : fmt(getDict().messages.openedDbRo, { name: workspace.name }),
      });
    } catch (err) {
      if (err instanceof WorkspaceAccessError) {
        set({
          accessBlocked: {
            link: err.link,
            status: err.status,
            rawMessage: err.message,
            triedUnlock: false,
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

  openGoogleWorkspaceById: async (spreadsheetId: string) => {
    const { activeWorkspace, discoveredWorkspaces, recentWorkspaces } = get();
    const known =
      (activeWorkspace?.id === spreadsheetId ? activeWorkspace : undefined) ||
      discoveredWorkspaces.find((w) => w.id === spreadsheetId) ||
      recentWorkspaces.find((w) => w.id === spreadsheetId);

    await get().openGoogleWorkspaceByLink({
      sheetId: spreadsheetId,
      folderId: known?.rootFolderId,
      imagesFolderId: known?.imagesFolderId,
      attachmentsFolderId: known?.attachmentsFolderId,
      name: known?.rootFolderName || known?.name,
    });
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
            accessBlocked: { ...stillBlocked, triedUnlock: true },
          });
        }
      } else {
        set({
          accessBlocked: { ...blocked, triedUnlock: true },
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
        setBrowserHash(
          buildWorkspaceHash({
            sheetId: updated.id,
            folderId: updated.rootFolderId,
            imagesFolderId: updated.imagesFolderId,
            attachmentsFolderId: updated.attachmentsFolderId,
            name: updated.rootFolderName || updated.name,
          }),
        );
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
      const apps = await ensureApplicationsFolder();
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
      const isCurrent = get().activeWorkspace?.id === ws.id;
      if (isCurrent) {
        setBrowserHash('');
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
    if (ws.mode === 'demo') {
      set({ snapshot: loadDemoSnapshot(), toastMessage: getDict().messages.refreshed });
      return;
    }
    await get().openGoogleWorkspaceById(ws.id);
  },

  closeWorkspace: () => {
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
      syncDemoIfNeeded(activeWorkspace, nextSnapshot);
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
      syncDemoIfNeeded(activeWorkspace, nextSnapshot);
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
      syncDemoIfNeeded(activeWorkspace, nextSnapshot);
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
      syncDemoIfNeeded(activeWorkspace, nextSnapshot);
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
      syncDemoIfNeeded(activeWorkspace, nextSnapshot);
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
      syncDemoIfNeeded(activeWorkspace, nextSnapshot);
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
        syncDemoIfNeeded(activeWorkspace, nextSnapshot);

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
              buildWorkspaceHash({
                sheetId: nextWorkspace.id,
                folderId: nextWorkspace.rootFolderId,
                imagesFolderId: nextWorkspace.imagesFolderId,
                attachmentsFolderId: nextWorkspace.attachmentsFolderId,
                name: nextWorkspace.rootFolderName || nextWorkspace.name,
              }),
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
      syncDemoIfNeeded(activeWorkspace, nextSnapshot);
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
      syncDemoIfNeeded(activeWorkspace, nextSnapshot);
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
      syncDemoIfNeeded(activeWorkspace, nextSnapshot);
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
      syncDemoIfNeeded(activeWorkspace, nextSnapshot);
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
      syncDemoIfNeeded(activeWorkspace, nextSnapshot);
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
      syncDemoIfNeeded(activeWorkspace, nextSnapshot);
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
      syncDemoIfNeeded(activeWorkspace, nextSnapshot);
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
      syncDemoIfNeeded(activeWorkspace, nextSnapshot);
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
      syncDemoIfNeeded(activeWorkspace, nextSnapshot);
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
      syncDemoIfNeeded(activeWorkspace, nextSnapshot);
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
      syncDemoIfNeeded(activeWorkspace, nextSnapshot);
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
