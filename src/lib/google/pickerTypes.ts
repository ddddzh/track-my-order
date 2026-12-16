export interface GooglePickerDocsViewInstance {
  setParent(parentId: string): GooglePickerDocsViewInstance;
  setIncludeFolders(include: boolean): GooglePickerDocsViewInstance;
  setSelectFolderEnabled(enabled: boolean): GooglePickerDocsViewInstance;
  setOwnedByMe(ownedByMe: boolean): GooglePickerDocsViewInstance;
  setStarred(starred: boolean): GooglePickerDocsViewInstance;
  setEnableDrives(enable: boolean): GooglePickerDocsViewInstance;
  setMimeTypes(mimeTypes: string): GooglePickerDocsViewInstance;
  setMode(mode: string): GooglePickerDocsViewInstance;
  setFileIds(fileIds: string): GooglePickerDocsViewInstance;
  setLabel?(label: string): GooglePickerDocsViewInstance;
}

export interface GooglePickerBuilderInstance {
  setTitle(title: string): GooglePickerBuilderInstance;
  setOAuthToken(token: string): GooglePickerBuilderInstance;
  setDeveloperKey(key: string): GooglePickerBuilderInstance;
  setCallback(cb: (data: Record<string, unknown>) => void): GooglePickerBuilderInstance;
  setAppId(appId: string): GooglePickerBuilderInstance;
  setOrigin?(origin: string): GooglePickerBuilderInstance;
  setLocale?(locale: string): GooglePickerBuilderInstance;
  setSelectableMimeTypes?(mimeTypes: string): GooglePickerBuilderInstance;
  enableFeature(feature: string): GooglePickerBuilderInstance;
  addView(view: GooglePickerDocsViewInstance): GooglePickerBuilderInstance;
  build(): { setVisible(visible: boolean): void };
}

export interface GooglePickerNamespace {
  PickerBuilder: new () => GooglePickerBuilderInstance;
  DocsView: new (viewId?: string) => GooglePickerDocsViewInstance;
  ViewId: Record<string, string>;
  DocsViewMode?: Record<string, string>;
  Feature?: Record<string, string>;
  Response: Record<string, string>;
  Action: Record<string, string>;
  Document: Record<string, string>;
}
