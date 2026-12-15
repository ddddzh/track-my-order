# Track My Order — Serverless Architecture & Database Design

## 1. Core Design Principles

Track My Order is a **static SPA + Google Drive Workspace (Google Sheets + `images/` + `attachments/` + `README.txt`)** personal shopping lifecycle tracker built for multi-size apparel/footwear try-ons, split multi-parcel deliveries, partial returns, credit-card refund reconciliation, and iPhone Safari PWA usage.

1. **Zero Backend Servers**: Compiled static assets deployed to GitHub Pages (`release` branch). All status derivation, carrier recognition, and search run locally in the browser.
2. **1 Drive Folder = 1 Self-Contained Database**: Defaults to `My Drive / Applications / Track-My-Order/` (or any Picker-selected parent folder), initializing a 6-tab Google Sheet alongside compressed `images/`, `attachments/` (with lazy per-order subdirectories for receipts, PDF return labels, and store QR codes), and `README.txt` containing the direct App URL.
3. **Least-Privilege Auth & Native Drive ACLs**: Uses Google's non-sensitive `drive.file` scope with Google Picker (plus Picker-free quick folder creation & OAuth redirect flow for iOS Standalone PWA). Sharing the Drive folder automatically grants Viewer (read-only) or Editor (read-write) access.
4. **Offline Logistics (Zero Carrier APIs)**: Client-side regex detection identifies USPS, FedEx, UPS, DHL, and OnTrac tracking numbers and synthesizes clickable official tracking URLs.
5. **Pragmatic Workflow Rules**:
   - **USD-only** financial model (`Orders.total_amount`, optional `Items.unit_price`, optional `Returns.refund_amount`).
   - **Strict `refunded` terminal state** for returns, paired with **non-blocking jump-step transitions** (intermediate dates like return delivery date are always optional).
   - **Automatic Return Window (`N` days & `N - 10` reminder)** anchored to order, ship, or delivery date.

---

## 2. Google Drive Workspace Structure

```text
📁 Applications/                               ← Reusable root folder across personal serverless apps
└── 📁 Track-My-Order/                         ← Self-contained DB root folder (shareable via Google Drive ACL)
    ├── 📊 Track-My-Order (DB).gsheet          ← 6-tab relational database (created via Drive API v3)
    ├── 📁 images/                             ← Client-compressed tiny product thumbnails (<=400px, ~10–25 KB)
    ├── 📁 attachments/                        ← Auto-created compressed & tagged attachments root
    │   ├── 📁 2026-11-26_nike.com_C01630469625__7a9f2c/ ← Deterministic per-order folder (`YYYY-MM-DD_merchant_order#__shortId`)
    │   │   ├── 01_order-screenshot_20261126_a1b2c3.webp
    │   │   └── 05_return-label_R1_20261203_d4e5f6.pdf
    │   └── 📁 2026-08-07_soccer.com_0438256363__9c2d4m/
    │       └── 06_return-carrier-receipt_R1_20260828_g7h8i9.webp
    └── 📄 README.txt                          ← Folder guide + direct Track My Order App URL
```

### Key `drive.file` Mechanics
- **Cross-Device Auto-Discovery**: Database Sheets are tagged with `appProperties` so signing in on another laptop or iPhone automatically lists all databases created by the app (`drive.files.list`).
- **Collaborator Sharing**: Collaborators pick the shared Sheet once via Google Picker. Attachments uploaded by another user gracefully fall back to Google Drive's native `/preview` and `webViewLink` viewer, inheriting folder ACLs seamlessly.
- **iOS Safari Standalone PWA**: Automatically uses OAuth 2.0 Implicit Redirect Flow to avoid WebKit popup blockers and offers Picker-free folder creation.

---

## 3. Normalized 6-Tab Google Sheet Schema (v1.4)

All 6 tabs are loaded in **1 single `spreadsheets.values.batchGet` request** (`UNFORMATTED_VALUE`). Every write strictly enforces **`valueInputOption: "RAW"`** AND formats ID / `order_number` / `tracking_number` columns as Plain Text (`@`) so leading zeros (`0438256363`) and 22-digit USPS tracking numbers (`9434636208310291051726`) are never corrupted.

| Worksheet | Purpose & Key Columns |
| :--- | :--- |
| `_Meta` | Key-value config: `schema_version`, `root_folder_id`, `attachments_folder_id`, `images_folder_id`, `saved_cards`, `saved_merchants`, timestamps |
| `Orders` | `order_id`, `merchant`, `order_number`, `order_date`, `total_amount`, `card`, `status_override`, `return_window_days`, `return_window_anchor`, `return_deadline`, `attachments_folder_id`, `notes`, `created_at`, `updated_at` |
| `Items` | `item_id`, `order_id`, `category`, `name`, `variant`, `sku`, `size`, `quantity`, `unit_price`, `image_url`, `shipment_id`, `decision`, `return_id`, `notes`, `updated_at` |
| `Shipments` | `shipment_id`, `order_id`, `label`, `carrier`, `tracking_number`, `tracking_url`, `status`, `ship_date`, `deliver_date`, `notes`, `updated_at` |
| `Returns` | `return_id`, `order_id`, `return_method`, `rma_number`, `carrier`, `tracking_number`, `tracking_url`, `status`, `requested_date`, `packed_date`, `ship_date`, `deliver_date`, `completed_date`, `refunded_date`, `refund_amount`, `notes`, `updated_at` |
| `Attachments` | `attachment_id`, `order_id`, `target_type`, `target_id`, `category`, `file_name`, `mime_type`, `file_size`, `drive_file_id`, `web_view_link`, `uploaded_by`, `created_at`, `notes` |

### Key Relational Guarantees
- **No Many-to-Many Join Tables**: Every `Item` row binds to at most 1 `shipment_id` and at most 1 `return_id`. Multi-quantity rows (`S *2`, etc.) perform an atomic **Split-on-Demand** when partially shipped or returned.
- **3-Layer Product Image Reuse**: Images (`https://...` or `drive:<fileId>`) automatically reuse across different sizes sharing the same `sku` or `name + variant` without duplicating Drive uploads.
- **Anti-Row-Drift Writes**: Updates and deletes verify live Column A primary keys before mutating row ranges, and delete rows in descending index order.

---

## 4. 4-Layer Lifecycle State Machine

1. **Forward Shipment (`Shipments.status`)**: `pending` → `shipped` → `delivered`
2. **Item Decision (`Items.decision`)**: `undecided` → `keep` | `return` | `cancelled`
3. **Return (`Returns.status`)**:
   - **Mail (`mail`)**: `pending` → `requested` / `packed` (any order) → `shipped` → `delivered` → `return_completed` → **`refunded` (terminal)**
   - **In-Store (`in_store`)**: `pending` → `return_completed` → **`refunded` (terminal)**
4. **Order Aggregate Status (auto-derived)**: `ordered` → `partially_shipped` / `in_transit` / `partially_delivered` → `delivered_pending_decision` → `return_in_progress` → `settled_kept` / `settled_partial_return_refunded` / `settled_full_return_refunded` (plus manual `cancelled` / `archived` override).
