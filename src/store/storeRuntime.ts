import type {
  AttachmentRecord,
  DatabaseSnapshot,
  EntityRecord,
  GoogleUserProfile,
  WorkspaceDescriptor,
} from '../types/domain';
import {
  clearAttachmentPreviewCache,
  getLocalAttachmentPreviewUrl,
  setLocalAttachmentPreviewUrl,
} from '../lib/attachmentPreview';
import {
  getRememberedAccount,
  getScopeInsufficientSession,
  isPendingAccountSwitchRedirect,
  isStaySignedInEnabled,
  syncCachedSessionFromStorage,
  type StoredToken,
} from '../lib/google/auth';
import {
  clearLegacySavedGoogleCredentials,
  getSavedApplicationsFolder,
  type SavedApplicationsFolder,
} from '../lib/google/config';
import { syncDynamicWebAppManifest } from '../lib/pwaManifest';
import type {
  ActiveBootPointer,
  CachedWorkspaceBundle,
} from '../lib/cache/cacheEngine';
import {
  createEmptySyncMeta,
  readFrame0HydrationCandidate,
  type QueuedPendingAttachment,
  type WorkspaceSyncMeta,
} from '../lib/snapshotCache';
import {
  combineRestorePayloads,
  countUnsyncedChanges,
  type MergeUxNotice,
  type RestoreDeletedPayload,
} from '../lib/syncMerge';
import {
  buildWorkspaceLinkParams,
  getWorkspaceDisplayName,
  parseWorkspaceLinkFromLocation,
  type WorkspaceLinkParams,
} from '../lib/workspaceUrl';
import { fmt, getDict } from '../i18n';
import {
  buildSnapshotStatePatch,
  type ActiveTab,
  type ToastAction,
  type WorkspaceSyncState,
} from './storeTypes';

const PENDING_QUEUED_ATTACHMENT_ID_PREFIX = 'pending:';
const PENDING_QUEUED_ATTACHMENT_BLOB_PREFIX = 'pending_blob:';

export function isPendingQueuedAttachment(
  att: Pick<AttachmentRecord, 'attachment_id'> | null | undefined,
): boolean {
  return Boolean(att?.attachment_id.startsWith(PENDING_QUEUED_ATTACHMENT_ID_PREFIX));
}

export function extractPendingQueueId(attachmentOrQueueId: string): string {
  return attachmentOrQueueId.startsWith(PENDING_QUEUED_ATTACHMENT_ID_PREFIX)
    ? attachmentOrQueueId.slice(PENDING_QUEUED_ATTACHMENT_ID_PREFIX.length)
    : attachmentOrQueueId;
}

export function revokePendingAttachmentBlobUrl(rawQueueId: string): void {
  clearAttachmentPreviewCache(`${PENDING_QUEUED_ATTACHMENT_BLOB_PREFIX}${rawQueueId}`);
}

export function materializePendingAttachmentRecords(
  entries: readonly QueuedPendingAttachment[],
  previousRecords: readonly AttachmentRecord[],
): AttachmentRecord[] {
  const activeBlobIds = new Set<string>();
  const nextRecords: AttachmentRecord[] = entries.map((e) => {
    const blobId = `${PENDING_QUEUED_ATTACHMENT_BLOB_PREFIX}${e.queueId}`;
    activeBlobIds.add(blobId);
    if (!getLocalAttachmentPreviewUrl(blobId)) {
      if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
        try {
          const blob = new Blob([e.buffer], { type: e.mimeType || 'image/webp' });
          setLocalAttachmentPreviewUrl(blobId, URL.createObjectURL(blob));
        } catch {
          // ignore non-DOM environments
        }
      }
    }
    return {
      attachment_id: `${PENDING_QUEUED_ATTACHMENT_ID_PREFIX}${e.queueId}`,
      order_id: e.orderId,
      target_type: e.targetType,
      target_id: e.targetId,
      category: e.category,
      file_name: e.fileName,
      mime_type: e.mimeType || 'image/webp',
      file_size: e.fileSize,
      drive_file_id: blobId,
      web_view_link: '',
      uploaded_by: e.accountEmail,
      created_at: e.createdAt,
      notes: e.notes ?? '',
    };
  });

  for (const prev of previousRecords) {
    if (
      prev.drive_file_id.startsWith(PENDING_QUEUED_ATTACHMENT_BLOB_PREFIX) &&
      !activeBlobIds.has(prev.drive_file_id)
    ) {
      clearAttachmentPreviewCache(prev.drive_file_id);
    }
  }

  return nextRecords;
}

export function revokeAllPendingAttachmentRecordUrls(records: readonly AttachmentRecord[]): void {
  for (const r of records) {
    if (r.drive_file_id.startsWith(PENDING_QUEUED_ATTACHMENT_BLOB_PREFIX)) {
      clearAttachmentPreviewCache(r.drive_file_id);
    }
  }
}

export const storeRuntime = {
  syncEpoch: 0,
  localMutationSeq: 0,
  lastFlushedMutationSeq: 0,
  baseSnapshotVersion: 0,
  lastAppliedCacheRevision: 0,
  lastAutoSyncCompletedAtMs: 0,
  restoreSessionPromise: null as Promise<void> | null,
  activeSilentFlushPromises: new Map<string, Promise<void>>(),
  pendingFollowUpSilentFlushWsIds: new Set<string>(),
  pendingCrossTabCacheCheckWsIds: new Set<string>(),
};

export function bumpSyncEpoch(): number {
  storeRuntime.syncEpoch += 1;
  storeRuntime.localMutationSeq = 0;
  storeRuntime.lastFlushedMutationSeq = 0;
  storeRuntime.lastAppliedCacheRevision = 0;
  storeRuntime.activeSilentFlushPromises.clear();
  storeRuntime.pendingFollowUpSilentFlushWsIds.clear();
  storeRuntime.pendingCrossTabCacheCheckWsIds.clear();
  return storeRuntime.syncEpoch;
}

interface WorkspaceRwWaiter {
  mode: 'read' | 'write';
  grant: () => void;
}

interface WorkspaceRwLockState {
  activeReaders: number;
  activeWriter: boolean;
  queue: WorkspaceRwWaiter[];
}

const workspaceRwLocks = new Map<string, WorkspaceRwLockState>();

function getOrCreateWorkspaceRwLock(workspaceId: string): WorkspaceRwLockState {
  let state = workspaceRwLocks.get(workspaceId);
  if (!state) {
    state = { activeReaders: 0, activeWriter: false, queue: [] };
    workspaceRwLocks.set(workspaceId, state);
  }
  return state;
}

function drainWorkspaceRwLock(workspaceId: string): void {
  const state = workspaceRwLocks.get(workspaceId);
  if (!state) return;

  while (state.queue.length > 0) {
    const head = state.queue[0];
    if (head.mode === 'read' && !state.activeWriter) {
      state.queue.shift();
      state.activeReaders += 1;
      head.grant();
    } else if (head.mode === 'write' && !state.activeWriter && state.activeReaders === 0) {
      state.queue.shift();
      state.activeWriter = true;
      head.grant();
      break;
    } else {
      break;
    }
  }

  if (!state.activeWriter && state.activeReaders === 0 && state.queue.length === 0) {
    workspaceRwLocks.delete(workspaceId);
  }
}

function acquireWorkspaceRwSlot(
  workspaceId: string,
  mode: 'read' | 'write',
): Promise<() => void> {
  const state = getOrCreateWorkspaceRwLock(workspaceId);
  return new Promise<() => void>((resolve) => {
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      if (mode === 'read') {
        state.activeReaders = Math.max(0, state.activeReaders - 1);
      } else {
        state.activeWriter = false;
      }
      drainWorkspaceRwLock(workspaceId);
    };
    state.queue.push({
      mode,
      grant: () => resolve(release),
    });
    drainWorkspaceRwLock(workspaceId);
  });
}

async function runWithCrossTabWebLock<T>(
  workspaceId: string,
  mode: 'shared' | 'exclusive',
  task: () => Promise<T>,
): Promise<T> {
  let entered = false;
  try {
    if (
      typeof navigator !== 'undefined' &&
      navigator.locks &&
      typeof navigator.locks.request === 'function'
    ) {
      return await navigator.locks.request(
        `trackmyorder:sync:${workspaceId}`,
        { mode },
        async () => {
          entered = true;
          return await task();
        },
      );
    }
  } catch (err) {
    if (entered) {
      throw err;
    }
  }
  return task();
}

export async function runWorkspaceExclusive<T>(
  workspaceId: string,
  task: () => Promise<T>,
): Promise<T> {
  const release = await acquireWorkspaceRwSlot(workspaceId, 'write');
  try {
    return await runWithCrossTabWebLock(workspaceId, 'exclusive', task);
  } finally {
    release();
  }
}

export async function runWorkspaceSharedUpload<T>(
  workspaceId: string,
  task: () => Promise<T>,
): Promise<T> {
  const release = await acquireWorkspaceRwSlot(workspaceId, 'read');
  try {
    return await runWithCrossTabWebLock(workspaceId, 'shared', task);
  } finally {
    release();
  }
}

export function hasPendingWorkspaceWriteWaiters(workspaceId: string): boolean {
  const state = workspaceRwLocks.get(workspaceId);
  return Boolean(state && state.queue.some((w) => w.mode === 'write'));
}

export function isWorkspaceWriteLocked(workspaceId: string): boolean {
  const state = workspaceRwLocks.get(workspaceId);
  return Boolean(state && (state.activeWriter || state.queue.some((w) => w.mode === 'write')));
}

interface InitialBootHydration {
  activeTab: ActiveTab;
  isAuthenticated: boolean;
  userProfile: GoogleUserProfile | null;
  rememberedAccount: GoogleUserProfile | null;
  staySignedIn: boolean;
  sessionExpired: boolean;
  missingDriveScope: boolean;
  driveScopeRetryNotice: boolean;
  activeWorkspace: WorkspaceDescriptor | null;
  snapshot: DatabaseSnapshot | null;
  baseSnapshot: DatabaseSnapshot | null;
  syncMeta: WorkspaceSyncMeta;
  syncState: WorkspaceSyncState;
  unsyncedCount: number;
  lastSyncedAt: string | null;
  isHydratingCache: boolean;
  entities: EntityRecord[];
  applicationsFolder: SavedApplicationsFolder | null;
  pendingLink: WorkspaceLinkParams | null;
  busyMessage: string | null;
}

function buildFullBootHydration(
  bundle: CachedWorkspaceBundle,
  cachedSession: StoredToken | null,
  scopeInsufficientSession: StoredToken | null,
  remembered: GoogleUserProfile | null,
  staySignedIn: boolean,
  email: string | null,
): InitialBootHydration {
  storeRuntime.lastAppliedCacheRevision = Math.max(
    storeRuntime.lastAppliedCacheRevision,
    bundle.revision,
  );
  const patch = buildSnapshotStatePatch(bundle.localSnapshot);
  const unsynced = countUnsyncedChanges(
    bundle.baseSnapshot,
    bundle.localSnapshot,
    bundle.syncMeta,
  );
  const tab: ActiveTab =
    bundle.activeTab === 'orders' || bundle.activeTab === 'settings' ? bundle.activeTab : 'inbox';
  const linkParams = buildWorkspaceLinkParams(bundle.workspace, bundle.localSnapshot.meta);
  syncDynamicWebAppManifest(linkParams, getWorkspaceDisplayName(bundle.workspace));
  const missingDriveScope = Boolean(scopeInsufficientSession);

  return {
    activeTab: tab,
    isAuthenticated: true,
    userProfile: cachedSession?.profile ?? scopeInsufficientSession?.profile ?? remembered,
    rememberedAccount: remembered,
    staySignedIn,
    sessionExpired: !cachedSession && !missingDriveScope,
    missingDriveScope,
    driveScopeRetryNotice: false,
    activeWorkspace: bundle.workspace,
    ...patch,
    baseSnapshot: bundle.baseSnapshot,
    syncMeta: bundle.syncMeta,
    unsyncedCount: unsynced,
    syncState: unsynced > 0 ? 'pending_push' : cachedSession ? 'idle' : 'cached_offline',
    lastSyncedAt: bundle.lastSyncedAt || null,
    isHydratingCache: false,
    applicationsFolder: getSavedApplicationsFolder(email),
    pendingLink: null,
    busyMessage: null,
  };
}

function buildPointerBootHydration(
  pointer: ActiveBootPointer,
  cachedSession: StoredToken | null,
  scopeInsufficientSession: StoredToken | null,
  remembered: GoogleUserProfile | null,
  staySignedIn: boolean,
  email: string | null,
): InitialBootHydration {
  storeRuntime.lastAppliedCacheRevision = Math.max(
    storeRuntime.lastAppliedCacheRevision,
    pointer.revision,
  );
  const tab: ActiveTab =
    pointer.activeTab === 'orders' || pointer.activeTab === 'settings'
      ? pointer.activeTab
      : 'inbox';
  const linkParams = buildWorkspaceLinkParams(pointer.workspace);
  syncDynamicWebAppManifest(linkParams, getWorkspaceDisplayName(pointer.workspace));
  const missingDriveScope = Boolean(scopeInsufficientSession);

  return {
    activeTab: tab,
    isAuthenticated: true,
    userProfile: cachedSession?.profile ?? scopeInsufficientSession?.profile ?? remembered,
    rememberedAccount: remembered,
    staySignedIn,
    sessionExpired: !cachedSession && !missingDriveScope,
    missingDriveScope,
    driveScopeRetryNotice: false,
    activeWorkspace: pointer.workspace,
    ...buildSnapshotStatePatch(null),
    baseSnapshot: null,
    syncMeta: createEmptySyncMeta(),
    unsyncedCount: pointer.unsyncedCount ?? (pointer.hasUnsyncedChanges ? 1 : 0),
    syncState: pointer.hasUnsyncedChanges
      ? 'pending_push'
      : cachedSession
        ? 'idle'
        : 'cached_offline',
    lastSyncedAt: pointer.lastSyncedAt || null,
    isHydratingCache: true,
    applicationsFolder: getSavedApplicationsFolder(email),
    pendingLink: null,
    busyMessage: null,
  };
}

function buildNoWorkspaceBootHydration(params: {
  isAuthenticated: boolean;
  userProfile: GoogleUserProfile | null;
  remembered: GoogleUserProfile | null;
  staySignedIn: boolean;
  missingDriveScope: boolean;
  email: string | null;
  urlLink: WorkspaceLinkParams | null;
  busyMessage: string | null;
}): InitialBootHydration {
  return {
    activeTab: 'inbox',
    isAuthenticated: params.isAuthenticated,
    userProfile: params.userProfile,
    rememberedAccount: params.remembered,
    staySignedIn: params.staySignedIn,
    sessionExpired: false,
    missingDriveScope: params.missingDriveScope,
    driveScopeRetryNotice: false,
    activeWorkspace: null,
    ...buildSnapshotStatePatch(null),
    baseSnapshot: null,
    syncMeta: createEmptySyncMeta(),
    unsyncedCount: 0,
    syncState: 'idle',
    lastSyncedAt: null,
    isHydratingCache: false,
    applicationsFolder: getSavedApplicationsFolder(params.email),
    pendingLink: params.urlLink,
    busyMessage: params.busyMessage,
  };
}

function resolveBootAccountContext() {
  const cachedSession = syncCachedSessionFromStorage();
  const scopeInsufficientSession = cachedSession ? null : getScopeInsufficientSession();
  const remembered =
    getRememberedAccount() ??
    cachedSession?.profile ??
    scopeInsufficientSession?.profile ??
    null;
  const email =
    cachedSession?.profile?.email ??
    scopeInsufficientSession?.profile?.email ??
    remembered?.email ??
    null;
  return { cachedSession, scopeInsufficientSession, remembered, email };
}

export function computeFrame0BootState(): InitialBootHydration {
  clearLegacySavedGoogleCredentials();
  const staySignedIn = isStaySignedInEnabled();
  const { cachedSession, scopeInsufficientSession, remembered, email } =
    resolveBootAccountContext();
  const missingDriveScope = Boolean(scopeInsufficientSession);
  const pendingSwitch = isPendingAccountSwitchRedirect();
  const urlLink =
    typeof window !== 'undefined' && window.location
      ? parseWorkspaceLinkFromLocation(window.location.hash, window.location.search)
      : null;

  const candidate = readFrame0HydrationCandidate({
    expectedAccountEmail: email,
    targetSheetId: urlLink?.sheetId ?? null,
    staySignedIn,
    skipForAccountSwitch: pendingSwitch,
  });

  if (candidate?.kind === 'full') {
    return buildFullBootHydration(
      candidate.bundle,
      cachedSession,
      scopeInsufficientSession,
      remembered,
      staySignedIn,
      email,
    );
  }
  if (candidate?.kind === 'pointer_only') {
    return buildPointerBootHydration(
      candidate.pointer,
      cachedSession,
      scopeInsufficientSession,
      remembered,
      staySignedIn,
      email,
    );
  }

  if (urlLink) {
    syncDynamicWebAppManifest(urlLink, urlLink.name);
  }

  if (missingDriveScope && !pendingSwitch) {
    return buildNoWorkspaceBootHydration({
      isAuthenticated: true,
      userProfile: scopeInsufficientSession?.profile ?? remembered,
      remembered,
      staySignedIn,
      missingDriveScope: true,
      email,
      urlLink,
      busyMessage: null,
    });
  }

  const isSignedInDeepLink = Boolean(cachedSession && urlLink && !pendingSwitch);
  return buildNoWorkspaceBootHydration({
    isAuthenticated: isSignedInDeepLink,
    userProfile: isSignedInDeepLink ? cachedSession!.profile : null,
    remembered,
    staySignedIn,
    missingDriveScope: false,
    email,
    urlLink,
    busyMessage: isSignedInDeepLink ? getDict().messages.syncingDb : null,
  });
}

export function formatMergeNoticesForToast(
  notices: readonly MergeUxNotice[],
  onRestore: (payload: RestoreDeletedPayload) => void,
): { toastMessage: string | null; toastAction: ToastAction | null } {
  if (notices.length === 0) {
    return { toastMessage: null, toastAction: null };
  }

  const dict = getDict();
  const restoreNotices = notices.filter((n) => n.restorePayload);
  const combinedPayload = combineRestorePayloads(restoreNotices.map((n) => n.restorePayload));
  const primary = restoreNotices[0] ?? notices[0];
  const label = primary.label || dict.app.name;

  let toastMessage: string;
  switch (primary.kind) {
    case 'local_edit_dropped_by_remote_delete':
      toastMessage =
        restoreNotices.length > 1
          ? `${fmt(dict.sync.noticeRemoteDeleted, { label })} (+${restoreNotices.length - 1})`
          : fmt(dict.sync.noticeRemoteDeleted, { label });
      break;
    case 'delete_cancelled_by_remote_edit':
      toastMessage = fmt(dict.sync.noticeDeleteCancelled, { label });
      break;
    case 'entity_delete_cancelled_by_reference':
      toastMessage = fmt(dict.sync.noticeEntityDeleteCancelled, { label });
      break;
    case 'split_conflict_reverted':
      toastMessage = dict.sync.noticeSplitConflictReverted;
      break;
    case 'empty_shell_dropped':
      toastMessage = dict.sync.noticeEmptyShellDropped;
      break;
    case 'return_binding_preserved':
      toastMessage = fmt(dict.sync.noticeReturnBindingPreserved, { label });
      break;
    case 'status_advanced_remotely':
      toastMessage = fmt(dict.sync.noticeStatusAdvanced, { label });
      break;
    case 'notes_merged':
      toastMessage = fmt(dict.sync.noticeNotesMerged, { label });
      break;
    default:
      toastMessage = dict.sync.syncedLatestChanges;
  }

  const toastAction: ToastAction | null = combinedPayload
    ? {
        label: dict.sync.undoRestoreBtn,
        onAction: () => onRestore(combinedPayload),
      }
    : null;

  return { toastMessage, toastAction };
}
