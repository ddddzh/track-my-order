/**
 * Thin public facade for Google Drive API v3 folder discovery, file uploads/media streaming, and ACL management.
 * Sub-modules under `./drive/` never import upward from this facade.
 */

export {
  DriveApiError,
  type DriveFileMeta,
  type DrivePermission,
} from './drive/driveTransport';

export {
  createSpreadsheetInFolder,
  createSubfolder,
  discoverAppDatabases,
  ensureApplicationsFolder,
  findApplicationsFolder,
  findOrderAttachmentsSubfolder,
  findSubfolderByRole,
  getDriveFileMetadata,
  tagApplicationsFolder,
  tryGetDriveFileMetadata,
  untagApplicationsFolder,
} from './drive/driveFoldersAndDiscovery';

export {
  createDrivePermission,
  createTextFileInFolder,
  deleteDrivePermission,
  fetchDriveThumbnailBytesPassively,
  getDrivePreviewUrl,
  listDrivePermissions,
  moveDriveFile,
  renameDriveFile,
  trashDriveFile,
  updateDrivePermissionRole,
  uploadFileToFolder,
} from './drive/driveFilesAndPermissions';

export { getDriveFolderUrl, getSpreadsheetEditUrl } from '../workspaceUrl';
