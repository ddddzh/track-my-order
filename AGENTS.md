# Repository Guidelines for Coding Agents

This file defines mandatory Git branching, versioning, and release rules for all agents working on `track-my-order`.

## Branching Model

- **`main` (Development Branch)**
  - All day-to-day feature work, bug fixes, refactors, and documentation updates happen on `main` (or short-lived feature branches merged into `main`).
  - Prefer small, atomic commits with conventional messages (`feat(...)`, `fix(...)`, `docs:`, `refactor:`, `chore(...)`).
  - Do **not** bump `package.json` version numbers in normal development commits.
  - Never force-push `main`.

- **`release` (Version Snapshot Branch — GitHub Pages Deployment)**
  - `release` is an **independent (orphan) linear snapshot branch** whose push triggers `.github/workflows/deploy.yml` to deploy to GitHub Pages.
  - **1 release = strictly 1 single-parent commit** (`release: vX.Y.Z`) containing the exact file tree of the target commit on `main`, so each commit's diff equals the complete set of changes since the previous release.
  - **NEVER** run `git merge main`, `git merge --no-ff main`, `git merge --squash main`, or `git cherry-pick` into `release`.
  - **NEVER** push regular development commits directly to `release`.
  - **NEVER** cut or push a release unless the user explicitly asks to release a version.

## Versioning & Tagging (Scheme A)

- Semantic Versioning (`MAJOR.MINOR.PATCH`) is tracked in `package.json` and `package-lock.json`.
- **Version Number Selection (MANDATORY)**:
  - **NEVER** bump `MINOR` (`0.X.0`) or `MAJOR` (`X.0.0`) on your own initiative — even when commits use `feat(...)`.
  - Incremental improvements, bug fixes, and single-feature updates default strictly to **`PATCH`** bumps (e.g., `0.3.1` → `0.3.2`).
  - Only bump `MINOR` or `MAJOR` when the user explicitly requests it or specifies that exact version number. If the user asks to release without naming a version, default to the next `PATCH` version (or confirm with the user first).
- Version bumps happen **only** at release time as a dedicated commit on `main`:
  `chore(release): bump version to X.Y.Z`
- Annotated Git tags (`vX.Y.Z`) are placed on the corresponding `main` release commit (e.g., `git tag -a v0.3.2 -m "Release v0.3.2"`), **not** on `release` commits, because a Git tag can only point to one commit SHA and tagging `main` preserves per-commit changelog/comparison history.
- Every commit on `release` records `Source: main@<full-sha>` and the included `main` commit list in its commit body so both branches remain fully traceable.

## How to Cut a Release

When the user explicitly asks to cut/publish a release:

1. Read `.agents/skills/release-branch/SKILL.md` for the complete runbook.
2. Use `./scripts/release.sh` (start with `--dry-run` to preview, then run without `--dry-run`, and pass `--push` only after verifying checks pass and confirming the user wants to publish).
3. Always verify after cutting:
   - `git diff <target_main_sha> release` produces no diff (exact tree match).
   - `release` HEAD has strictly 1 parent (not a merge commit) and shares no merge-base with `main`.
   - `git rev-list --count release` increased by exactly `1`.

---

## Architecture Boundaries & Code Quality Guardrails

All agents modifying TypeScript/React code MUST respect the following global architecture rules to prevent tunnel-vision patches, duplicate helpers, and monolith ("God file") growth:

### 1. Strict 4-Layer Dependency Direction

Dependencies must flow strictly downward (`components` → `store` → `services` → `lib` → `types` / `i18n`):

- **`src/types/` & `src/i18n/`**: Shared domain contracts and bilingual dictionaries.
  - `src/i18n/en.ts` and `src/i18n/zh.ts` MUST maintain 100% key parity and `{placeholder}` token parity.
  - English UI strings must **never** contain `"Kept"` / `"kept"` (always use `"Keep"`).
- **`src/lib/`**: Pure domain logic (`statusEngine`, `syncMerge`, `returnWindow`, `refundEstimator`, `google/schema`) and low-level browser/API adapters (`google/auth`, `google/sheetsClient`, `google/driveClient`, `snapshotCache`).
  - **NEVER** import upward from `src/services/`, `src/store/`, or `src/components/`.
- **`src/services/`**: Stateless Google Sheets & Drive persistence workflows.
  - **NEVER** import from `src/store/` or `src/components/`.
- **`src/store/`**: Zustand state orchestration, optimistic mutations, and cross-tab sync coordination.
  - **NEVER** import from `src/components/` (shared caches such as thumbnail/preview caches belong in `src/lib/`).
  - Do **not** add new direct `sheetsClient` or `driveClient` calls inside `src/store/`; delegate remote I/O to `src/services/`.
- **`src/components/`**: Pure presentation, accessibility, and local form state.
  - **NEVER** import `sheetsClient`.
  - Do **not** add new direct `google/auth` or `google/driveClient` imports in UI components; expose session/connectivity capabilities through `useAppStore` or pure helpers in `src/lib/`.

### 2. File Size & Complexity Budgets (Anti-Monolith Rule)

- **New production `.ts` files**: `<= 600` lines.
- **New production `.tsx` components**: `<= 450` lines.
- **Single function budget**: `<= 160` non-blank lines, cyclomatic complexity `<= 25`, nesting depth `<= 4`.
- **Legacy God-File Growth Freeze**: Existing oversized modules (`src/store/useAppStore.ts`, `src/services/workspaceService.ts`, `src/lib/syncMerge.ts`, `src/components/orders/OrderDetailSheet.tsx`, etc.) must **not** grow by more than `+50` net lines in a change. Extract new cohesive logic into dedicated slice/helper modules instead of appending to oversized files.

### 3. Mandatory Quality Gates & Skills

- **Single-Change Hard Review**: Before declaring feature/fix work ready or committing, run `npm run gate` and apply the global `code-review` skill.
- **Periodic Tech-Debt Sweep**: After every 3–5 iterations (on a clean working tree), run `npm run debt:report` and apply the global `tech-debt-sweep` skill.

### 4. Critical Domain, Concurrency & PWA Invariants

- **Google Sheets `RAW` & Anti-Drift**: All `spreadsheets.values` writes must use `valueInputOption: "RAW"` with Plain Text (`@`) ID/tracking columns; row deletes must verify Column A primary keys in descending index order (`Attachments`/`Items` → `Shipments`/`Returns` → `Orders` → `Entities`).
- **Relational & Return Rules**: Each `ItemRecord` binds to at most one `shipment_id` and one `return_id` (Split-on-Demand must conserve quantity and record `splitLineage`). Active `return_id` requires `decision === 'return'`; `in_store` returns must clear mail carrier/tracking fields.
- **Async Epoch & Account Isolation**: Every store mutation/flush resuming after `await` must check `syncEpoch === startEpoch` and `activeWorkspace?.id === wsId`. All L1/L2/blob caches must isolate by `accountEmail` + `workspaceId` and purge on sign-out or account switch.
- **iOS Standalone PWA & Blob Safety**: Preserve synchronous transient user activation before GIS OAuth popups (never `await` IndexedDB/network before popup). Suppress cookie-dependent `drive.google.com/thumbnail` fallbacks when `!getCachedSession() && isIosStandalonePwa()`. Never call `fetch()` on transient `blob:` URLs.
