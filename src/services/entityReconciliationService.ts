import type {
  DatabaseMeta,
  DatabaseSnapshot,
  EntityRecord,
  MismatchReconciliationIssue,
  OrderRecord,
  ReturnRecord,
  ShipmentRecord,
  UnlinkedReconciliationIssue,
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
  patchMetaKeysRaw,
  updateCellsByIdRaw,
  type CellPatchById,
} from '../lib/google/sheetsClient';
import {
  assertEditableWorkspace,
  syncOrderAttachmentFolderNames,
} from './workspaceCore';
import {
  applyEntityLinkToRefs,
  applyMismatchAdoptEntityRename,
} from './entityReferenceGraph';

/**
 * Dismisses an unlinked RC2 reconciliation group without creating or merging an entity
 * by recording `${entityType}:${normalizedText}` in `_Meta.ignored_unlinked`.
 */
export async function persistDismissUnlinkedIssue(
  workspace: WorkspaceDescriptor,
  snapshot: DatabaseSnapshot,
  issue: UnlinkedReconciliationIssue,
): Promise<{
  nextMeta: DatabaseMeta;
  nextSnapshot: DatabaseSnapshot;
}> {
  assertEditableWorkspace(workspace);
  const now = nowIso();
  const ignoredSet = new Set<string>(snapshot.meta.ignored_unlinked ?? []);
  ignoredSet.add(makeIgnoredUnlinkedKey(issue.entityType, issue.normalizedText));
  const nextIgnored = Array.from(ignoredSet);

  const nextMeta: DatabaseMeta = {
    ...snapshot.meta,
    ignored_unlinked: nextIgnored,
    updated_at: now,
  };

  if (workspace.mode === 'google') {
    await patchMetaKeysRaw(workspace.id, {
      ignored_unlinked: JSON.stringify(nextIgnored),
      updated_at: now,
    });
  }

  return {
    nextMeta,
    nextSnapshot: {
      ...snapshot,
      meta: nextMeta,
    },
  };
}

/**
 * `RC2` Resolution — Unlinked -> `Merge into <Match>`:
 * Links all rows in the unlinked reconciliation group to an existing target entity and syncs canonical text.
 */
export async function persistResolveUnlinkedMerge(
  workspace: WorkspaceDescriptor,
  snapshot: DatabaseSnapshot,
  issue: UnlinkedReconciliationIssue,
  targetEntityId: string,
): Promise<{
  target: EntityRecord;
  updatedOrders: OrderRecord[];
  updatedShipments: ShipmentRecord[];
  updatedReturns: ReturnRecord[];
  nextSnapshot: DatabaseSnapshot;
}> {
  assertEditableWorkspace(workspace);
  const target = (snapshot.entities ?? []).find((e) => e.entity_id === targetEntityId);
  if (!target) {
    throw new Error(`ENTITY_NOT_FOUND: Target entity "${targetEntityId}" not found.`);
  }
  if (target.entity_type !== issue.entityType) {
    throw new Error(
      `ENTITY_TYPE_MISMATCH: Cannot link "${issue.entityType}" issue to "${target.entity_type}".`,
    );
  }

  const now = nowIso();
  const applied = applyEntityLinkToRefs(snapshot, issue.refs, target, now);

  if (workspace.mode === 'google' && applied.cellUpdates.length > 0) {
    await updateCellsByIdRaw(workspace.id, applied.cellUpdates, { strictColumns: true });
  }

  if (target.entity_type === 'merchant' && applied.updatedOrders.length > 0) {
    await syncOrderAttachmentFolderNames(
      workspace,
      snapshot.orders,
      applied.updatedOrders,
      snapshot.entities,
      snapshot.entities,
    );
  }

  return {
    target,
    updatedOrders: applied.updatedOrders,
    updatedShipments: applied.updatedShipments,
    updatedReturns: applied.updatedReturns,
    nextSnapshot: {
      ...snapshot,
      orders: applied.nextOrders,
      shipments: applied.nextShipments,
      returns: applied.nextReturns,
    },
  };
}

/**
 * `RC2` Resolution — Unlinked -> `Create New`:
 * Creates (or restores if archived exact match) an entity for the unlinked text and links all rows in the group.
 */
export async function persistResolveUnlinkedCreate(
  workspace: WorkspaceDescriptor,
  snapshot: DatabaseSnapshot,
  issue: UnlinkedReconciliationIssue,
  customName?: string,
): Promise<{
  entity: EntityRecord;
  created: boolean;
  updatedOrders: OrderRecord[];
  updatedShipments: ShipmentRecord[];
  updatedReturns: ReturnRecord[];
  nextSnapshot: DatabaseSnapshot;
}> {
  assertEditableWorkspace(workspace);
  const cleanName = (customName ?? issue.rawText).trim();
  if (!cleanName) {
    throw new Error('ENTITY_NAME_EMPTY: Entity name cannot be empty.');
  }

  const now = nowIso();
  const norm = normalizeEntityName(cleanName);
  const existingEntities = snapshot.entities ?? [];
  const exactExisting = existingEntities.find(
    (e) =>
      e.entity_type === issue.entityType &&
      normalizeEntityName(e.normalized_name || e.name) === norm,
  );

  let entity: EntityRecord;
  let created = false;
  let nextEntities = existingEntities;
  const extraCellUpdates: CellPatchById[] = [];

  if (exactExisting) {
    if (exactExisting.status === 'archived') {
      entity = { ...exactExisting, status: 'active', updated_at: now };
      nextEntities = existingEntities.map((e) => (e.entity_id === entity.entity_id ? entity : e));
      extraCellUpdates.push({
        tab: 'Entities',
        id: entity.entity_id,
        cells: { status: 'active', updated_at: now },
      });
    } else {
      entity = exactExisting;
    }
  } else {
    entity = {
      entity_id: allocateDeterministicEntityId(issue.entityType, norm, existingEntities),
      entity_type: issue.entityType,
      name: cleanName,
      normalized_name: norm,
      status: 'active',
      notes: '',
      created_at: now,
      updated_at: now,
    };
    created = true;
    nextEntities = [...existingEntities, entity];
    if (workspace.mode === 'google') {
      await appendRecordsRaw(workspace.id, 'Entities', [entityRecordToMap(entity)]);
    }
  }

  const ignoreKey = makeIgnoredUnlinkedKey(entity.entity_type, entity.normalized_name);
  const issueIgnoreKey = makeIgnoredUnlinkedKey(issue.entityType, issue.normalizedText);
  const existingIgnored = snapshot.meta.ignored_unlinked ?? [];
  const filteredIgnored = existingIgnored.filter((k) => k !== ignoreKey && k !== issueIgnoreKey);
  const ignoredChanged = filteredIgnored.length !== existingIgnored.length;
  const nextMeta = ignoredChanged
    ? { ...snapshot.meta, ignored_unlinked: filteredIgnored, updated_at: now }
    : snapshot.meta;

  const applied = applyEntityLinkToRefs(snapshot, issue.refs, entity, now);
  const allUpdates = [...extraCellUpdates, ...applied.cellUpdates];
  if (workspace.mode === 'google') {
    if (allUpdates.length > 0) {
      await updateCellsByIdRaw(workspace.id, allUpdates, { strictColumns: true });
    }
    if (ignoredChanged) {
      await patchMetaKeysRaw(workspace.id, {
        ignored_unlinked: JSON.stringify(filteredIgnored),
        updated_at: now,
      });
    }
  }

  if (entity.entity_type === 'merchant' && applied.updatedOrders.length > 0) {
    await syncOrderAttachmentFolderNames(
      workspace,
      snapshot.orders,
      applied.updatedOrders,
      existingEntities,
      nextEntities,
    );
  }

  return {
    entity,
    created,
    updatedOrders: applied.updatedOrders,
    updatedShipments: applied.updatedShipments,
    updatedReturns: applied.updatedReturns,
    nextSnapshot: {
      ...snapshot,
      meta: nextMeta,
      orders: applied.nextOrders,
      shipments: applied.nextShipments,
      returns: applied.nextReturns,
      entities: nextEntities,
      hasEntitiesTab: true,
    },
  };
}

/**
 * `RC2` Resolution — Mismatch -> `Adopt New Text`:
 * - If another existing entity already matches the new text, re-links ONLY the mismatched rows to that entity.
 * - Otherwise renames the canonical entity to `issue.rawText` and syncs rows that belonged to this mismatch
 *   group, rows still holding the old canonical name, and empty-ID text matches — while preserving any OTHER
 *   unresolved mismatch groups on the same entity untouched for explicit user review (F6).
 */
export async function persistResolveMismatchAdopt(
  workspace: WorkspaceDescriptor,
  snapshot: DatabaseSnapshot,
  issue: MismatchReconciliationIssue,
): Promise<{
  mode: 'renamed_entity' | 'relinked_existing';
  entity: EntityRecord;
  updatedOrders: OrderRecord[];
  updatedShipments: ShipmentRecord[];
  updatedReturns: ReturnRecord[];
  nextSnapshot: DatabaseSnapshot;
}> {
  assertEditableWorkspace(workspace);
  const cleanText = issue.rawText.trim();
  if (!cleanText) {
    throw new Error('ENTITY_NAME_EMPTY: Cannot adopt empty text.');
  }

  const existingEntities = snapshot.entities ?? [];
  const currentEntity = existingEntities.find(
    (e) => e.entity_id === issue.entityId && e.entity_type === issue.entityType,
  );
  if (!currentEntity) {
    throw new Error(`ENTITY_NOT_FOUND: Entity "${issue.entityId}" not found.`);
  }

  const now = nowIso();
  const normText = normalizeEntityName(cleanText);
  const existingOther = existingEntities.find(
    (e) =>
      e.entity_id !== currentEntity.entity_id &&
      e.entity_type === issue.entityType &&
      normalizeEntityName(e.normalized_name || e.name) === normText,
  );

  if (existingOther) {
    const applied = applyEntityLinkToRefs(snapshot, issue.refs, existingOther, now);
    if (workspace.mode === 'google' && applied.cellUpdates.length > 0) {
      await updateCellsByIdRaw(workspace.id, applied.cellUpdates, { strictColumns: true });
    }
    if (existingOther.entity_type === 'merchant' && applied.updatedOrders.length > 0) {
      await syncOrderAttachmentFolderNames(
        workspace,
        snapshot.orders,
        applied.updatedOrders,
        existingEntities,
        existingEntities,
      );
    }
    return {
      mode: 'relinked_existing',
      entity: existingOther,
      updatedOrders: applied.updatedOrders,
      updatedShipments: applied.updatedShipments,
      updatedReturns: applied.updatedReturns,
      nextSnapshot: {
        ...snapshot,
        orders: applied.nextOrders,
        shipments: applied.nextShipments,
        returns: applied.nextReturns,
      },
    };
  }

  const updatedEntity: EntityRecord = {
    ...currentEntity,
    name: cleanText,
    normalized_name: normText,
    updated_at: now,
  };
  const renamed = applyMismatchAdoptEntityRename(
    snapshot,
    currentEntity,
    updatedEntity,
    issue.refs,
    cleanText,
    now,
  );

  if (workspace.mode === 'google') {
    await updateCellsByIdRaw(workspace.id, renamed.cellUpdates, { strictColumns: true });
  }

  const nextEntities = existingEntities.map((e) =>
    e.entity_id === updatedEntity.entity_id ? updatedEntity : e,
  );
  const folderSyncTargets = [...renamed.updatedOrders, ...renamed.canonicalFolderSyncOrders];
  if (updatedEntity.entity_type === 'merchant' && folderSyncTargets.length > 0) {
    await syncOrderAttachmentFolderNames(
      workspace,
      snapshot.orders,
      folderSyncTargets,
      existingEntities,
      nextEntities,
    );
  }

  return {
    mode: 'renamed_entity',
    entity: updatedEntity,
    updatedOrders: renamed.updatedOrders,
    updatedShipments: renamed.updatedShipments,
    updatedReturns: renamed.updatedReturns,
    nextSnapshot: {
      ...snapshot,
      orders: renamed.nextOrders,
      shipments: renamed.nextShipments,
      returns: renamed.nextReturns,
      entities: nextEntities,
    },
  };
}

/**
 * `RC2` Resolution — Mismatch -> `Revert to <EntityName>`:
 * Restores the sheet text cells of the mismatched rows back to the canonical `Entities[id].name`.
 */
export async function persistResolveMismatchRevert(
  workspace: WorkspaceDescriptor,
  snapshot: DatabaseSnapshot,
  issue: MismatchReconciliationIssue,
): Promise<{
  entity: EntityRecord;
  updatedOrders: OrderRecord[];
  updatedShipments: ShipmentRecord[];
  updatedReturns: ReturnRecord[];
  nextSnapshot: DatabaseSnapshot;
}> {
  assertEditableWorkspace(workspace);
  const target = (snapshot.entities ?? []).find(
    (e) => e.entity_id === issue.entityId && e.entity_type === issue.entityType,
  );
  if (!target) {
    throw new Error(`ENTITY_NOT_FOUND: Entity "${issue.entityId}" not found.`);
  }

  const now = nowIso();
  const applied = applyEntityLinkToRefs(snapshot, issue.refs, target, now);

  if (workspace.mode === 'google' && applied.cellUpdates.length > 0) {
    await updateCellsByIdRaw(workspace.id, applied.cellUpdates, { strictColumns: true });
  }

  if (target.entity_type === 'merchant' && applied.updatedOrders.length > 0) {
    await syncOrderAttachmentFolderNames(
      workspace,
      snapshot.orders,
      applied.updatedOrders,
      snapshot.entities,
      snapshot.entities,
    );
  }

  return {
    entity: target,
    updatedOrders: applied.updatedOrders,
    updatedShipments: applied.updatedShipments,
    updatedReturns: applied.updatedReturns,
    nextSnapshot: {
      ...snapshot,
      orders: applied.nextOrders,
      shipments: applied.nextShipments,
      returns: applied.nextReturns,
    },
  };
}
