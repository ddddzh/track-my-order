import type { EntityRecord } from '../../types/domain';
import { formatPaymentCardDisplayName } from '../../lib/google/schema';
import {
  persistArchiveEntity,
  persistCreateEntity,
  persistDeleteEntity,
  persistMergeEntities,
  persistRestoreEntity,
  persistUpdateEntity,
} from '../../services/workspaceService';
import { fmt, getDict } from '../../i18n';
import type { AppState, ExecuteLockedCatalogMutationFn, StoreGet } from '../storeTypes';

export function createEntityCatalogSlice(
  get: StoreGet,
  executeLockedCatalogMutation: ExecuteLockedCatalogMutationFn,
): Pick<
  AppState,
  | 'createEntity'
  | 'updateEntity'
  | 'mergeEntities'
  | 'archiveEntity'
  | 'restoreEntity'
  | 'deleteEntity'
> {
  const findEntityDisplayName = (entityId: string): string =>
    (get().snapshot?.entities ?? []).find((e) => e.entity_id === entityId)?.name ?? entityId;

  return {
    createEntity: async (input) => {
      const previewName =
        input.entity_type === 'payment_card'
          ? formatPaymentCardDisplayName(input, input.name)
          : (input.name ?? '').trim();
      return executeLockedCatalogMutation<EntityRecord | null>({
        busyMessage: fmt(getDict().messages.creatingEntity, { name: previewName }),
        fallbackResult: null,
        runPersist: async (liveWs, liveSnap) => {
          const { entity, nextSnapshot } = await persistCreateEntity(liveWs, liveSnap, input);
          return {
            nextSnapshot,
            toastMessage: fmt(getDict().messages.createdEntity, { name: entity.name }),
            result: entity,
          };
        },
      });
    },

    updateEntity: async (entityId, patch) => {
      const targetName = findEntityDisplayName(entityId);
      return executeLockedCatalogMutation<EntityRecord | null>({
        busyMessage: fmt(getDict().messages.updatingEntity, {
          name: (patch.name ?? '').trim() || targetName,
        }),
        fallbackResult: null,
        runPersist: async (liveWs, liveSnap) => {
          const { entity, nextSnapshot } = await persistUpdateEntity(
            liveWs,
            liveSnap,
            entityId,
            patch,
          );
          return {
            nextSnapshot,
            toastMessage: fmt(getDict().messages.updatedEntity, { name: entity.name }),
            result: entity,
          };
        },
      });
    },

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

    deleteEntity: async (entityId) => {
      const targetName = findEntityDisplayName(entityId);
      return executeLockedCatalogMutation<boolean>({
        busyMessage: fmt(getDict().messages.deletingEntity, { name: targetName }),
        fallbackResult: false,
        runPersist: async (liveWs, liveSnap) => {
          const { nextSnapshot } = await persistDeleteEntity(liveWs, liveSnap, entityId);
          return {
            nextSnapshot,
            toastMessage: fmt(getDict().messages.deletedEntity, { name: targetName }),
            result: true,
          };
        },
      });
    },
  };
}
