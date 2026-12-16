import type {
  DatabaseMeta,
  DatabaseSnapshot,
  EntityRecord,
  EntityType,
  OrderRecord,
  WorkspaceDescriptor,
} from '../types/domain';
import { buildOrderAttachmentsFolderName } from '../lib/attachmentNaming';
import { nowIso } from '../lib/id';
import type { WorkspaceLinkParams } from '../lib/workspaceUrl';
import {
  APP_ROLE_ATTACHMENTS_ROOT,
  APP_ROLE_IMAGES_ROOT,
  APP_ROLE_ORDER_ATTACHMENTS,
} from '../lib/google/config';
import {
  createSubfolder,
  DriveApiError,
  findOrderAttachmentsSubfolder,
  findSubfolderByRole,
  renameDriveFile,
  type DriveFileMeta,
} from '../lib/google/driveClient';
import {
  allocateDeterministicEntityId,
  makeIgnoredUnlinkedKey,
  normalizeEntityName,
  resolveOrderMerchant,
} from '../lib/google/schema';
import {
  patchMetaKeysRaw,
  SheetsApiError,
  updateCellsByIdRaw,
} from '../lib/google/sheetsClient';

export class WorkspaceAccessError extends Error {
  code: 'NO_ACCESS' | 'NOT_FOUND' | 'READ_ONLY_UNINIT';
  status: number;
  link: WorkspaceLinkParams;

  constructor(
    code: 'NO_ACCESS' | 'NOT_FOUND' | 'READ_ONLY_UNINIT',
    status: number,
    link: WorkspaceLinkParams,
    message: string,
  ) {
    super(message);
    this.name = 'WorkspaceAccessError';
    this.code = code;
    this.status = status;
    this.link = link;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export function mapToWorkspaceAccessError(err: unknown, link: WorkspaceLinkParams): unknown {
  if (err instanceof DriveApiError || err instanceof SheetsApiError) {
    if (err.status === 403) {
      return new WorkspaceAccessError('NO_ACCESS', 403, link, err.message);
    }
    if (err.status === 404) {
      return new WorkspaceAccessError('NOT_FOUND', 404, link, err.message);
    }
  }
  return err;
}

export function isSessionExpiredError(err: unknown): boolean {
  return err instanceof Error && err.message.startsWith('SESSION_EXPIRED:');
}

export function assertEditableWorkspace(workspace: WorkspaceDescriptor): void {
  if (!workspace.canEdit) {
    throw new Error('READ_ONLY_WORKSPACE: Cannot modify entities in a read-only workspace.');
  }
}

// Deduplicates concurrent lazy `images/` creations per workspace and caches created folder IDs
// even if a subsequent `_Meta` sheet write fails (prevents orphaned duplicate `images/` folders).
const inFlightImagesFolderCreates = new Map<
  string,
  Promise<{ folderId: string; updatedMeta?: DatabaseMeta }>
>();
const cachedImagesFolderByWorkspace = new Map<string, string>();

// Deduplicates concurrent lazy `attachments/` root folder creations per workspace.
const inFlightAttachmentsRootCreates = new Map<
  string,
  Promise<{ attachmentsRootId: string; updatedMeta?: DatabaseMeta }>
>();
const cachedAttachmentsRootByWorkspace = new Map<string, string>();

// Deduplicates concurrent lazy per-order attachment folder creations (prevents duplicate Drive folders
// when uploading multiple screenshots/photos to a brand-new order at once).
const inFlightOrderFolderCreates = new Map<
  string,
  Promise<{ folderId: string; updatedOrder?: OrderRecord; updatedMeta?: DatabaseMeta }>
>();
const cachedOrderFolderByKey = new Map<string, string>();
// Tracks Drive order folders already verified as non-trashed during this session.
const verifiedOrderFolderIds = new Set<string>();

function orderFolderCacheKey(workspaceId: string, orderId: string): string {
  return `${workspaceId}\u0000${orderId}`;
}

export function getCachedImagesFolderForWorkspace(spreadsheetId: string): string | undefined {
  return cachedImagesFolderByWorkspace.get(spreadsheetId);
}

export function isOrderAttachmentFolderVerified(folderId: string): boolean {
  return verifiedOrderFolderIds.has(folderId);
}

export function markOrderAttachmentFolderVerified(folderId: string): void {
  verifiedOrderFolderIds.add(folderId);
}

export function evictOrderAttachmentFolderCache(
  workspaceId: string,
  orderId: string,
  explicitFolderId?: string,
): string | undefined {
  const cacheKey = orderFolderCacheKey(workspaceId, orderId);
  const cachedFolderId = cachedOrderFolderByKey.get(cacheKey);
  cachedOrderFolderByKey.delete(cacheKey);
  if (cachedFolderId) verifiedOrderFolderIds.delete(cachedFolderId);
  if (explicitFolderId) verifiedOrderFolderIds.delete(explicitFolderId);
  return cachedFolderId;
}

/**
 * Clears session-scoped Drive folder lookup caches (invoked on sign-out, cross-tab sign-out,
 * workspace close, and tests to prevent stale IDs or cross-account bleed).
 */
export function clearWorkspaceFolderCaches(workspaceId?: string): void {
  if (!workspaceId) {
    cachedImagesFolderByWorkspace.clear();
    cachedAttachmentsRootByWorkspace.clear();
    cachedOrderFolderByKey.clear();
    verifiedOrderFolderIds.clear();
    return;
  }
  cachedImagesFolderByWorkspace.delete(workspaceId);
  cachedAttachmentsRootByWorkspace.delete(workspaceId);
  const prefix = `${workspaceId}\u0000`;
  for (const [key, folderId] of cachedOrderFolderByKey.entries()) {
    if (key.startsWith(prefix)) {
      cachedOrderFolderByKey.delete(key);
      verifiedOrderFolderIds.delete(folderId);
    }
  }
}

export function resolveCanonicalMerchantForFolder(
  order: OrderRecord,
  entities?: readonly EntityRecord[],
): string {
  if (!entities || entities.length === 0) return order.merchant;
  const resolved = resolveOrderMerchant(order, entities, '');
  return resolved.displayName || order.merchant;
}

/**
 * Best-effort syncs Google Drive per-order attachment folder names when canonical Merchant
 * entities are renamed, merged, or reconciled. Runs with bounded concurrency and silently
 * ignores collaborator 403/404 permission errors under `drive.file`.
 */
export async function syncOrderAttachmentFolderNames(
  workspace: WorkspaceDescriptor,
  previousOrders: readonly OrderRecord[],
  updatedOrders: readonly OrderRecord[],
  prevEntities: readonly EntityRecord[] | undefined,
  nextEntities: readonly EntityRecord[] | undefined,
): Promise<void> {
  if (workspace.mode !== 'google' || updatedOrders.length === 0) return;

  const prevById = new Map(previousOrders.map((o) => [o.order_id, o]));
  const tasks: Array<{ folderId: string; newName: string }> = [];

  for (const nextOrder of updatedOrders) {
    if (!nextOrder.attachments_folder_id) continue;
    const prevOrder = prevById.get(nextOrder.order_id) ?? nextOrder;
    const oldMerchant = resolveCanonicalMerchantForFolder(prevOrder, prevEntities);
    const newMerchant = resolveCanonicalMerchantForFolder(nextOrder, nextEntities);
    const oldName = buildOrderAttachmentsFolderName(prevOrder, oldMerchant);
    const newName = buildOrderAttachmentsFolderName(nextOrder, newMerchant);
    if (newName !== oldName) {
      tasks.push({ folderId: nextOrder.attachments_folder_id, newName });
    }
  }

  const BATCH_SIZE = 4;
  for (let i = 0; i < tasks.length; i += BATCH_SIZE) {
    const batch = tasks.slice(i, i + BATCH_SIZE);
    await Promise.all(
      batch.map(async ({ folderId, newName }) => {
        try {
          await renameDriveFile(folderId, newName);
        } catch {
          // Best-effort: collaborators under drive.file may lack rename permission
        }
      }),
    );
  }
}

export async function ensureImagesRootFolder(
  workspace: WorkspaceDescriptor,
  meta: DatabaseMeta,
  now: string,
): Promise<{ imagesFolderId: string; updatedMeta?: DatabaseMeta }> {
  const existing =
    meta.images_folder_id ||
    workspace.imagesFolderId ||
    cachedImagesFolderByWorkspace.get(workspace.id) ||
    '';
  if (existing) {
    return { imagesFolderId: existing };
  }

  const rootFolderId = meta.root_folder_id || workspace.rootFolderId;
  if (!rootFolderId) {
    return { imagesFolderId: '' };
  }

  let pending = inFlightImagesFolderCreates.get(workspace.id);
  if (!pending) {
    pending = (async () => {
      const createdImages = await createSubfolder(rootFolderId, 'images', APP_ROLE_IMAGES_ROOT);
      cachedImagesFolderByWorkspace.set(workspace.id, createdImages.id);
      const nextMeta: DatabaseMeta = {
        ...meta,
        images_folder_id: createdImages.id,
        updated_at: now,
      };
      try {
        await patchMetaKeysRaw(workspace.id, {
          images_folder_id: createdImages.id,
          updated_at: now,
        });
      } catch {
        // L8: Keep using the created folder ID even if writing _Meta fails transiently
      }
      return { folderId: createdImages.id, updatedMeta: nextMeta };
    })().finally(() => {
      inFlightImagesFolderCreates.delete(workspace.id);
    });
    inFlightImagesFolderCreates.set(workspace.id, pending);
  }

  try {
    const resolved = await pending;
    return { imagesFolderId: resolved.folderId, updatedMeta: resolved.updatedMeta };
  } catch {
    return { imagesFolderId: '' };
  }
}

export async function ensureAttachmentsRootFolder(
  workspace: WorkspaceDescriptor,
  meta: DatabaseMeta,
  now: string,
  overrideAttachmentsRootId?: string,
): Promise<{ attachmentsRootId: string; updatedMeta?: DatabaseMeta }> {
  const existing =
    overrideAttachmentsRootId ||
    meta.attachments_folder_id ||
    workspace.attachmentsFolderId ||
    cachedAttachmentsRootByWorkspace.get(workspace.id) ||
    '';
  if (existing) {
    cachedAttachmentsRootByWorkspace.set(workspace.id, existing);
    const updatedMeta = !meta.attachments_folder_id
      ? { ...meta, attachments_folder_id: existing, updated_at: now }
      : undefined;
    return { attachmentsRootId: existing, updatedMeta };
  }

  const rootFolderId = meta.root_folder_id || workspace.rootFolderId;
  if (!rootFolderId) {
    throw new Error('NEED_ATTACHMENTS_FOLDER: Attachments folder is not configured yet.');
  }

  let pending = inFlightAttachmentsRootCreates.get(workspace.id);
  if (!pending) {
    pending = (async () => {
      let found: DriveFileMeta | null = null;
      try {
        found = await findSubfolderByRole(rootFolderId, APP_ROLE_ATTACHMENTS_ROOT);
      } catch {
        found = null;
      }

      let folderId = found && !found.trashed ? found.id : '';
      if (!folderId) {
        const createdRoot = await createSubfolder(
          rootFolderId,
          'attachments',
          APP_ROLE_ATTACHMENTS_ROOT,
        );
        folderId = createdRoot.id;
      }

      cachedAttachmentsRootByWorkspace.set(workspace.id, folderId);

      const updatedMeta: DatabaseMeta = {
        ...meta,
        attachments_folder_id: folderId,
        updated_at: now,
      };
      try {
        await patchMetaKeysRaw(workspace.id, {
          attachments_folder_id: folderId,
          updated_at: now,
        });
      } catch {
        // Keep using discovered/created folder ID even if `_Meta` patch fails transiently
      }
      return { attachmentsRootId: folderId, updatedMeta };
    })().finally(() => {
      inFlightAttachmentsRootCreates.delete(workspace.id);
    });
    inFlightAttachmentsRootCreates.set(workspace.id, pending);
  }

  return pending;
}

/**
 * Resolves (or lazily creates) the single deterministic Google Drive subfolder for an order:
 * 1. Reuses `order.attachments_folder_id` (unless `forceRecover` is true after a 404/trashed upload).
 * 2. Deduplicates concurrent creates per `(workspaceId, orderId)` via `inFlightOrderFolderCreates`.
 * 3. Self-heals via `findOrderAttachmentsSubfolder(attachmentsRootId, order.order_id)` using
 *    `appProperties.order_id` before creating a new folder, ensuring 1 order = 1 folder across devices.
 * 4. Names the folder deterministically via `buildOrderAttachmentsFolderName`.
 */
export async function ensureOrderAttachmentsFolder(
  workspace: WorkspaceDescriptor,
  meta: DatabaseMeta,
  order: OrderRecord,
  options?: {
    overrideAttachmentsRootId?: string;
    entities?: readonly EntityRecord[];
    forceRecover?: boolean;
  },
): Promise<{
  folderId: string;
  updatedOrder?: OrderRecord;
  updatedMeta?: DatabaseMeta;
}> {
  const cacheKey = orderFolderCacheKey(workspace.id, order.order_id);

  if (options?.forceRecover) {
    const staleId = order.attachments_folder_id || cachedOrderFolderByKey.get(cacheKey);
    if (staleId) verifiedOrderFolderIds.delete(staleId);
    cachedOrderFolderByKey.delete(cacheKey);
  } else {
    const existingId = order.attachments_folder_id || cachedOrderFolderByKey.get(cacheKey) || '';
    if (existingId) {
      cachedOrderFolderByKey.set(cacheKey, existingId);
      const now = nowIso();
      const updatedOrder = !order.attachments_folder_id
        ? { ...order, attachments_folder_id: existingId, updated_at: now }
        : undefined;
      const cachedRootId = cachedAttachmentsRootByWorkspace.get(workspace.id);
      const updatedMeta =
        !meta.attachments_folder_id && cachedRootId
          ? { ...meta, attachments_folder_id: cachedRootId, updated_at: now }
          : undefined;
      return { folderId: existingId, updatedOrder, updatedMeta };
    }
  }

  let pending = inFlightOrderFolderCreates.get(cacheKey);
  if (!pending) {
    pending = (async () => {
      const now = nowIso();
      const { attachmentsRootId, updatedMeta } = await ensureAttachmentsRootFolder(
        workspace,
        meta,
        now,
        options?.overrideAttachmentsRootId,
      );

      const canonicalMerchant = resolveCanonicalMerchantForFolder(order, options?.entities);
      const deterministicName = buildOrderAttachmentsFolderName(order, canonicalMerchant);

      let found: DriveFileMeta | null = null;
      try {
        found = await findOrderAttachmentsSubfolder(attachmentsRootId, order.order_id);
      } catch {
        found = null;
      }

      let folderId = found && !found.trashed ? found.id : '';
      if (folderId && found && found.name !== deterministicName) {
        try {
          await renameDriveFile(folderId, deterministicName);
        } catch {
          // Ignore 403/404 for collaborators under drive.file
        }
      }

      if (!folderId) {
        const createdOrderFolder = await createSubfolder(
          attachmentsRootId,
          deterministicName,
          APP_ROLE_ORDER_ATTACHMENTS,
          { order_id: order.order_id },
        );
        folderId = createdOrderFolder.id;
      }

      cachedOrderFolderByKey.set(cacheKey, folderId);
      verifiedOrderFolderIds.add(folderId);

      const updatedOrder: OrderRecord = {
        ...order,
        attachments_folder_id: folderId,
        updated_at: now,
      };
      try {
        await updateCellsByIdRaw(workspace.id, [
          {
            tab: 'Orders',
            id: updatedOrder.order_id,
            cells: { attachments_folder_id: folderId, updated_at: now },
          },
        ]);
      } catch {
        // Keep using the created/discovered folder ID even if writing Orders fails transiently
      }

      return { folderId, updatedOrder, updatedMeta };
    })().finally(() => {
      inFlightOrderFolderCreates.delete(cacheKey);
    });
    inFlightOrderFolderCreates.set(cacheKey, pending);
  }

  return pending;
}

export function resolveOrStageEntity(
  entitiesPool: EntityRecord[],
  entityType: EntityType,
  rawName: string | undefined,
  explicitEntityId: string | undefined,
  now: string,
  allowCreate: boolean,
): { entity_id: string; name: string; created: EntityRecord | null } {
  const explicitId = (explicitEntityId ?? '').trim();
  const cleanName = (rawName ?? '').trim();

  if (explicitId) {
    const byId = entitiesPool.find(
      (e) => e.entity_id === explicitId && e.entity_type === entityType,
    );
    if (byId) {
      return { entity_id: byId.entity_id, name: byId.name, created: null };
    }
  }

  if (!cleanName) {
    return { entity_id: '', name: '', created: null };
  }

  const norm = normalizeEntityName(cleanName);
  const exactActive = entitiesPool.find(
    (e) =>
      e.entity_type === entityType &&
      e.status === 'active' &&
      normalizeEntityName(e.normalized_name || e.name) === norm,
  );
  if (exactActive) {
    return { entity_id: exactActive.entity_id, name: exactActive.name, created: null };
  }

  const exactAny = entitiesPool.find(
    (e) =>
      e.entity_type === entityType &&
      normalizeEntityName(e.normalized_name || e.name) === norm,
  );
  if (exactAny) {
    return { entity_id: exactAny.entity_id, name: exactAny.name, created: null };
  }

  if (!allowCreate) {
    return { entity_id: '', name: cleanName, created: null };
  }

  const entityId = allocateDeterministicEntityId(entityType, norm, entitiesPool);
  const created: EntityRecord = {
    entity_id: entityId,
    entity_type: entityType,
    name: cleanName,
    normalized_name: norm,
    status: 'active',
    notes: '',
    created_at: now,
    updated_at: now,
  };
  entitiesPool.push(created);
  return { entity_id: created.entity_id, name: created.name, created };
}

/**
 * Removes newly created entity keys from `_Meta.ignored_unlinked` when present.
 */
export function reconcileIgnoredUnlinkedForCreatedEntities(
  currentSnapshot: DatabaseSnapshot | undefined,
  entitiesReady: boolean,
  createdEntities: readonly EntityRecord[],
  now: string,
): { nextMeta?: DatabaseMeta; metaPatch: Record<string, string> } {
  const metaPatch: Record<string, string> = {};
  if (!currentSnapshot) {
    return { nextMeta: undefined, metaPatch };
  }
  let nextMeta = currentSnapshot.meta;
  if (
    entitiesReady &&
    createdEntities.length > 0 &&
    (currentSnapshot.meta.ignored_unlinked?.length ?? 0) > 0
  ) {
    const createdKeys = new Set(
      createdEntities.map((e) => makeIgnoredUnlinkedKey(e.entity_type, e.normalized_name)),
    );
    const filteredIgnored = (currentSnapshot.meta.ignored_unlinked ?? []).filter(
      (k) => !createdKeys.has(k),
    );
    if (filteredIgnored.length !== (currentSnapshot.meta.ignored_unlinked ?? []).length) {
      nextMeta = { ...currentSnapshot.meta, ignored_unlinked: filteredIgnored, updated_at: now };
      metaPatch.ignored_unlinked = JSON.stringify(filteredIgnored);
      metaPatch.updated_at = now;
    }
  }
  return { nextMeta, metaPatch };
}
