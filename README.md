# Track My Order — Serverless Personal Order Tracker

**English** | [简体中文](README.zh-CN.md)

A **100% serverless** personal shopping, multi-shipment logistics, and return/refund tracking web app hosted on **GitHub Pages**, using **Google Drive folders (Google Sheets + `images/` + `attachments/` + `README.txt`)** as your private database. Zero backend servers, zero subscriptions, native Google Drive sharing ACLs, and full **iPhone Safari PWA** support.

## Key Features

- **1 Drive Folder = 1 Self-Contained Database (`drive.file` Least Privilege)**
  - Default convention stores databases cleanly under `My Drive / Applications / Track-My-Order/` (reusable across your serverless apps), or pick any custom parent folder in Drive.
  - Initializes a normalized 7-tab Google Sheet (`_Meta`, `Orders`, `Items`, `Shipments`, `Returns`, `Attachments`, `Entities` — Schema `v2.0`), a compressed `images/` folder for tiny product thumbnails (<=400px, ~10–25 KB), an `attachments/` subfolder for original invoices/return labels/QR codes, and a `README.txt` with a direct App link.
  - Supports **compact single-token deep-link URLs** (`#/open/<token>`, with backward compatibility for legacy `#/open?sheet=...` links), guided permission requests & one-tap Google Picker unlock, built-in **Drive invite emails**, and DB info/rename/move/trash management.
  - Uses Google's **non-sensitive `drive.file` scope** (no CASA audit, no access to unrelated personal files) and respects native Google Drive sharing permissions (Owner/Editor = Read-Write, Viewer = Read-Only).
  - Enforces `valueInputOption: "RAW"` + Plain Text (`@`) column formatting so leading-zero order numbers (e.g. `0438256363`), card last digits (`01003`), and 22-digit USPS tracking numbers are never truncated.
- **ID-Indexed Merchants, Carriers & Structured Saved Cards (`Entities` Catalog)**
  - Merchants, carriers, and payment cards are linked strictly by primary-key IDs (`merchant_id`, `carrier_id`, `payment_card_id`) rather than string/value matching.
  - **Per-Merchant Default Return Window**: Configure a default return policy per merchant (`Default 30d`, `Custom` days + `order` / `shipment` / `delivery` anchor, or `No Returns`); selecting a merchant pre-fills new orders while allowing per-order overrides and a 1-tap **Reset** button.
  - **Structured Saved Cards**: Configure cards in Settings with **Issuer**, **Card Product Name**, **Last Digits (numeric up to 5)**, **Card Holder**, and **Note**; order forms select strictly from saved cards.
- **Lifecycle & Tracking-Number Grouped Order View**
  - Items flow naturally through **Unshipped → In Transit (grouped by forward tracking#) → Delivered · Pending Decision → Keep / Return Flow (grouped by return tracking# or in-store drop-off)** with inline status steppers.
  - **Split-on-Demand**: Multi-quantity items (`S *2`, etc.) split atomically when partially shipped or partially returned—strictly preserving `1 Item Row → ≤1 Forward Shipment & ≤1 Return`.
- **Optional Product Images with 3-Layer Reuse**
  - Paste an image URL or upload from camera/files (hidden cleanly when absent). Images automatically reuse across different sizes of the same SKU or product + colorway without duplicating Drive files.
- **Return Window Calculator (`N` days & `N - 10` Reminder)**
  - Configure return policies anchored to **order date**, **ship date**, or **delivery date**; automatically surfaces `N - 10` reminder & expiration alerts at the top of the Action Inbox.
- **Dual-Path Returns & Honest Partial-Refund Reconciliation**
  - Supports both **Mail Returns** (`Pending → Requested / Packed → Shipped → Delivered → Completed → Refunded`) and **In-Store Returns** (`Pending → Completed → Refunded`).
  - Non-blocking jump-step transitions (skip unrecorded intermediate dates like return delivery date); strictly settles only on **Refunded** to keep credit-card reconciliation accurate.
  - Partial return amounts can be left blank until the statement credit posts, or filled with 1-tap pro-rated / equal-split helpers.
- **Offline Carrier Recognition (Zero Carrier API Calls)**
  - Automatically detects USPS, FedEx, UPS, DHL, and OnTrac tracking numbers client-side and synthesizes clickable official tracking URLs.
- **Bilingual UI (English default + 简体中文) & iOS Safari PWA**
  - Clean light iOS-native interface with guided step-by-step onboarding (plus SVG animated visual guides & advanced parameter mode), frosted bottom tab bar, safe-area support, 16px no-zoom mobile inputs, and OAuth redirect fallback for iOS standalone mode.

## Local Development

```bash
npm install
npm run dev
```

Follow [`docs/google-cloud-setup.md`](docs/google-cloud-setup.md) to configure your service-provider Google Cloud OAuth Client ID and Picker API Key via `.env.local` (`VITE_GOOGLE_CLIENT_ID` and `VITE_GOOGLE_API_KEY`).

## Versioning & Deploying to GitHub Pages (`release` branch)

This repository uses two branches and two GitHub Actions workflows:
- **`main` (development branch)**: stores granular development commits and annotated version tags (`vX.Y.Z`). Pushes/PRs trigger [`.github/workflows/ci.yml`](.github/workflows/ci.yml) (typecheck, unit tests, and build verification).
- **`release` (version snapshot branch)**: an independent linear branch where **1 commit = 1 released version** (`release: v0.1.0` → `v0.2.0` → `v0.3.0` → …). Pushes to `release` trigger [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) to build and deploy to GitHub Pages (also runnable manually via `workflow_dispatch`).

Setup steps:
1. In GitHub repo **Settings → Pages**, set **Source** to **GitHub Actions**.
2. In **Settings → Secrets and variables → Actions → Variables**, add `VITE_GOOGLE_CLIENT_ID` and `VITE_GOOGLE_API_KEY` (provided at build time by the service deployment; end-user UI does not expose credential override inputs).
3. Cut and publish a new release from `main` using [`scripts/release.sh`](scripts/release.sh) (**do not** `git merge main` into `release`):
   ```bash
   # Preview checks and planned release commit
   ./scripts/release.sh 0.4.0 --dry-run

   # Bump version on main, tag v0.4.0 on main, append 1 snapshot commit to release, and push
   ./scripts/release.sh 0.4.0 --push
   ```

## Documentation

- Google Cloud Console Deployer Setup Guide: [`docs/google-cloud-setup.md`](docs/google-cloud-setup.md)
- System Architecture & 7-Tab Schema v2.0 Design: [`docs/design.md`](docs/design.md)
- License: [MIT](LICENSE)
