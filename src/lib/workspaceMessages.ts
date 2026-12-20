/**
 * Builds a ready-to-send share invitation message containing the Track My Order App URL.
 */
export function buildShareInviteMessage(options: {
  dbName: string;
  appUrl: string;
  role?: 'reader' | 'writer';
  locale: 'en' | 'zh-CN';
}): string {
  const { dbName, appUrl, role = 'writer', locale } = options;
  if (locale === 'zh-CN') {
    const roleLabel = role === 'reader' ? '只读' : '编辑';
    return `我把「${dbName}」订单数据库文件夹分享给你啦（${roleLabel}权限）。你可以直接打开下面链接，使用 Track My Order App 一起追踪订单：\n${appUrl}`;
  }
  const roleLabel = role === 'reader' ? 'Viewer' : 'Editor';
  return `I shared the "${dbName}" order database folder with you (${roleLabel} access). Open this link to track orders together in Track My Order:\n${appUrl}`;
}

/**
 * Builds a clear bilingual message asking the sharer to grant Google Drive access to the user's email.
 */
export function buildPermissionRequestMessage(options: {
  dbName?: string;
  resourceUrl: string;
  resourceType: 'folder' | 'sheet';
  userEmail: string;
  desiredRole?: 'reader' | 'writer';
  locale: 'en' | 'zh-CN';
}): string {
  const { dbName, resourceUrl, resourceType, userEmail, desiredRole = 'writer', locale } = options;
  const trimmedName = dbName?.trim() ?? '';

  if (locale === 'zh-CN') {
    const roleLabel = desiredRole === 'reader' ? '只读（查看者）' : '编辑者';
    const resourceLabel = resourceType === 'folder' ? 'Google Drive 文件夹' : 'Google Sheet';
    const namePart = trimmedName ? `「${trimmedName}」` : '';
    return `你好！我想打开${namePart}Track My Order 订单数据库，但当前账号（${userEmail}）还没有访问权限。麻烦帮我给这个 ${resourceLabel} 授予「${roleLabel}」权限：\n${resourceUrl}`;
  }

  const roleLabel = desiredRole === 'reader' ? 'Viewer (read-only)' : 'Editor';
  const resourceLabel = resourceType === 'folder' ? 'Google Drive folder' : 'Google Sheet';
  const namePart = trimmedName ? ` "${trimmedName}"` : '';
  return `Hi! I tried to open the${namePart} Track My Order database, but my account (${userEmail}) doesn't have access yet. Could you please grant ${roleLabel} access to this ${resourceLabel}?\n${resourceUrl}`;
}

/**
 * Builds the concise, bilingual `README.txt` content stored inside each Track My Order database folder.
 */
export function buildWorkspaceReadmeContent(options: {
  dbName: string;
  appUrl: string;
  sheetUrl: string;
  folderUrl: string;
  createdAt: string;
}): string {
  const { dbName, appUrl, sheetUrl, folderUrl, createdAt } = options;
  return [
    'Track My Order — Serverless Order Database',
    'Track My Order — 无服务器订单数据库',
    '==================================================',
    '',
    `Database / 数据库名称: ${dbName}`,
    `Created / 创建时间: ${createdAt}`,
    '',
    'Open in Track My Order App / 在 Track My Order App 中直接打开:',
    appUrl,
    '',
    'Google Drive Links / 云端硬盘链接:',
    `- Folder / 数据库文件夹: ${folderUrl}`,
    `- Spreadsheet / 数据库表格: ${sheetUrl}`,
    '',
    'Folder Structure / 文件夹结构说明:',
    `- ${dbName} (DB).gsheet — Main 7-tab order database / 核心 7 表订单数据库（Orders, Items, Shipments, Returns, Attachments, Entities, _Meta）`,
    '- images/               — Compressed product thumbnails / 压缩后的商品缩略图',
    '- attachments/          — Order invoices, receipts & return labels / 订单发票、收据与退货面单附件',
    '- README.txt            — This guide & quick-open App link / 本说明文件与 App 快捷打开链接',
    '',
    'Good to Know / 提示:',
    '- Moving or renaming this folder in Google Drive will NOT break the Track My Order App or any shared URLs (links rely on permanent Google Drive IDs).',
    '- 在 Google Drive 中移动或重命名此文件夹，不会影响 Track My Order App 或已分享链接的正常使用（链接基于永久 Google Drive ID）。',
    '- To collaborate, share this folder in Google Drive (Viewer or Editor) and send the App link above.',
    '- 如需多人协作，请在 Google Drive 中将此文件夹共享给对方（查看者或编辑者），并发送上方的 App 链接。',
    '',
  ].join('\n');
}
