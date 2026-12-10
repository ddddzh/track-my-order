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
