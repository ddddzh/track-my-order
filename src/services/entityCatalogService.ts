import type {
  DatabaseMeta,
  DatabaseSnapshot,
  EntityRecord,
  EntityType,
  OrderRecord,
  ReturnRecord,
  ShipmentRecord,
  WorkspaceDescriptor,
} from '../types/domain';
import { nowIso } from '../lib/id';
import {
  allocateDeterministicEntityId,
  entityRecordToMap,
  makeIgnoredUnlinkedKey,
  normalizeEntityName,
} from '../lib/google/schema';
import {
  appendRecordsRaw,
  deleteRowsById,
  patchMetaKeysRaw,
  updateCellsByIdRaw,
  type CellPatchById,
} from '../lib/google/sheetsClient';
import {
  assertEditableWorkspace,
  syncOrderAttachmentFolderNames,
} from './workspaceCore';
import {
  propagateCanonicalEntityAcrossSnapshot,
  unlinkEntityAcrossSnapshot,
} from './entityReferenceGraph';

export async function persistCreateEntity(
  workspace: WorkspaceDescriptor,
  snapshot: DatabaseSnapshot,
  input: {
    entity_type: EntityType;
    name: string;
    notes?: string;
  },
): Promise<{
  entity: EntityRecord;
  nextSnapshot: DatabaseSnapshot;
}> {
  assertEditableWorkspace(workspace);
  const cleanName = input.name.trim();
  if (!cleanName) {
    throw new Error('ENTITY_NAME_EMPTY: Entity name cannot be empty.');
  }

  const norm = normalizeEntityName(cleanName);
  const existingEntities = snapshot.entities ?? [];
  const conflict = existingEntities.find(
    (e) =>
      e.entity_type === input.entity_type &&
      normalizeEntityName(e.normalized_name || e.name) === norm,
  );
  if (conflict) {
    throw new Error(
      conflict.status === 'archived'
        ? `ENTITY_ARCHIVED_CONFLICT: "${conflict.name}" already exists in Archived entities. Restore it instead.`
        : `ENTITY_ALREADY_EXISTS: "${conflict.name}" already exists.`,
    );
  }

  const now = nowIso();
  const entity: EntityRecord = {
    entity_id: allocateDeterministicEntityId(input.entity_type, norm, existingEntities),
    entity_type: input.entity_type,
    name: cleanName,
    normalized_name: norm,
    status: 'active',
    notes: (input.notes ?? '').trim(),
    created_at: now,
    updated_at: now,
  };

  const ignoreKey = makeIgnoredUnlinkedKey(entity.entity_type, entity.normalized_name);
  const existingIgnored = snapshot.meta.ignored_unlinked ?? [];
  const filteredIgnored = existingIgnored.filter((k) => k !== ignoreKey);
  const ignoredChanged = filteredIgnored.length !== existingIgnored.length;
  const nextMeta = ignoredChanged
    ? { ...snapshot.meta, ignored_unlinked: filteredIgnored, updated_at: now }
    : snapshot.meta;

  if (workspace.mode === 'google') {
    await appendRecordsRaw(workspace.id, 'Entities', [entityRecordToMap(entity)]);
    if (ignoredChanged) {
      await patchMetaKeysRaw(workspace.id, {
        ignored_unlinked: JSON.stringify(filteredIgnored),
        updated_at: now,
      });
    }
  }

  return {
    entity,
    nextSnapshot: {
      ...snapshot,
      meta: nextMeta,
      entities: [...existingEntities, entity],
      hasEntitiesTab: true,
    },
  };
}

/**
 * Renames an entity and propagates the new canonical name across ALL referencing rows:
 * covers BOTH `*_id === entityId` matches AND empty-`*_id` normalized text matches (backfilling `*_id`).
 */
export async function persistRenameEntity(
  workspace: WorkspaceDescriptor,
  snapshot: DatabaseSnapshot,
  entityId: string,
  newName: string,
): Promise<{
  entity: EntityRecord;
  updatedOrders: OrderRecord[];
  updatedShipments: ShipmentRecord[];
  updatedReturns: ReturnRecord[];
  nextSnapshot: DatabaseSnapshot;
}> {
  assertEditableWorkspace(workspace);
  const cleanName = newName.trim();
  if (!cleanName) {
    throw new Error('ENTITY_NAME_EMPTY: Entity name cannot be empty.');
  }

  const existingEntities = snapshot.entities ?? [];
  const target = existingEntities.find((e) => e.entity_id === entityId);
  if (!target) {
    throw new Error(`ENTITY_NOT_FOUND: Entity "${entityId}" not found.`);
  }

  const newNormalized = normalizeEntityName(cleanName);
  const duplicate = existingEntities.find(
    (e) =>
      e.entity_id !== entityId &&
      e.entity_type === target.entity_type &&
      normalizeEntityName(e.normalized_name || e.name) === newNormalized,
  );
  if (duplicate) {
    throw new Error(
      `ENTITY_NAME_CONFLICT: "${duplicate.name}" already exists. Use Merge instead of Rename.`,
    );
  }

  const now = nowIso();
  const updatedEntity: EntityRecord = {
    ...target,
    name: cleanName,
    normalized_name: newNormalized,
    updated_at: now,
  };

  const propagated = propagateCanonicalEntityAcrossSnapshot(
    snapshot,
    target,
    updatedEntity.entity_id,
    cleanName,
    now,
  );

  const cellUpdates: CellPatchById[] = [
    {
      tab: 'Entities',
      id: updatedEntity.entity_id,
      cells: {
        name: updatedEntity.name,
        normalized_name: updatedEntity.normalized_name,
        updated_at: now,
      },
    },
    ...propagated.cellUpdates,
  ];

  if (workspace.mode === 'google') {
    await updateCellsByIdRaw(workspace.id, cellUpdates, { strictColumns: true });
  }

  const nextEntities = existingEntities.map((e) => (e.entity_id === entityId ? updatedEntity : e));
  const nextSnapshot: DatabaseSnapshot = {
    ...snapshot,
    orders: propagated.nextOrders,
    shipments: propagated.nextShipments,
    returns: propagated.nextReturns,
    entities: nextEntities,
  };

  if (updatedEntity.entity_type === 'merchant' && propagated.updatedOrders.length > 0) {
    await syncOrderAttachmentFolderNames(
      workspace,
      snapshot.orders,
      propagated.updatedOrders,
      existingEntities,
      nextEntities,
    );
  }

  return {
    entity: updatedEntity,
    updatedOrders: propagated.updatedOrders,
    updatedShipments: propagated.updatedShipments,
    updatedReturns: propagated.updatedReturns,
    nextSnapshot,
  };
}

/**
 * Merges `sourceEntityId` into `targetEntityId` (Constraints 5 & 6):
 * 1. Migrates ALL referencing rows (both `*_id === sourceEntityId` AND empty-`*_id` normalized text matches)
 *    to `targetEntityId` + `target.name` snapshot via targeted cell updates FIRST.
 * 2. Physically deletes the `sourceEntityId` row from `Entities` ONLY AFTER reference migration succeeds.
 */
export async function persistMergeEntities(
  workspace: WorkspaceDescriptor,
  snapshot: DatabaseSnapshot,
  sourceEntityId: string,
  targetEntityId: string,
): Promise<{
  target: EntityRecord;
  deletedEntityId: string;
  migratedCount: number;
  updatedOrders: OrderRecord[];
  updatedShipments: ShipmentRecord[];
  updatedReturns: ReturnRecord[];
  nextSnapshot: DatabaseSnapshot;
}> {
  assertEditableWorkspace(workspace);
  if (sourceEntityId === targetEntityId) {
    throw new Error('ENTITY_MERGE_SELF: Cannot merge an entity into itself.');
  }

  const existingEntities = snapshot.entities ?? [];
  const source = existingEntities.find((e) => e.entity_id === sourceEntityId);
  const target = existingEntities.find((e) => e.entity_id === targetEntityId);
  if (!source) {
    throw new Error(`ENTITY_NOT_FOUND: Source entity "${sourceEntityId}" not found.`);
  }
  if (!target) {
    throw new Error(`ENTITY_NOT_FOUND: Target entity "${targetEntityId}" not found.`);
  }
  if (source.entity_type !== target.entity_type) {
    throw new Error(
      `ENTITY_TYPE_MISMATCH: Cannot merge "${source.entity_type}" into "${target.entity_type}".`,
    );
  }

  const now = nowIso();
  const propagated = propagateCanonicalEntityAcrossSnapshot(
    snapshot,
    source,
    target.entity_id,
    target.name,
    now,
  );

  if (workspace.mode === 'google') {
    if (propagated.cellUpdates.length > 0) {
      await updateCellsByIdRaw(workspace.id, propagated.cellUpdates, { strictColumns: true });
    }
    await deleteRowsById(workspace.id, 'Entities', [source.entity_id]);
  }

  const nextEntities = existingEntities.filter((e) => e.entity_id !== source.entity_id);
  const nextSnapshot: DatabaseSnapshot = {
    ...snapshot,
    orders: propagated.nextOrders,
    shipments: propagated.nextShipments,
    returns: propagated.nextReturns,
    entities: nextEntities,
  };

  if (target.entity_type === 'merchant' && propagated.updatedOrders.length > 0) {
    await syncOrderAttachmentFolderNames(
      workspace,
      snapshot.orders,
      propagated.updatedOrders,
      existingEntities,
      nextEntities,
    );
  }

  return {
    target,
    deletedEntityId: source.entity_id,
    migratedCount: propagated.cellUpdates.length,
    updatedOrders: propagated.updatedOrders,
    updatedShipments: propagated.updatedShipments,
    updatedReturns: propagated.updatedReturns,
    nextSnapshot,
  };
}

export async function persistArchiveEntity(
  workspace: WorkspaceDescriptor,
  snapshot: DatabaseSnapshot,
  entityId: string,
): Promise<{ entity: EntityRecord; nextSnapshot: DatabaseSnapshot }> {
  assertEditableWorkspace(workspace);
  const existingEntities = snapshot.entities ?? [];
  const target = existingEntities.find((e) => e.entity_id === entityId);
  if (!target) {
    throw new Error(`ENTITY_NOT_FOUND: Entity "${entityId}" not found.`);
  }

  const now = nowIso();
  const updated: EntityRecord = {
    ...target,
    status: 'archived',
    updated_at: now,
  };

  if (workspace.mode === 'google') {
    await updateCellsByIdRaw(
      workspace.id,
      [
        {
          tab: 'Entities',
          id: updated.entity_id,
          cells: { status: 'archived', updated_at: now },
        },
      ],
      { strictColumns: true },
    );
  }

  return {
    entity: updated,
    nextSnapshot: {
      ...snapshot,
      entities: existingEntities.map((e) => (e.entity_id === entityId ? updated : e)),
    },
  };
}

export async function persistRestoreEntity(
  workspace: WorkspaceDescriptor,
  snapshot: DatabaseSnapshot,
  entityId: string,
): Promise<{ entity: EntityRecord; nextSnapshot: DatabaseSnapshot }> {
  assertEditableWorkspace(workspace);
  const existingEntities = snapshot.entities ?? [];
  const target = existingEntities.find((e) => e.entity_id === entityId);
  if (!target) {
    throw new Error(`ENTITY_NOT_FOUND: Entity "${entityId}" not found.`);
  }

  const now = nowIso();
  const updated: EntityRecord = {
    ...target,
    status: 'active',
    updated_at: now,
  };

  const ignoreKey = makeIgnoredUnlinkedKey(updated.entity_type, updated.normalized_name);
  const existingIgnored = snapshot.meta.ignored_unlinked ?? [];
  const filteredIgnored = existingIgnored.filter((k) => k !== ignoreKey);
  const ignoredChanged = filteredIgnored.length !== existingIgnored.length;
  const nextMeta = ignoredChanged
    ? { ...snapshot.meta, ignored_unlinked: filteredIgnored, updated_at: now }
    : snapshot.meta;

  if (workspace.mode === 'google') {
    await updateCellsByIdRaw(
      workspace.id,
      [
        {
          tab: 'Entities',
          id: updated.entity_id,
          cells: { status: 'active', updated_at: now },
        },
      ],
      { strictColumns: true },
    );
    if (ignoredChanged) {
      await patchMetaKeysRaw(workspace.id, {
        ignored_unlinked: JSON.stringify(filteredIgnored),
        updated_at: now,
      });
    }
  }

  return {
    entity: updated,
    nextSnapshot: {
      ...snapshot,
      meta: nextMeta,
      entities: existingEntities.map((e) => (e.entity_id === entityId ? updated : e)),
    },
  };
}

/**
 * Unlink & Remove (Constraint 7):
 * 1. Clears `*_id` on referencing rows while strictly PRESERVING each row's historical text snapshot
 *    (falling back to `entity.name` only if the text cell was blank).
 * 2. Physically deletes ALL rows matching `entityId` from `Entities`.
 * 3. Records the unlinked text key(s) in `_Meta.ignored_unlinked` so `NEEDS REVIEW` does not
 *    immediately prompt the user to recreate the entity they intentionally removed.
 */
export async function persistUnlinkAndRemoveEntity(
  workspace: WorkspaceDescriptor,
  snapshot: DatabaseSnapshot,
  entityId: string,
): Promise<{
  deletedEntityId: string;
  unlinkedCount: number;
  updatedOrders: OrderRecord[];
  updatedShipments: ShipmentRecord[];
  updatedReturns: ReturnRecord[];
  nextSnapshot: DatabaseSnapshot;
}> {
  assertEditableWorkspace(workspace);
  const existingEntities = snapshot.entities ?? [];
  const target = existingEntities.find((e) => e.entity_id === entityId);
  if (!target) {
    throw new Error(`ENTITY_NOT_FOUND: Entity "${entityId}" not found.`);
  }

  const now = nowIso();
  const unlinked = unlinkEntityAcrossSnapshot(snapshot, target, now);
  const nextMeta: DatabaseMeta = {
    ...snapshot.meta,
    ignored_unlinked: unlinked.nextIgnored,
    updated_at: now,
  };

  if (workspace.mode === 'google') {
    if (unlinked.cellUpdates.length > 0) {
      await updateCellsByIdRaw(workspace.id, unlinked.cellUpdates, { strictColumns: true });
    }
    await deleteRowsById(workspace.id, 'Entities', [target.entity_id]);
    await patchMetaKeysRaw(workspace.id, {
      ignored_unlinked: JSON.stringify(unlinked.nextIgnored),
      updated_at: now,
    });
  }

  const nextEntities = existingEntities.filter((e) => e.entity_id !== target.entity_id);
  const nextSnapshot: DatabaseSnapshot = {
    ...snapshot,
    meta: nextMeta,
    orders: unlinked.nextOrders,
    shipments: unlinked.nextShipments,
    returns: unlinked.nextReturns,
    entities: nextEntities,
  };

  if (target.entity_type === 'merchant' && unlinked.updatedOrders.length > 0) {
    await syncOrderAttachmentFolderNames(
      workspace,
      snapshot.orders,
      unlinked.updatedOrders,
      existingEntities,
      nextEntities,
    );
  }

  return {
    deletedEntityId: target.entity_id,
    unlinkedCount: unlinked.cellUpdates.length,
    updatedOrders: unlinked.updatedOrders,
    updatedShipments: unlinked.updatedShipments,
    updatedReturns: unlinked.updatedReturns,
    nextSnapshot,
  };
}
