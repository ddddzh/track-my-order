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
  ReturnStatus,
  ShipmentStatus,
  WorkspaceDescriptor,
} from '../types/domain';
import { getCachedSession, type StoredToken } from '../lib/google/auth';
import type { SavedApplicationsFolder } from '../lib/google/config';
import {
  isForbiddenGoogleApiError,
  isMissingDriveScopeError,
} from '../lib/google/networkError';
import { getDict } from '../i18n';
import type { PendingDriveOp, WorkspaceSyncMeta } from '../lib/snapshotCache';
import type { RestoreDeletedPayload } from '../lib/syncMerge';
import type { ShareTargetPlan, WorkspaceLinkParams } from '../lib/workspaceUrl';
import type { DrivePermission } from '../services/workspaceShareService';
import {
  WorkspaceAccessError,
  type AttachmentUpdatePatch,
  type CreateEntityInput,
  type NewItemInput,
  type NewOrderInput,
  type persistCreateReturnWithBinding,
  type persistCreateShipmentWithBinding,
  type persistUpdateItem,
  type persistUpdateOrder,
  type persistUpdateShipment,
  type ReturnStatusTransitionOptions,
  type ReturnUpdatePatch,
  type ShipmentStatusTransitionOptions,
  type UpdateEntityPatch,
  type UploadAttachmentItemInput,
} from '../services/workspaceService';

export type ActiveTab = 'inbox' | 'orders' | 'refunds' | 'settings';

export type WorkspaceSyncState =
  | 'idle'
  | 'syncing'
  | 'pending_push'
  | 'cached_offline'
  | 'permission_denied'
  | 'error';

export interface ToastAction {
  label: string;
  onAction: () => void;
}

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

export interface MutationPersistOptions {
  keepSheetOpen?: boolean;
  awaitRemotePersist?: boolean;
}

export interface AppState {
  // Navigation & Global Sheets
  activeTab: ActiveTab;
  settingsResetNonce: number;
  selectedOrderId: string | null;
  orderFocusTarget: OrderFocusTarget | null;
  activeShipmentId: string | null;
  activeReturnId: string | null;
  newOrderSheetOpen: boolean;
  shareModalOpen: boolean;
  shareTargetWorkspace: WorkspaceDescriptor | null;

  // Auth
  isAuthenticated: boolean;
  userProfile: GoogleUserProfile | null;
  rememberedAccount: GoogleUserProfile | null;
  staySignedIn: boolean;
  sessionExpired: boolean;
  missingDriveScope: boolean;
  driveScopeRetryNotice: boolean;

  // Workspaces, Cache & Background Sync State
  discoveredWorkspaces: WorkspaceDescriptor[];
  recentWorkspaces: WorkspaceDescriptor[];
  activeWorkspace: WorkspaceDescriptor | null;
  snapshot: DatabaseSnapshot | null;
  baseSnapshot: DatabaseSnapshot | null;
  syncMeta: WorkspaceSyncMeta;
  syncState: WorkspaceSyncState;
  unsyncedCount: number;
  lastSyncedAt: string | null;
  isHydratingCache: boolean;
  permissionDeniedRemoteSnapshot: DatabaseSnapshot | null;
  pendingAttachmentRecords: AttachmentRecord[];
  entities: EntityRecord[];
  pendingLink: WorkspaceLinkParams | null;
  accessBlocked: AccessBlockedState | null;
  applicationsFolder: SavedApplicationsFolder | null;

  // UI feedback
  busyMessage: string | null;
  errorMessage: string | null;
  toastMessage: string | null;
  toastAction: ToastAction | null;
  toastSeq: number;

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
  openShareModal: (ws?: WorkspaceDescriptor | null) => void;
  closeShareModal: () => void;
  markWorkspaceShared: (workspaceId: string) => void;
  clearPendingLink: () => void;
  dismissAccessBlocked: () => void;
  clearError: () => void;
  clearToast: () => void;

  // Entity Selectors
  getEntities: (entityType?: EntityType) => EntityRecord[];
  getEntityCandidates: (entityType: EntityType) => EntityCandidate[];
  getEntityReferenceCounts: () => Record<string, EntityReferenceBreakdown>;

  // Auth, Sync & Workspace Lifecycle
  restoreSessionIfPresent: () => Promise<void>;
  signInWithGoogle: (
    options?: boolean | { preferRedirect?: boolean; switchAccount?: boolean },
  ) => Promise<void>;
  grantDrivePermission: () => Promise<void>;
  reconnectGoogle: () => Promise<void>;
  setStaySignedIn: (enabled: boolean) => void;
  checkSessionStatus: () => void;
  syncAuthFromOtherTab: (
    event: { kind: 'refreshed'; token: StoredToken } | { kind: 'signed_out' },
  ) => void;
  subscribeCrossTabAuthEvents: () => () => void;
  applyCrossTabCacheUpdate: (
    accountEmail: string,
    workspaceId?: string,
    incomingRevision?: number,
  ) => Promise<void>;
  applyCrossTabCacheCleared: () => void;
  signOut: () => void;
  refreshDiscoveredWorkspaces: (knownAppsFolder?: SavedApplicationsFolder | null) => Promise<void>;
  refreshApplicationsFolder: () => Promise<SavedApplicationsFolder | null>;
  bindExistingApplicationsFolder: () => Promise<void>;
  pickCustomParentFolder: () => Promise<{ id: string; name: string } | null>;
  handleLocationHashChange: () => void;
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
  flushAndRevalidateWorkspace: (options?: {
    interactiveAuth?: boolean;
    silent?: boolean;
  }) => Promise<void>;
  discardLocalChangesAndLoadRemote: () => Promise<void>;
  restoreDeletedRecords: (payload: RestoreDeletedPayload) => Promise<void>;
  queueOfflineAttachments: (
    orderId: string,
    items: readonly UploadAttachmentItemInput[],
  ) => Promise<boolean>;
  deletePendingAttachment: (queueIdOrAttachmentId: string) => Promise<boolean>;
  closeWorkspace: () => void;
  listSharePermissions: (shareTargetId: string) => Promise<DrivePermission[] | null>;
  grantWorkspaceShareAccess: (params: {
    workspaceId: string;
    sharePlan: ShareTargetPlan;
    emails: string[];
    role: 'reader' | 'writer';
    sendNotificationEmail: boolean;
    emailMessage: string;
    expectedParentFolderId?: string;
  }) => Promise<{
    succeeded: string[];
    failedEmails: string[];
    errorMessages: string[];
    companionFailedEmails: string[];
  } | null>;
  updateWorkspaceShareRole: (params: {
    sharePlan: ShareTargetPlan;
    permissionId: string;
    emailAddress?: string;
    nextRole: 'reader' | 'writer';
    expectedParentFolderId?: string;
  }) => Promise<{ updatedPermission: DrivePermission; companionSyncFailed: boolean } | null>;
  removeWorkspaceShareAccess: (params: {
    sharePlan: ShareTargetPlan;
    permissionId: string;
    emailAddress?: string;
    expectedParentFolderId?: string;
  }) => Promise<{ companionSyncFailed: boolean } | null>;
  isInheritedSharePermissionError: (err: unknown) => boolean;

  // Full Phase 2 CRUD actions
  addOrder: (input: NewOrderInput, options?: MutationPersistOptions) => Promise<string | null>;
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
    options?: { awaitRemotePersist?: boolean },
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
    options?: { awaitRemotePersist?: boolean },
  ) => Promise<boolean>;
  deleteShipment: (shipmentId: string) => Promise<void>;

  createReturnForOrder: (
    orderId: string,
    input: Parameters<typeof persistCreateReturnWithBinding>[2],
    bindings: Array<{ item: ItemRecord; bindQty: number }>,
    options?: { awaitRemotePersist?: boolean },
  ) => Promise<string | null>;
  updateReturn: (returnId: string, patch: ReturnUpdatePatch) => Promise<void>;
  updateReturnStatus: (
    returnId: string,
    status: ReturnStatus,
    options?: ReturnStatusTransitionOptions,
    persistOptions?: { awaitRemotePersist?: boolean },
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
    queuedCount?: number;
    failed: Array<{ fileName: string; reason: string; clientDraftId?: string; deferrable?: boolean }>;
  }>;
  updateAttachment: (
    attachmentId: string,
    patch: AttachmentUpdatePatch,
  ) => Promise<AttachmentRecord | null>;
  deleteAttachment: (attachmentId: string) => Promise<boolean>;

  // Entity Catalog CRUD (Online-required)
  createEntity: (input: CreateEntityInput) => Promise<EntityRecord | null>;
  updateEntity: (entityId: string, patch: UpdateEntityPatch) => Promise<EntityRecord | null>;
  mergeEntities: (sourceEntityId: string, targetEntityId: string) => Promise<boolean>;
  archiveEntity: (entityId: string) => Promise<EntityRecord | null>;
  restoreEntity: (entityId: string) => Promise<EntityRecord | null>;
  deleteEntity: (entityId: string) => Promise<boolean>;
}

export type StoreSet = (
  partial: Partial<AppState> | ((state: AppState) => Partial<AppState>),
) => void;

export type StoreGet = () => AppState;

export interface PersistBundleOptions {
  workspace?: WorkspaceDescriptor | null;
  localSnapshot?: DatabaseSnapshot | null;
  baseSnapshot?: DatabaseSnapshot | null;
  syncMeta?: WorkspaceSyncMeta;
  lastSyncedAt?: string | null;
  activeTab?: ActiveTab;
  forcePersistForRedirect?: boolean;
  temporaryRedirectOnly?: boolean;
  setAsActiveBoot?: boolean;
}

export type PersistBundleFn = (options?: PersistBundleOptions) => Promise<void>;

export type RunFlushLockedFn = (
  wsId: string,
  startEpoch: number,
  opts: { silent: boolean },
) => Promise<void>;

export interface OptimisticMutationParams<T> {
  computeLocal: (
    memoryWs: WorkspaceDescriptor,
    currentSnap: DatabaseSnapshot,
  ) => Promise<{
    nextSnapshot: DatabaseSnapshot;
    nextWorkspace?: WorkspaceDescriptor;
    addedSplitLineage?: Record<string, string>;
    addedDriveOps?: PendingDriveOp[];
    result: T;
    toastMessage?: string | null;
    stateExtras?: Partial<AppState>;
  }>;
  executeDirectRemote: (
    googleWs: WorkspaceDescriptor,
    preSnap: DatabaseSnapshot,
    localComputedResult: T,
    nextSnap: DatabaseSnapshot,
  ) => Promise<{
    confirmedSnapshot?: DatabaseSnapshot;
    confirmedWorkspace?: WorkspaceDescriptor;
  } | void>;
  busyLabel?: string;
  awaitRemote?: boolean;
}

export type ExecuteOptimisticMutationFn = <T>(
  params: OptimisticMutationParams<T>,
) => Promise<T | null>;

export type ExecuteLockedCatalogMutationFn = <T>(params: {
  busyMessage: string;
  fallbackResult: T;
  runPersist: (
    liveWs: WorkspaceDescriptor,
    liveSnap: DatabaseSnapshot,
  ) => Promise<{
    nextSnapshot: DatabaseSnapshot;
    toastMessage: string;
    result: T;
  }>;
}) => Promise<T>;

export function mergeCreatedEntities(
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

export function buildSnapshotStatePatch(snapshot: DatabaseSnapshot | null): {
  snapshot: DatabaseSnapshot | null;
  entities: EntityRecord[];
} {
  if (!snapshot) {
    return {
      snapshot: null,
      entities: [],
    };
  }
  return {
    snapshot,
    entities: snapshot.entities ?? [],
  };
}

export function setBrowserHash(hash: string): void {
  if (typeof window === 'undefined') return;
  const base = `${window.location.pathname}${window.location.search}`;
  window.history.replaceState(null, '', hash ? `${base}${hash}` : base);
}

export function handleErrorMessage(err: unknown): {
  message: string;
  isSessionExpired: boolean;
  isMissingDriveScope: boolean;
} {
  if (isMissingDriveScopeError(err)) {
    return {
      message: getDict().messages.missingDriveScopeError,
      isSessionExpired: false,
      isMissingDriveScope: true,
    };
  }
  const msg = err instanceof Error ? err.message : String(err);
  const isSessionExpired = msg.startsWith('SESSION_EXPIRED:');
  return {
    message: isSessionExpired ? msg.replace('SESSION_EXPIRED:', '').trim() : msg,
    isSessionExpired,
    isMissingDriveScope: false,
  };
}

export function isForbiddenWorkspaceOrApiError(err: unknown): boolean {
  if (err instanceof WorkspaceAccessError && err.status === 403) return true;
  return isForbiddenGoogleApiError(err);
}

export function isOnlineWithValidToken(): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  return Boolean(getCachedSession());
}
