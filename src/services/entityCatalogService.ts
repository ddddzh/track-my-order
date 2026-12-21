import type {
  DatabaseSnapshot,
  EntityRecord,
  EntityStatus,
  EntityType,
  OrderRecord,
  ReturnRecord,
  ReturnWindowAnchor,
  ShipmentRecord,
  WorkspaceDescriptor,
} from '../types/domain';
import { nowIso } from '../lib/id';
import {
  countEntityReferences,
  entityRecordToMap,
  normalizeEntityRecord,
  planEntityRowDeduplication,
} from '../lib/google/schema';
import {
  appendRecordsRaw,
  deleteRowsById,
  deleteVerifiedDuplicateEntityRows,
  fetchFullDatabase,
  updateCellsByIdRaw,
  type CellPatchById,
} from '../lib/google/sheetsClient';
import {
  assertEditableWorkspace,
  syncOrderAttachmentFolderNames,
} from './workspaceCore';
import { propagateCanonicalEntityAcrossSnapshot } from './entityReferenceGraph';
import {
  assertUniqueNormalizedEntityName,
  buildNewEntityFromInput,
  buildUpdatedEntityFromPatch,
  diffEntityCells,
} from './entityValidationHelpers';

export interface CreateEntityInput {
  entity_type: EntityType;
  name?: string;
  notes?: string;
  default_return_window_days?: number | null;
  default_return_window_anchor?: ReturnWindowAnchor | null;
  card_issuer?: string;
  card_product?: string;
  card_last_digits?: string;
  card_holder?: string;
}

export interface UpdateEntityPatch {
  name?: string;
  notes?: string;
  default_return_window_days?: number | null;
  default_return_window_anchor?: ReturnWindowAnchor | null;
  card_issuer?: string;
  card_product?: string;
  card_last_digits?: string;
  card_holder?: string;
}

export async function persistCreateEntity(
  workspace: WorkspaceDescriptor,
  snapshot: DatabaseSnapshot,
  input: CreateEntityInput,
): Promise<{
  entity: EntityRecord;
  nextSnapshot: DatabaseSnapshot;
}> {
  assertEditableWorkspace(workspace);
  const existingEntities = snapshot.entities ?? [];
  const entity = buildNewEntityFromInput(existingEntities, input, nowIso());

  if (workspace.mode === 'google') {
    await appendRecordsRaw(workspace.id, 'Entities', [entityRecordToMap(entity)]);
  }

  return {
    entity,
    nextSnapshot: {
      ...snapshot,
      entities: [...existingEntities, entity],
    },
  };
}

/**
 * Updates an entity's structured configuration (name, merchant default return policy,
 * payment card fields, or notes) and propagates any canonical display-name change across
 * ID-linked rows without modifying existing orders' saved return policies.
 */
export async function persistUpdateEntity(
  workspace: WorkspaceDescriptor,
  snapshot: DatabaseSnapshot,
  entityId: string,
  patch: UpdateEntityPatch,
): Promise<{
  entity: EntityRecord;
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
  const updatedEntity = buildUpdatedEntityFromPatch(target, patch, now);
  assertUniqueNormalizedEntityName(
    existingEntities,
    updatedEntity.entity_type,
    updatedEntity.normalized_name,
    entityId,
    true,
  );

  const entityCells = diffEntityCells(target, updatedEntity, now);
  const nameChanged = updatedEntity.name !== target.name;
  const propagated = nameChanged
    ? propagateCanonicalEntityAcrossSnapshot(
        snapshot,
        target,
        updatedEntity.entity_id,
        updatedEntity.name,
        now,
      )
    : {
        cellUpdates: [],
        updatedOrders: [],
        updatedShipments: [],
        updatedReturns: [],
        nextOrders: snapshot.orders,
        nextShipments: snapshot.shipments,
        nextReturns: snapshot.returns,
      };

  const cellUpdates: CellPatchById[] = [
    ...(Object.keys(entityCells).length > 0
      ? [{ tab: 'Entities' as const, id: updatedEntity.entity_id, cells: entityCells }]
      : []),
    ...propagated.cellUpdates,
  ];

  if (workspace.mode === 'google' && cellUpdates.length > 0) {
    await updateCellsByIdRaw(workspace.id, cellUpdates, { strictColumns: true });
  }

  const effectiveUpdated =
    Object.keys(entityCells).length > 0
      ? updatedEntity
      : { ...updatedEntity, updated_at: target.updated_at };
  const nextEntities = existingEntities.map((e) =>
    e.entity_id === entityId ? effectiveUpdated : e,
  );
  const nextSnapshot: DatabaseSnapshot = {
    ...snapshot,
    orders: propagated.nextOrders,
    shipments: propagated.nextShipments,
    returns: propagated.nextReturns,
    entities: nextEntities,
  };

  if (
    nameChanged &&
    updatedEntity.entity_type === 'merchant' &&
    propagated.updatedOrders.length > 0
  ) {
    await syncOrderAttachmentFolderNames(
      workspace,
      snapshot.orders,
      propagated.updatedOrders,
      existingEntities,
      nextEntities,
    );
  }

  return {
    entity: effectiveUpdated,
    updatedOrders: propagated.updatedOrders,
    updatedShipments: propagated.updatedShipments,
    updatedReturns: propagated.updatedReturns,
    nextSnapshot,
  };
}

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

async function persistSetEntityStatus(
  workspace: WorkspaceDescriptor,
  snapshot: DatabaseSnapshot,
  entityId: string,
  nextStatus: EntityStatus,
): Promise<{ entity: EntityRecord; nextSnapshot: DatabaseSnapshot }> {
  assertEditableWorkspace(workspace);
  const existingEntities = snapshot.entities ?? [];
  const target = existingEntities.find((e) => e.entity_id === entityId);
  if (!target) {
    throw new Error(`ENTITY_NOT_FOUND: Entity "${entityId}" not found.`);
  }

  const now = nowIso();
  const updated = normalizeEntityRecord({
    ...target,
    status: nextStatus,
    updated_at: now,
  });

  if (workspace.mode === 'google') {
    await updateCellsByIdRaw(
      workspace.id,
      [
        {
          tab: 'Entities',
          id: updated.entity_id,
          cells: { status: nextStatus, updated_at: now },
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

export async function persistArchiveEntity(
  workspace: WorkspaceDescriptor,
  snapshot: DatabaseSnapshot,
  entityId: string,
): Promise<{ entity: EntityRecord; nextSnapshot: DatabaseSnapshot }> {
  return persistSetEntityStatus(workspace, snapshot, entityId, 'archived');
}

export async function persistRestoreEntity(
  workspace: WorkspaceDescriptor,
  snapshot: DatabaseSnapshot,
  entityId: string,
): Promise<{ entity: EntityRecord; nextSnapshot: DatabaseSnapshot }> {
  return persistSetEntityStatus(workspace, snapshot, entityId, 'active');
}

/**
 * Deletes an entity ONLY when zero orders, shipments, or returns reference its `entity_id`
 * locally and (for Google Sheets workspaces) on the live remote spreadsheet.
 */
export async function persistDeleteEntity(
  workspace: WorkspaceDescriptor,
  snapshot: DatabaseSnapshot,
  entityId: string,
): Promise<{
  deletedEntityId: string;
  nextSnapshot: DatabaseSnapshot;
}> {
  assertEditableWorkspace(workspace);
  const existingEntities = snapshot.entities ?? [];
  const target = existingEntities.find((e) => e.entity_id === entityId);
  if (!target) {
    throw new Error(`ENTITY_NOT_FOUND: Entity "${entityId}" not found.`);
  }

  const localUsage = countEntityReferences(snapshot, target);
  if (localUsage.total > 0) {
    throw new Error(
      `ENTITY_IN_USE: Cannot delete "${target.name}" while referenced by ${localUsage.total} record(s).`,
    );
  }

  if (workspace.mode === 'google') {
    const remoteDb = await fetchFullDatabase(workspace.id);
    const remoteUsage = countEntityReferences(remoteDb.snapshot, target);
    if (remoteUsage.total > 0) {
      throw new Error(
        `ENTITY_IN_USE: Cannot delete "${target.name}" while referenced by ${remoteUsage.total} remote record(s).`,
      );
    }
    await deleteRowsById(workspace.id, 'Entities', [target.entity_id]);
  }

  return {
    deletedEntityId: target.entity_id,
    nextSnapshot: {
      ...snapshot,
      entities: existingEntities.filter((e) => e.entity_id !== target.entity_id),
    },
  };
}

/**
 * Pass-1-only physical duplicate `entity_id` row cleanup on the `Entities` tab.
 * Never merges distinct `entity_id` rows that happen to share a `normalized_name`.
 */
export async function deduplicatePhysicalEntityIdRowsInSheet(
  spreadsheetId: string,
  rawEntitiesRows: unknown[][] | undefined,
  currentSnapshot: DatabaseSnapshot,
  precomputedPlan?: ReturnType<typeof planEntityRowDeduplication>,
): Promise<DatabaseSnapshot> {
  const plan = precomputedPlan ?? planEntityRowDeduplication(rawEntitiesRows);
  if (plan.plannedDeletes.length === 0) {
    return {
      ...currentSnapshot,
      entities: plan.keepEntities.length > 0 ? plan.keepEntities : currentSnapshot.entities,
    };
  }

  await deleteVerifiedDuplicateEntityRows(spreadsheetId, plan.plannedDeletes);
  return {
    ...currentSnapshot,
    entities: plan.keepEntities,
  };
}
