import { getValidAccessToken } from './auth';
import { extractGoogleAppId, getGoogleCredentials } from './config';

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
        reject(new Error('Google API Loader 加载异常'));
        return;
      }
      window.gapi.load('picker', {
        callback: () => resolve(),
        onerror: () => {
          gapiPickerPromise = null;
          reject(new Error('Google Picker 模块加载失败'));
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
      reject(new Error('加载 Google Picker 脚本失败，请检查网络连接。'));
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
    throw new Error('尚未配置 Google Picker API Key，请先点击「Google 配置」填写 API Key。');
  }

  const [accessToken] = await Promise.all([getValidAccessToken(), loadGooglePickerApi()]);
  const pickerNs = window.google?.picker;
  if (!pickerNs) {
    throw new Error('Google Picker 初始化失败');
  }

  const appId = extractGoogleAppId(clientId);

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

    configureViews(pickerNs, builder);
    builder.build().setVisible(true);
  });
}

/**
 * Opens Google Picker in Folder Selection Mode (setSelectFolderEnabled = true).
 * Under `drive.file`, this grants the app permission to create the database Sheet
 * and `attachments/` subfolder inside the selected folder.
 */
export async function pickDriveFolder(
  title = '选择一个 Google Drive 文件夹作为订单数据库目录',
): Promise<PickedDriveItem | null> {
  return openPicker((pickerNs, builder) => {
    const myFolders = new pickerNs.DocsView(pickerNs.ViewId.FOLDERS)
      .setIncludeFolders(true)
      .setSelectFolderEnabled(true)
      .setMimeTypes('application/vnd.google-apps.folder');

    const sharedFolders = new pickerNs.DocsView(pickerNs.ViewId.FOLDERS)
      .setOwnedByMe(false)
      .setIncludeFolders(true)
      .setSelectFolderEnabled(true)
      .setMimeTypes('application/vnd.google-apps.folder');

    builder.addView(myFolders).addView(sharedFolders);
  }, title);
}

/**
 * Opens Google Picker filtered to Google Spreadsheets (My Drive + Shared with me).
 * Used to open an existing database Sheet or a collaborator-shared database.
 */
export async function pickDriveSpreadsheet(
  title = '选择已有或他人共享的订单数据库 Google Sheet',
): Promise<PickedDriveItem | null> {
  return openPicker((pickerNs, builder) => {
    const mySheets = new pickerNs.DocsView(pickerNs.ViewId.SPREADSHEETS)
      .setIncludeFolders(true)
      .setSelectableMimeTypes('application/vnd.google-apps.spreadsheet');

    const sharedSheets = new pickerNs.DocsView(pickerNs.ViewId.SPREADSHEETS)
      .setOwnedByMe(false)
      .setIncludeFolders(true)
      .setSelectableMimeTypes('application/vnd.google-apps.spreadsheet');

    builder.addView(mySheets).addView(sharedSheets);
  }, title);
}

/**
 * Opens Google Picker for any file (PDF, image, etc.) so users can link
 * pre-existing Drive files as order/return attachments under `drive.file`.
 */
export async function pickDriveAttachmentFile(
  title = '从 Google Drive 选取已有文件关联为附件',
): Promise<PickedDriveItem | null> {
  return openPicker((pickerNs, builder) => {
    const docsView = new pickerNs.DocsView(pickerNs.ViewId.DOCS).setIncludeFolders(true);
    builder.addView(docsView);
  }, title);
}
