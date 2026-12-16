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
  addView(view: unknown): GooglePickerBuilderInstance;
  build(): { setVisible(visible: boolean): void };
}

export interface GooglePickerNamespace {
  PickerBuilder: new () => GooglePickerBuilderInstance;
  DocsView: new (viewId?: string) => Record<string, unknown>;
  ViewId: Record<string, string>;
  DocsViewMode?: Record<string, string>;
  Feature?: Record<string, string>;
  Response: Record<string, string>;
  Action: Record<string, string>;
  Document: Record<string, string>;
}
