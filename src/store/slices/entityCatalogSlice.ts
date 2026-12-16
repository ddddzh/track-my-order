import type { EntityRecord } from '../../types/domain';
import {
  persistArchiveEntity,
  persistCreateEntity,
  persistDismissUnlinkedIssue,
  persistMergeEntities,
  persistRenameEntity,
  persistResolveMismatchAdopt,
  persistResolveMismatchRevert,
  persistResolveUnlinkedCreate,
  persistResolveUnlinkedMerge,
  persistRestoreEntity,
  persistUnlinkAndRemoveEntity,
} from '../../services/workspaceService';
import { fmt, getDict } from '../../i18n';
import type { AppState, ExecuteLockedCatalogMutationFn, StoreGet } from '../storeTypes';

export function createEntityCatalogSlice(
  get: StoreGet,
  executeLockedCatalogMutation: ExecuteLockedCatalogMutationFn,
): Pick<
  AppState,
  | 'createEntity'
  | 'renameEntity'
  | 'mergeEntities'
  | 'archiveEntity'
  | 'restoreEntity'
  | 'unlinkAndRemoveEntity'
  | 'resolveUnlinkedMerge'
  | 'resolveUnlinkedCreate'
  | 'resolveMismatchAdopt'
  | 'resolveMismatchRevert'
  | 'dismissUnlinkedIssue'
> {
  const findEntityDisplayName = (entityId: string): string =>
    (get().snapshot?.entities ?? []).find((e) => e.entity_id === entityId)?.name ?? entityId;

  return {
    createEntity: async (input) =>
      executeLockedCatalogMutation<EntityRecord | null>({
        busyMessage: fmt(getDict().messages.creatingEntity, { name: input.name.trim() }),
        fallbackResult: null,
        runPersist: async (liveWs, liveSnap) => {
          const { entity, nextSnapshot } = await persistCreateEntity(liveWs, liveSnap, input);
          return {
            nextSnapshot,
            toastMessage: fmt(getDict().messages.createdEntity, { name: entity.name }),
            result: entity,
          };
        },
      }),

    renameEntity: async (entityId, newName) =>
      executeLockedCatalogMutation<EntityRecord | null>({
        busyMessage: fmt(getDict().messages.renamingEntity, { name: newName.trim() }),
        fallbackResult: null,
        runPersist: async (liveWs, liveSnap) => {
          const { entity, nextSnapshot } = await persistRenameEntity(
            liveWs,
            liveSnap,
            entityId,
            newName,
          );
          return {
            nextSnapshot,
            toastMessage: fmt(getDict().messages.renamedEntity, { name: entity.name }),
            result: entity,
          };
        },
      }),

    mergeEntities: async (sourceEntityId, targetEntityId) =>
      executeLockedCatalogMutation<boolean>({
        busyMessage: getDict().messages.mergingEntity,
        fallbackResult: false,
        runPersist: async (liveWs, liveSnap) => {
          const { target, migratedCount, nextSnapshot } = await persistMergeEntities(
            liveWs,
            liveSnap,
            sourceEntityId,
            targetEntityId,
          );
          return {
            nextSnapshot,
            toastMessage: fmt(getDict().messages.mergedEntity, {
              name: target.name,
              count: migratedCount,
            }),
            result: true,
          };
        },
      }),

    archiveEntity: async (entityId) => {
      const targetName = findEntityDisplayName(entityId);
      return executeLockedCatalogMutation<EntityRecord | null>({
        busyMessage: fmt(getDict().messages.archivingEntity, { name: targetName }),
        fallbackResult: null,
        runPersist: async (liveWs, liveSnap) => {
          const { entity, nextSnapshot } = await persistArchiveEntity(liveWs, liveSnap, entityId);
          return {
            nextSnapshot,
            toastMessage: fmt(getDict().messages.archivedEntity, { name: entity.name }),
            result: entity,
          };
        },
      });
    },

    restoreEntity: async (entityId) => {
      const targetName = findEntityDisplayName(entityId);
      return executeLockedCatalogMutation<EntityRecord | null>({
        busyMessage: fmt(getDict().messages.restoringEntity, { name: targetName }),
        fallbackResult: null,
        runPersist: async (liveWs, liveSnap) => {
          const { entity, nextSnapshot } = await persistRestoreEntity(liveWs, liveSnap, entityId);
          return {
            nextSnapshot,
            toastMessage: fmt(getDict().messages.restoredEntity, { name: entity.name }),
            result: entity,
          };
        },
      });
    },

    unlinkAndRemoveEntity: async (entityId) => {
      const targetName = findEntityDisplayName(entityId);
      return executeLockedCatalogMutation<boolean>({
        busyMessage: fmt(getDict().messages.unlinkingEntity, { name: targetName }),
        fallbackResult: false,
        runPersist: async (liveWs, liveSnap) => {
          const { unlinkedCount, nextSnapshot } = await persistUnlinkAndRemoveEntity(
            liveWs,
            liveSnap,
            entityId,
          );
          return {
            nextSnapshot,
            toastMessage: fmt(getDict().messages.unlinkedRemovedEntity, {
              name: targetName,
              count: unlinkedCount,
            }),
            result: true,
          };
        },
      });
    },

    resolveUnlinkedMerge: async (issue, targetEntityId) =>
      executeLockedCatalogMutation<boolean>({
        busyMessage: getDict().messages.reconciling,
        fallbackResult: false,
        runPersist: async (liveWs, liveSnap) => {
          const { target, nextSnapshot } = await persistResolveUnlinkedMerge(
            liveWs,
            liveSnap,
            issue,
            targetEntityId,
          );
          return {
            nextSnapshot,
            toastMessage: fmt(getDict().messages.reconcileMerged, {
              count: issue.count,
              name: target.name,
            }),
            result: true,
          };
        },
      }),

    resolveUnlinkedCreate: async (issue, customName) =>
      executeLockedCatalogMutation<EntityRecord | null>({
        busyMessage: getDict().messages.reconciling,
        fallbackResult: null,
        runPersist: async (liveWs, liveSnap) => {
          const { entity, created, nextSnapshot } = await persistResolveUnlinkedCreate(
            liveWs,
            liveSnap,
            issue,
            customName,
          );
          return {
            nextSnapshot,
            toastMessage: fmt(
              created ? getDict().messages.reconcileCreated : getDict().messages.reconcileMerged,
              { name: entity.name, count: issue.count },
            ),
            result: entity,
          };
        },
      }),

    resolveMismatchAdopt: async (issue) =>
      executeLockedCatalogMutation<EntityRecord | null>({
        busyMessage: getDict().messages.reconciling,
        fallbackResult: null,
        runPersist: async (liveWs, liveSnap) => {
          const { entity, nextSnapshot } = await persistResolveMismatchAdopt(
            liveWs,
            liveSnap,
            issue,
          );
          return {
            nextSnapshot,
            toastMessage: fmt(getDict().messages.reconcileAdopted, { name: entity.name }),
            result: entity,
          };
        },
      }),

    resolveMismatchRevert: async (issue) =>
      executeLockedCatalogMutation<boolean>({
        busyMessage: getDict().messages.reconciling,
        fallbackResult: false,
        runPersist: async (liveWs, liveSnap) => {
          const { entity, nextSnapshot } = await persistResolveMismatchRevert(
            liveWs,
            liveSnap,
            issue,
          );
          return {
            nextSnapshot,
            toastMessage: fmt(getDict().messages.reconcileReverted, {
              count: issue.count,
              name: entity.name,
            }),
            result: true,
          };
        },
      }),

    dismissUnlinkedIssue: async (issue) =>
      executeLockedCatalogMutation<boolean>({
        busyMessage: getDict().messages.reconciling,
        fallbackResult: false,
        runPersist: async (liveWs, liveSnap) => {
          const { nextSnapshot } = await persistDismissUnlinkedIssue(liveWs, liveSnap, issue);
          return {
            nextSnapshot,
            toastMessage: fmt(getDict().messages.reconcileDismissed, { text: issue.rawText }),
            result: true,
          };
        },
      }),
  };
}
