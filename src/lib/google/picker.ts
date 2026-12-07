import { getLocale } from '../../i18n';
import { getValidAccessToken } from './auth';
import { extractGoogleAppId, getGoogleCredentials } from './config';

const FOLDER_MIME_TYPE = 'application/vnd.google-apps.folder';
const SPREADSHEET_MIME_TYPE = 'application/vnd.google-apps.spreadsheet';

function withLabel(view: any, label: string): any {
  if (typeof view?.setLabel === 'function') {
    view.setLabel(label);
  }
  return view;
}

function getPickerLabels() {
  const isZh = getLocale() === 'zh-CN';
  return {
    locale: isZh ? 'zh-CN' : 'en',
    myDrive: isZh ? '我的云端硬盘' : 'My Drive',
    sharedWithMe: isZh ? '与我共享' : 'Shared with me',
    starred: isZh ? '已加星标' : 'Starred',
    sharedDrives: isZh ? '共享云端硬盘' : 'Shared drives',
    allFolders: isZh ? '所有文件夹' : 'All Folders',
    spreadsheets: isZh ? '电子表格' : 'Spreadsheets',
    recent: isZh ? '最近使用' : 'Recent',
    defaultFolderTitle: isZh
      ? '选择 Google Drive 文件夹作为数据库目录'
      : 'Select a Google Drive folder for your OrderVault database',
    defaultSheetTitle: isZh
      ? '选择已有或共享的 OrderVault Google Sheet'
      : 'Select an existing or shared OrderVault Google Sheet',
    defaultAttachmentTitle: isZh
      ? '从 Google Drive 选择附件文件'
      : 'Pick a Google Drive file to link as an attachment',
  };
}

export interface PickedDriveItem {
  id: string;
  name: string;
  mimeType: string;
  url: string;
}

let gapiPickerPromise: Promise<void> | null = null;

function loadGooglePickerApi(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Google Picker requires a browser environment.'));
  }
  if (window.google?.picker) {
    return Promise.resolve();
  }
  if (gapiPickerPromise) return gapiPickerPromise;

  gapiPickerPromise = new Promise<void>((resolve, reject) => {
    const loadPickerModule = () => {
      if (!window.gapi?.load) {
        gapiPickerPromise = null;
        reject(new Error('Google API loader failed to initialize.'));
        return;
      }
      window.gapi.load('picker', {
        callback: () => resolve(),
        onerror: () => {
          gapiPickerPromise = null;
          reject(new Error('Failed to load Google Picker module.'));
        },
      });
    };

    if (window.gapi?.load) {
      loadPickerModule();
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://apis.google.com/js/api.js';
    script.async = true;
    script.defer = true;
    script.onload = loadPickerModule;
    script.onerror = () => {
      gapiPickerPromise = null;
      reject(new Error('Failed to load Google Picker script. Check your network connection.'));
    };
    document.head.appendChild(script);
  });

  return gapiPickerPromise;
}

async function openPicker(
  configureViews: (pickerNs: any, builder: any) => void,
  title: string,
): Promise<PickedDriveItem | null> {
  const { clientId, apiKey } = getGoogleCredentials();
  if (!apiKey) {
    throw new Error('Google Picker API Key is not configured. Open API Config to set it up.');
  }

  const [accessToken] = await Promise.all([getValidAccessToken(), loadGooglePickerApi()]);
  const pickerNs = window.google?.picker;
  if (!pickerNs) {
    throw new Error('Google Picker failed to initialize.');
  }

  const appId = extractGoogleAppId(clientId);
  const labels = getPickerLabels();

  return new Promise<PickedDriveItem | null>((resolve) => {
    const builder = new pickerNs.PickerBuilder()
      .setTitle(title)
      .setOAuthToken(accessToken)
      .setDeveloperKey(apiKey)
      .setCallback((data: any) => {
        const action = data?.[pickerNs.Response.ACTION];
        if (action === pickerNs.Action.PICKED) {
          const doc = data?.[pickerNs.Response.DOCUMENTS]?.[0];
          if (doc) {
            resolve({
              id: String(doc[pickerNs.Document.ID] ?? ''),
              name: String(doc[pickerNs.Document.NAME] ?? ''),
              mimeType: String(doc[pickerNs.Document.MIME_TYPE] ?? ''),
              url: String(doc[pickerNs.Document.URL] ?? ''),
            });
            return;
          }
        }
        if (action === pickerNs.Action.CANCEL) {
          resolve(null);
        }
      });

    if (appId) {
      builder.setAppId(appId);
    }
    if (typeof builder.setOrigin === 'function' && typeof window !== 'undefined') {
      builder.setOrigin(window.location.origin);
    }
    if (typeof builder.setLocale === 'function') {
      builder.setLocale(labels.locale);
    }
    if (pickerNs.Feature?.SUPPORT_DRIVES) {
      builder.enableFeature(pickerNs.Feature.SUPPORT_DRIVES);
    }

    configureViews(pickerNs, builder);
    builder.build().setVisible(true);
  });
}

/**
 * Opens Google Picker in Folder Selection Mode with full hierarchical Drive navigation
 * (My Drive root tree + Shared with me + Starred + Shared drives + All Folders search).
 * Under `drive.file`, this grants the app permission to create subfolders, the database Sheet,
 * and `attachments/` inside the selected folder.
 */
export async function pickDriveFolder(title?: string): Promise<PickedDriveItem | null> {
  const labels = getPickerLabels();
  return openPicker((pickerNs, builder) => {
    const listMode = pickerNs.DocsViewMode?.LIST;

    const myDrive = withLabel(
      new pickerNs.DocsView(pickerNs.ViewId.DOCS)
        .setParent('root')
        .setIncludeFolders(true)
        .setSelectFolderEnabled(true),
      labels.myDrive,
    );
    const sharedWithMe = withLabel(
      new pickerNs.DocsView(pickerNs.ViewId.DOCS)
        .setOwnedByMe(false)
        .setIncludeFolders(true)
        .setSelectFolderEnabled(true),
      labels.sharedWithMe,
    );
    const starred = withLabel(
      new pickerNs.DocsView(pickerNs.ViewId.DOCS)
        .setStarred(true)
        .setIncludeFolders(true)
        .setSelectFolderEnabled(true),
      labels.starred,
    );
    const sharedDrives = withLabel(
      new pickerNs.DocsView(pickerNs.ViewId.DOCS)
        .setEnableDrives(true)
        .setIncludeFolders(true)
        .setSelectFolderEnabled(true),
      labels.sharedDrives,
    );
    const allFolders = withLabel(
      new pickerNs.DocsView(pickerNs.ViewId.FOLDERS)
        .setIncludeFolders(true)
        .setSelectFolderEnabled(true)
        .setMimeTypes(FOLDER_MIME_TYPE),
      labels.allFolders,
    );

    if (listMode) {
      myDrive.setMode(listMode);
      sharedWithMe.setMode(listMode);
      starred.setMode(listMode);
      sharedDrives.setMode(listMode);
      allFolders.setMode(listMode);
    }

    if (typeof builder.setSelectableMimeTypes === 'function') {
      builder.setSelectableMimeTypes(FOLDER_MIME_TYPE);
    } else {
      myDrive.setMimeTypes(FOLDER_MIME_TYPE);
      sharedWithMe.setMimeTypes(FOLDER_MIME_TYPE);
      starred.setMimeTypes(FOLDER_MIME_TYPE);
      sharedDrives.setMimeTypes(FOLDER_MIME_TYPE);
    }

    builder
      .addView(myDrive)
      .addView(sharedWithMe)
      .addView(starred)
      .addView(sharedDrives)
      .addView(allFolders);
  }, title ?? labels.defaultFolderTitle);
}

/**
 * Opens Google Picker filtered to Google Spreadsheets with hierarchical My Drive browsing
 * plus Spreadsheets, Shared with me, Starred, and Shared drives tabs.
 */
export async function pickDriveSpreadsheet(title?: string): Promise<PickedDriveItem | null> {
  const labels = getPickerLabels();
  return openPicker((pickerNs, builder) => {
    const listMode = pickerNs.DocsViewMode?.LIST;

    const myDrive = withLabel(
      new pickerNs.DocsView(pickerNs.ViewId.DOCS)
        .setParent('root')
        .setIncludeFolders(true),
      labels.myDrive,
    );
    const recentSheets = withLabel(
      new pickerNs.DocsView(pickerNs.ViewId.SPREADSHEETS).setIncludeFolders(true),
      labels.spreadsheets,
    );
    const sharedWithMe = withLabel(
      new pickerNs.DocsView(pickerNs.ViewId.DOCS)
        .setOwnedByMe(false)
        .setIncludeFolders(true),
      labels.sharedWithMe,
    );
    const starred = withLabel(
      new pickerNs.DocsView(pickerNs.ViewId.DOCS)
        .setStarred(true)
        .setIncludeFolders(true),
      labels.starred,
    );
    const sharedDrives = withLabel(
      new pickerNs.DocsView(pickerNs.ViewId.DOCS)
        .setEnableDrives(true)
        .setIncludeFolders(true),
      labels.sharedDrives,
    );

    if (listMode) {
      myDrive.setMode(listMode);
      recentSheets.setMode(listMode);
      sharedWithMe.setMode(listMode);
      starred.setMode(listMode);
      sharedDrives.setMode(listMode);
    }

    if (typeof builder.setSelectableMimeTypes === 'function') {
      builder.setSelectableMimeTypes(SPREADSHEET_MIME_TYPE);
    } else {
      myDrive.setMimeTypes(SPREADSHEET_MIME_TYPE);
      sharedWithMe.setMimeTypes(SPREADSHEET_MIME_TYPE);
      starred.setMimeTypes(SPREADSHEET_MIME_TYPE);
      sharedDrives.setMimeTypes(SPREADSHEET_MIME_TYPE);
    }

    builder
      .addView(myDrive)
      .addView(recentSheets)
      .addView(sharedWithMe)
      .addView(starred)
      .addView(sharedDrives);
  }, title ?? labels.defaultSheetTitle);
}

/**
 * Opens Google Picker for any file (PDF, image, etc.) so users can link
 * pre-existing Drive files as order/return attachments under `drive.file`.
 */
export async function pickDriveAttachmentFile(title?: string): Promise<PickedDriveItem | null> {
  const labels = getPickerLabels();
  return openPicker((pickerNs, builder) => {
    const listMode = pickerNs.DocsViewMode?.LIST;

    const myDrive = withLabel(
      new pickerNs.DocsView(pickerNs.ViewId.DOCS)
        .setParent('root')
        .setIncludeFolders(true),
      labels.myDrive,
    );
    const recent = withLabel(
      new pickerNs.DocsView(pickerNs.ViewId.DOCS).setIncludeFolders(true),
      labels.recent,
    );
    const sharedWithMe = withLabel(
      new pickerNs.DocsView(pickerNs.ViewId.DOCS)
        .setOwnedByMe(false)
        .setIncludeFolders(true),
      labels.sharedWithMe,
    );
    const starred = withLabel(
      new pickerNs.DocsView(pickerNs.ViewId.DOCS)
        .setStarred(true)
        .setIncludeFolders(true),
      labels.starred,
    );
    const sharedDrives = withLabel(
      new pickerNs.DocsView(pickerNs.ViewId.DOCS)
        .setEnableDrives(true)
        .setIncludeFolders(true),
      labels.sharedDrives,
    );

    if (listMode) {
      myDrive.setMode(listMode);
      recent.setMode(listMode);
      sharedWithMe.setMode(listMode);
      starred.setMode(listMode);
      sharedDrives.setMode(listMode);
    }

    builder
      .addView(myDrive)
      .addView(recent)
      .addView(sharedWithMe)
      .addView(starred)
      .addView(sharedDrives);
  }, title ?? labels.defaultAttachmentTitle);
}
