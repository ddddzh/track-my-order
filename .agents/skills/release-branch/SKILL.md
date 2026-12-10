---
name: release-branch
description: >-
  Cut and publish a versioned snapshot release from `main` to the independent
  `release` branch (which deploys to GitHub Pages). Use this skill whenever the
  user asks to release, publish, deploy a new version, bump version for release,
  or update the `release` branch.
---

# Release Branch Workflow (`main` → `release`)

This repository separates granular development history (`main`) from clean per-version deployment snapshots (`release`):

- **`main`**: Atomic development commits + dedicated `chore(release): bump version to X.Y.Z` commits + annotated version tags (`vX.Y.Z`).
- **`release`**: Independent (orphan) linear branch where **each commit is a single-parent snapshot of one released version** (`release: v0.1.0` → `release: v0.2.0` → `release: v0.3.0` → …).

> **CRITICAL RULES**
> - **NEVER** run `git merge main`, `git merge --no-ff main`, or `git merge --squash main` into `release`.
> - **NEVER** bump `package.json` during normal feature/fix commits; only bump when preparing a release.
> - **NEVER** bump `MINOR` (`0.X.0`) or `MAJOR` (`X.0.0`) unless the user explicitly specifies it; default incremental releases strictly to `PATCH` (`0.3.1` → `0.3.2`) and confirm the version number if unspecified.
> - **ONLY** cut or push a release when the user explicitly requests a release.

## Standard Release Procedure

Prefer the repository's helper script [`scripts/release.sh`](../../../scripts/release.sh). It enforces all invariants automatically.

### 1. Preview with `--dry-run`

```bash
./scripts/release.sh 0.4.0 --dry-run
```

What the script checks:
- Working tree is clean and current branch is `main` (unless `--from <ref>` is specified).
- Runs `npm run typecheck && npm test && npm run build`.
- Checks whether `package.json` needs a bump commit (`chore(release): bump version to 0.4.0`) or already matches `0.4.0`.
- Fetches `origin/release` cleanly (even in single-branch clones) and verifies `release` shares no history with `main`.
- Parses `Source: main@<prev-sha>` from the current `release` commit and previews the exact release commit message with all included commits since the previous release.

### 2. Cut the Release Locally

```bash
./scripts/release.sh 0.4.0
```

This performs:
1. Optional bump commit on `main` (skipped automatically if `package.json` is already at `0.4.0`).
2. Creates annotated tag `v0.4.0` on that `main` commit (if not already present).
3. Creates **1 single-parent snapshot commit** on `release` using `git commit-tree "${TARGET_SHA}^{tree}" -p "${PREV_RELEASE_SHA}"`.
4. Verifies `git diff "${TARGET_SHA}" release` is empty, parent count is `1`, and `release` remains unrelated to `main`.

### 3. Inspect & Push

Inspect the resulting commit and branch state:

```bash
git log -n 3 --oneline release
git show --stat release
git tag -n1 v0.4.0
```

Push `main`, the tag, and `release` (or pass `--push` to `./scripts/release.sh 0.4.0 --push` in step 2):

```bash
git push origin main
git push origin v0.4.0
git push origin release
```

Pushing `release` triggers `.github/workflows/deploy.yml` to build and deploy to GitHub Pages.

## Releasing a Specific Historical Commit on `main`

If `main` has moved past the version you want to release (for example, releasing an already-bumped commit `<sha>`):

```bash
./scripts/release.sh 0.3.1 --from <sha> --dry-run
./scripts/release.sh 0.3.1 --from <sha>
```

When `--from` is provided, the script does **not** mutate `main`; it verifies `package.json` at `<sha>` matches the target version, tags `<sha>`, and appends the snapshot commit to `release`.

## Manual Git Reference (If Running Without the Script)

If you ever need to execute the exact Git commands manually:

```bash
# 1. Ensure on clean main and bump version (skip if already bumped)
npm version 0.4.0 --no-git-tag-version
git add package.json package-lock.json
git commit -m "chore(release): bump version to 0.4.0"

# 2. Tag the main release commit (Scheme A)
TARGET=$(git rev-parse main)
git tag -a v0.4.0 "$TARGET" -m "Release v0.4.0"

# 3. Fetch latest release branch (works even in single-branch clones)
git fetch origin +refs/heads/release:refs/remotes/origin/release
PREV_REL=$(git rev-parse refs/remotes/origin/release)

# 4. Create 1 single-parent snapshot commit with exact tree of TARGET
NEW_REL=$(git commit-tree "${TARGET}^{tree}" -p "$PREV_REL" <<EOF
release: v0.4.0

Source: main@${TARGET}
EOF
)

# 5. Update local release branch and verify invariants
git branch -f release "$NEW_REL"
git diff --exit-code "$TARGET" release

# 6. Push
git push origin main v0.4.0 release
```

## Verification Checklist

Before reporting a completed release to the user, confirm:
- [ ] `git rev-list --count release` increased by exactly `1`.
- [ ] `git rev-list --parents -n 1 release` shows exactly 2 SHAs (`<new_commit> <prev_release_commit>`).
- [ ] `git diff <target_main_sha> release` is completely empty.
- [ ] Tag `vX.Y.Z` points to `<target_main_sha>` on `main`.
- [ ] GitHub Actions `Deploy to GitHub Pages` workflow on `release` succeeded.
