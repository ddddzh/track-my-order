# Google Cloud Console Deployer Setup Guide

Track My Order is a pure client-side static web app using Google's **non-sensitive `https://www.googleapis.com/auth/drive.file`** scope (no CASA security audit required, completely free, no billing card needed). Credentials are supplied at build time by the service deployer (`VITE_GOOGLE_CLIENT_ID` and `VITE_GOOGLE_API_KEY`) rather than entered by end users in the app UI. Complete these steps (~5 minutes) when setting up a deployment:

## 1. Create a Google Cloud Project
1. Open [Google Cloud Console](https://console.cloud.google.com/).
2. Click the project dropdown at the top-left → **New Project** (e.g. `track-my-order`).

## 2. Enable 3 Required APIs
Go to **APIs & Services → Library**, search and click **Enable** for each:
1. **Google Drive API** (creates the database Sheet & `attachments/` folders inside your chosen folder, uploads attachments, and checks Viewer/Editor ACLs)
2. **Google Sheets API** (reads & writes the 7 normalized Schema `v2.0` database worksheets)
3. **Google Picker API** (securely presents Google's official Drive folder/file picker)

## 3. Configure OAuth Consent Screen (Google Auth Platform)
1. Go to **Google Auth Platform** (or **APIs & Services → OAuth consent screen**).
2. Choose **External** user type.
3. Fill in App name (e.g. `Track My Order`) and your support email.
4. Under **Data Access / Scopes**, add these 3 **non-sensitive** scopes:
   - `https://www.googleapis.com/auth/drive.file`
   - `https://www.googleapis.com/auth/userinfo.email`
   - `https://www.googleapis.com/auth/userinfo.profile`
5. **Publishing Status**:
   - For personal testing, keep in `Testing` and add your Gmail under **Test users**;
   - Because all 3 scopes are non-sensitive, you may also click **Publish App** so anyone you share a Google Drive folder with can sign in without being added to a test-user allowlist.

## 4. Create an OAuth 2.0 Client ID (Web application)
1. Go to **APIs & Services → Credentials → Create Credentials → OAuth client ID**.
2. Application type: **Web application**.
3. Under **Authorized JavaScript origins**, add:
   - Local dev: `http://localhost:5173`
   - GitHub Pages: `https://ddddzh.github.io` *(origin only — no repo path, no trailing slash)*
4. *(Required for automatic silent reconnect after 1h & iPhone Safari Standalone PWA)* Under **Authorized redirect URIs**, add:
   - Local dev: `http://localhost:5173/`
   - GitHub Pages: `https://ddddzh.github.io/track-my-order/`
5. Click **Create** and copy the **Client ID** (`123456789012-xxxx.apps.googleusercontent.com`).
   - *Note: Client Secret is **not** used in client-side OAuth flows.*

## 5. Create an API Key for Google Picker
1. Go to **Credentials → Create Credentials → API key**.
2. Click the created API Key to restrict it (recommended):
   - **Application restrictions**: **Websites (HTTP referrers)** → add `http://localhost:5173/*` and `https://ddddzh.github.io/*`.
   - **API restrictions**: **Restrict key** → check **Google Picker API** only.
3. Save and copy the **API Key**.

## 6. Supply Build-Time Environment Variables
Google OAuth Client ID and Picker API Key are injected exclusively via Vite build environment variables:
- **Production (GitHub Actions Variables — Required for GitHub Pages)**: In your GitHub repo **Settings → Secrets and variables → Actions → Variables**, add `VITE_GOOGLE_CLIENT_ID` and `VITE_GOOGLE_API_KEY`, then deploy the `release` branch.
- **Local Development (`.env.local`)**: Copy `.env.example` to `.env.local` and fill in `VITE_GOOGLE_CLIENT_ID` and `VITE_GOOGLE_API_KEY`.
