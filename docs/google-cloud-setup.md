# Google Cloud Console 最小化配置清单

本系统是纯前端无服务器静态网页，采用 **`https://www.googleapis.com/auth/drive.file`** 非敏感最小权限（无需 CASA 安全审计）。按以下 5 步完成 Google Cloud 配置（全程约 5 分钟，完全免费）：

## 1. 创建 Google Cloud 项目
1. 打开 [Google Cloud Console](https://console.cloud.google.com/)，点击左上角项目下拉框 → **新建项目（New Project）**（例如命名为 `order-vault`）。

## 2. 启用 3 个必需 API
在左侧菜单进入 **API 和服务 → 库（APIs & Services → Library）**，分别搜索并点击 **启用（Enable）**：
1. **Google Drive API**（用于在你选定的文件夹内创建数据库 Sheet、`attachments/` 子目录、上传附件以及检测分享权限）
2. **Google Sheets API**（用于读写 6 张数据工作表）
3. **Google Picker API**（用于安全地弹出官方云盘文件夹/文件选择器）

## 3. 配置 OAuth 同意屏幕（Google Auth Platform → Audience / Branding）
1. 进入 **APIs & Services → OAuth consent screen**（新版界面为 **Google Auth Platform**）。
2. User Type 选择 **External（外部）**。
3. 填写应用名称（如 `OrderVault`）及你的支持邮箱。
4. **Scopes（权限范围）** 添加以下 3 个均为 **Non-sensitive（非敏感）** 的权限：
   - `https://www.googleapis.com/auth/drive.file`
   - `https://www.googleapis.com/auth/userinfo.email`
   - `https://www.googleapis.com/auth/userinfo.profile`
5. **发布状态**：
   - 若仅自己测试，保持 `Testing` 并在 **Test users** 中添加自己的 Gmail；
   - 由于只用了非敏感权限，也可以直接点 **Publish App（发布到生产环境）**，此后任何获得你文件夹分享的 Google 账号都可以直接登录，无需逐一加白名单。

## 4. 创建 OAuth 2.0 Client ID（Web application）
1. 进入 **APIs & Services → Credentials → Create Credentials → OAuth client ID**。
2. Application type 选择 **Web application**。
3. 在 **Authorized JavaScript origins（已获授权的 JavaScript 来源）** 中添加：
   - 本地开发：`http://localhost:5173`
   - GitHub Pages：`https://ddddzh.github.io`（注意**不要带仓库子路径**，也不要以斜杠 `/` 结尾）
4. **（iPhone Safari PWA 必需）** 在 **Authorized redirect URIs（已获授权的重定向 URI）** 中添加完整应用入口地址（用于 iOS 主屏幕 PWA 独立模式下的 OAuth 全页跳转登录，规避 Safari 弹窗拦截）：
   - 本地开发：`http://localhost:5173/`
   - GitHub Pages：`https://ddddzh.github.io/track-my-order/`
5. 点击创建，复制生成的 **Client ID**（形如 `123456789012-xxxx.apps.googleusercontent.com`）。
   - *注：纯前端 Token 模式**不需要**使用 Client Secret。*

## 5. 创建 Google Picker 所需的 API Key
1. 同样在 **Credentials → Create Credentials → API key**。
2. 点击新建的 API Key 进入编辑页进行安全限制（强烈建议）：
   - **Application restrictions**：选择 **Websites（HTTP referrers）**，添加 `http://localhost:5173/*` 和 `https://ddddzh.github.io/*`。
   - **API restrictions**：选择 **Restrict key**，仅勾选 **Google Picker API**。
3. 保存并复制该 **API Key**。

## 6. 填入应用
支持以下任意一种方式（推荐 GitHub Actions 变量 + 页面内随时覆盖）：
- **方式 A（页面内直接填写）**：打开 OrderVault → 点击右上角 **Google 配置** → 粘贴 Client ID 与 API Key（保存在当前浏览器 `localStorage`）。
- **方式 B（本地 `.env.local`）**：复制 `.env.example` 为 `.env.local` 并填入 `VITE_GOOGLE_CLIENT_ID` 和 `VITE_GOOGLE_API_KEY`。
- **方式 C（GitHub Pages 自动构建）**：在 GitHub 仓库 `Settings → Secrets and variables → Actions → Variables` 中新增同名变量，推送 `main` 分支即可自动部署。
