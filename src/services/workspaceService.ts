/**
 * Thin public facade for workspace lifecycle, persistence, migration, and entity catalog operations.
 * Domain sub-modules depend strictly downward on `workspaceCore` / `src/lib/` and never import this facade.
 */

export {
  clearWorkspaceFolderCaches,
  WorkspaceAccessError,
} from './workspaceCore';

export {
  createGoogleWorkspace,
  createMemoryWorkspaceDescriptor,
  listGoogleAppWorkspaces,
  loadRecentWorkspaces,
  moveGoogleWorkspace,
  rememberWorkspace,
  removeRecentWorkspace,
  renameGoogleWorkspace,
  trashGoogleWorkspace,
} from './workspaceLifecycleService';

export { openGoogleWorkspace } from './workspaceOpenService';

export { deduplicateEntitiesInSheet } from './entityMigrationService';

export {
  persistDeleteOrderCascade,
  persistNewOrder,
  persistUpdateOrder,
  type NewOrderInput,
} from './orderItemPersistenceService';

export {
  persistAddItemsToOrder,
  persistDeleteItems,
  persistItemDecisions,
  persistUpdateItem,
  persistUploadItemImage,
  type NewItemInput,
} from './itemPersistenceService';

export {
  persistCreateShipmentWithBinding,
  persistDeleteShipment,
  persistShipmentStatusChangeWithEntities,
  persistUpdateShipment,
  type ShipmentStatusTransitionOptions,
} from './shipmentPersistenceService';

export {
  persistCreateReturnWithBinding,
  persistDeleteReturn,
  persistReturnStatusChangeWithEntities,
  persistUpdateReturn,
  persistUpdateReturnWithEntities,
  type ReturnStatusTransitionOptions,
  type ReturnUpdatePatch,
} from './returnPersistenceService';

export {
  persistDeleteAttachment,
  persistReparentAttachmentsToOrder,
  persistUpdateAttachment,
  persistUploadOrderAttachments,
  type AttachmentUpdatePatch,
  type UploadAttachmentItemInput,
} from './attachmentPersistenceService';

export {
  persistArchiveEntity,
  persistCreateEntity,
  persistMergeEntities,
  persistRenameEntity,
  persistRestoreEntity,
  persistUnlinkAndRemoveEntity,
} from './entityCatalogService';

export {
  persistDismissUnlinkedIssue,
  persistResolveMismatchAdopt,
  persistResolveMismatchRevert,
  persistResolveUnlinkedCreate,
  persistResolveUnlinkedMerge,
} from './entityReconciliationService';
