#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat <<'EOF'
Usage:
  ./scripts/release.sh <version> [options]

Arguments:
  <version>         SemVer version to release, e.g. 0.4.0 (leading "v" is stripped)

Options:
  --from <ref>      Release a specific commit/ref on main (default: main HEAD).
                    When set, main is not modified and package.json at <ref> must
                    already equal <version>.
  --dry-run         Run checks and print the planned release commit without
                    modifying files, commits, tags, or branches.
  --push            Push main (if updated), tag v<version>, and release to origin.
  --skip-checks     Skip `npm run lint`, `npm run deadcode`, `npm run typecheck`, `npm test`, and `npm run build`.
  -h, --help        Show this help message.

Examples:
  ./scripts/release.sh 0.4.0 --dry-run
  ./scripts/release.sh 0.4.0
  ./scripts/release.sh 0.4.0 --push
  ./scripts/release.sh 0.3.1 --from a0cc71a --push
EOF
}

if [[ $# -lt 1 ]]; then
  usage >&2
  exit 1
fi

RAW_VERSION=""
FROM_REF=""
DRY_RUN=false
DO_PUSH=false
SKIP_CHECKS=false

while [[ $# -gt 0 ]]; do
  case "$1" in
    -h|--help)
      usage
      exit 0
      ;;
    --from)
      if [[ $# -lt 2 ]]; then
        echo "Error: --from requires a ref argument" >&2
        exit 1
      fi
      FROM_REF="$2"
      shift 2
      ;;
    --dry-run)
      DRY_RUN=true
      shift
      ;;
    --push)
      DO_PUSH=true
      shift
      ;;
    --skip-checks)
      SKIP_CHECKS=true
      shift
      ;;
    -*)
      echo "Error: Unknown option '$1'" >&2
      usage >&2
      exit 1
      ;;
    *)
      if [[ -n "$RAW_VERSION" ]]; then
        echo "Error: Unexpected extra argument '$1'" >&2
        usage >&2
        exit 1
      fi
      RAW_VERSION="$1"
      shift
      ;;
  esac
done

if [[ -z "$RAW_VERSION" ]]; then
  echo "Error: <version> is required" >&2
  usage >&2
  exit 1
fi

# Strip optional leading 'v' and validate SemVer
VERSION="${RAW_VERSION#v}"
if [[ ! "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]]; then
  echo "Error: Invalid SemVer version '$RAW_VERSION' (expected e.g. 0.4.0)" >&2
  exit 1
fi
TAG="v${VERSION}"

# Always run from repository root
REPO_ROOT=$(git rev-parse --show-toplevel)
cd "$REPO_ROOT"

# Require clean working tree
if [[ -n "$(git status --porcelain)" ]]; then
  echo "Error: Working tree is not clean. Commit or stash your changes first." >&2
  git status -sb >&2
  exit 1
fi

# Ensure we are on main when cutting from main HEAD
CURRENT_BRANCH=$(git symbolic-ref --quiet --short HEAD || true)
if [[ -z "$FROM_REF" && "$CURRENT_BRANCH" != "main" ]]; then
  echo "Error: Current branch is '${CURRENT_BRANCH:-DETACHED}'. Switch to 'main' or pass --from <ref>." >&2
  exit 1
fi

# Sync remote main & release branches (works even in single-branch clones)
if [[ -z "$FROM_REF" ]]; then
  echo "==> Fetching origin/main..."
  if git ls-remote --exit-code --heads origin main >/dev/null 2>&1; then
    git fetch origin +refs/heads/main:refs/remotes/origin/main >/dev/null
    if ! git merge-base --is-ancestor refs/remotes/origin/main main; then
      echo "Error: Local 'main' has diverged from or is behind 'origin/main'. Pull/rebase 'main' first." >&2
      exit 1
    fi
  fi
fi

echo "==> Fetching origin/release..."
HAS_REMOTE_RELEASE=false
if git ls-remote --exit-code --heads origin release >/dev/null 2>&1; then
  git fetch origin +refs/heads/release:refs/remotes/origin/release >/dev/null
  HAS_REMOTE_RELEASE=true
fi

PREV_RELEASE_SHA=""
if [[ "$HAS_REMOTE_RELEASE" == true ]]; then
  REMOTE_RELEASE_SHA=$(git rev-parse refs/remotes/origin/release)
  if git show-ref --verify --quiet refs/heads/release; then
    LOCAL_RELEASE_SHA=$(git rev-parse refs/heads/release)
    if [[ "$LOCAL_RELEASE_SHA" != "$REMOTE_RELEASE_SHA" ]]; then
      echo "Error: Local 'release' ($LOCAL_RELEASE_SHA) differs from 'origin/release' ($REMOTE_RELEASE_SHA)." >&2
      echo "Sync it first with: git branch -f release origin/release" >&2
      exit 1
    fi
  fi
  PREV_RELEASE_SHA="$REMOTE_RELEASE_SHA"
elif git show-ref --verify --quiet refs/heads/release; then
  PREV_RELEASE_SHA=$(git rev-parse refs/heads/release)
fi

# Determine target commit & whether a version bump on main is needed
NEED_BUMP=false
if [[ -n "$FROM_REF" ]]; then
  TARGET_SHA=$(git rev-parse "${FROM_REF}^{commit}")
  if ! git merge-base --is-ancestor "$TARGET_SHA" main; then
    echo "Error: --from ref '$FROM_REF' ($TARGET_SHA) is not an ancestor of 'main'." >&2
    exit 1
  fi
  PKG_VERSION=$(git show "${TARGET_SHA}:package.json" | node -e "const d = JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(d.version || '');")
  if [[ "$PKG_VERSION" != "$VERSION" ]]; then
    echo "Error: package.json at ${FROM_REF} has version '${PKG_VERSION}', expected '${VERSION}'." >&2
    exit 1
  fi
else
  PKG_VERSION=$(node -e "const d = require('./package.json'); console.log(d.version || '');")
  if [[ "$PKG_VERSION" != "$VERSION" ]]; then
    NEED_BUMP=true
  fi
  TARGET_SHA=$(git rev-parse main)
fi

# Verify existing release branch is truly independent of main
if [[ -n "$PREV_RELEASE_SHA" ]]; then
  if git merge-base "$PREV_RELEASE_SHA" "$TARGET_SHA" >/dev/null 2>&1; then
    echo "Error: 'release' ($PREV_RELEASE_SHA) shares git history with 'main' ($TARGET_SHA)." >&2
    echo "Refusing to continue; fix the release branch into an orphan snapshot branch first." >&2
    exit 1
  fi
fi

# Validate tag state before making any mutations
NEED_TAG=true
if git show-ref --verify --quiet "refs/tags/${TAG}"; then
  TAG_TARGET=$(git rev-parse "${TAG}^{commit}")
  if [[ "$NEED_BUMP" == true ]]; then
    echo "Error: Tag '${TAG}' already exists (pointing to ${TAG_TARGET}), but package.json still needs a bump." >&2
    exit 1
  fi
  if [[ "$TAG_TARGET" != "$TARGET_SHA" ]]; then
    echo "Error: Tag '${TAG}' already exists and points to ${TAG_TARGET}, not ${TARGET_SHA}." >&2
    exit 1
  fi
  NEED_TAG=false
fi

# Parse previous main source SHA from release HEAD commit message (if present)
PREV_SOURCE_SHA=""
if [[ -n "$PREV_RELEASE_SHA" ]]; then
  PREV_SOURCE_SHA=$(git show -s --format=%B "$PREV_RELEASE_SHA" | sed -n 's/^Source: main@\([0-9a-f]\{7,\}\)$/\1/p' | head -n 1 || true)
  if [[ -n "$PREV_SOURCE_SHA" ]] && ! git cat-file -e "${PREV_SOURCE_SHA}^{commit}" 2>/dev/null; then
    PREV_SOURCE_SHA=""
  fi
fi

# Prevent duplicate empty release when no bump is happening
if [[ "$NEED_BUMP" == false && -n "$PREV_RELEASE_SHA" ]]; then
  if git diff --quiet "$PREV_RELEASE_SHA" "$TARGET_SHA"; then
    echo "Error: File tree at ${TARGET_SHA} is identical to current 'release' (${PREV_RELEASE_SHA}). Nothing to release." >&2
    exit 1
  fi
fi

run_verification_suite() {
  echo "==> Running lint, dead-code, typecheck, tests, and production build..."
  npm run lint
  npm run deadcode
  npm run typecheck
  npm test
  npm run build
}

# Run verification checks
if [[ "$SKIP_CHECKS" == false ]]; then
  if [[ -n "$FROM_REF" && "$TARGET_SHA" != "$(git rev-parse HEAD)" ]]; then
    echo "==> Verifying historical --from commit ${TARGET_SHA:0:7} in temporary detached worktree..."
    TMP_VERIFY_WT=$(mktemp -d "${TMPDIR:-/tmp}/tmo-release-verify.XXXXXX")
    cleanup_verify_wt() {
      git worktree remove --force "$TMP_VERIFY_WT" >/dev/null 2>&1 || rm -rf "$TMP_VERIFY_WT"
    }
    trap cleanup_verify_wt EXIT
    git worktree add --detach "$TMP_VERIFY_WT" "$TARGET_SHA" >/dev/null
    if [[ -d "$REPO_ROOT/node_modules" && ! -e "$TMP_VERIFY_WT/node_modules" ]]; then
      ln -s "$REPO_ROOT/node_modules" "$TMP_VERIFY_WT/node_modules"
    fi
    (
      cd "$TMP_VERIFY_WT"
      if [[ ! -e node_modules ]]; then
        npm ci
      fi
      run_verification_suite
    )
    cleanup_verify_wt
    trap - EXIT
  elif [[ "$DRY_RUN" == true || "$NEED_BUMP" == false ]]; then
    run_verification_suite
  else
    echo "==> Running pre-bump lint, dead-code, and typecheck..."
    npm run lint
    npm run deadcode
    npm run typecheck
  fi
fi

# Helper to build the release commit message
build_release_message() {
  local target_sha="$1"
  local range_label=""
  local commit_lines=""

  if [[ -n "$PREV_SOURCE_SHA" ]] && git merge-base --is-ancestor "$PREV_SOURCE_SHA" "$target_sha"; then
    range_label="${PREV_SOURCE_SHA:0:7}..${target_sha:0:7}"
    commit_lines=$(git log --reverse --format="- %h %s" "${PREV_SOURCE_SHA}..${target_sha}")
  else
    commit_lines=$(git log --reverse --format="- %h %s" "$target_sha")
  fi

  echo "release: ${TAG}"
  echo ""
  echo "Source: main@${target_sha}"
  echo ""
  if [[ -n "$range_label" ]]; then
    echo "Included commits (${range_label}):"
  else
    echo "Included commits:"
  fi
  if [[ -n "$commit_lines" ]]; then
    echo "$commit_lines"
  else
    echo "- (version snapshot)"
  fi
}

if [[ "$DRY_RUN" == true ]]; then
  echo ""
  echo "=== DRY RUN SUMMARY ==="
  echo "Version:          ${VERSION} (tag: ${TAG})"
  echo "Source branch:    main (bump needed: ${NEED_BUMP})"
  echo "Create tag:       ${NEED_TAG}"
  echo "Prev release SHA: ${PREV_RELEASE_SHA:-<none (initial orphan commit)>}"
  echo "Prev main source: ${PREV_SOURCE_SHA:-<unknown>}"
  echo "Push to origin:   ${DO_PUSH}"
  echo ""
  echo "--- Planned release commit message ---"
  if [[ "$NEED_BUMP" == true ]]; then
    echo "release: ${TAG}"
    echo ""
    echo "Source: main@<new-bump-commit-sha>"
    echo ""
    if [[ -n "$PREV_SOURCE_SHA" ]]; then
      echo "Included commits (${PREV_SOURCE_SHA:0:7}..<new-bump-sha>):"
      git log --reverse --format="- %h %s" "${PREV_SOURCE_SHA}..${TARGET_SHA}"
    else
      echo "Included commits:"
      git log --reverse --format="- %h %s" "$TARGET_SHA"
    fi
    echo "- <new> chore(release): bump version to ${VERSION}"
  else
    build_release_message "$TARGET_SHA"
  fi
  echo "--------------------------------------"
  exit 0
fi

# Step 1: Bump version on main if needed
BUMPED_MAIN=false
if [[ "$NEED_BUMP" == true ]]; then
  echo "==> Bumping version in package.json & package-lock.json to ${VERSION}..."
  npm version "$VERSION" --no-git-tag-version >/dev/null
  if [[ "$SKIP_CHECKS" == false ]]; then
    echo "==> Running tests and production build against bumped version ${VERSION}..."
    if ! (npm test && npm run build); then
      echo "Error: Verification failed on bumped version ${VERSION}; restoring package.json & package-lock.json." >&2
      git checkout -- package.json package-lock.json
      exit 1
    fi
  fi
  git add package.json package-lock.json
  git commit -m "chore(release): bump version to ${VERSION}"
  TARGET_SHA=$(git rev-parse main)
  BUMPED_MAIN=true
fi

# Step 2: Create annotated tag on main (Scheme A)
if [[ "$NEED_TAG" == true ]]; then
  echo "==> Creating annotated tag ${TAG} on main@${TARGET_SHA:0:7}..."
  git tag -a "$TAG" "$TARGET_SHA" -m "Release ${TAG}"
else
  echo "==> Reusing existing tag ${TAG} on main@${TARGET_SHA:0:7}."
fi

# Step 3: Create single-parent snapshot commit on release branch
echo "==> Creating snapshot commit on 'release' branch..."
RELEASE_MSG=$(build_release_message "$TARGET_SHA")
if [[ -n "$PREV_RELEASE_SHA" ]]; then
  NEW_RELEASE_SHA=$(printf '%s\n' "$RELEASE_MSG" | git commit-tree "${TARGET_SHA}^{tree}" -p "$PREV_RELEASE_SHA")
else
  NEW_RELEASE_SHA=$(printf '%s\n' "$RELEASE_MSG" | git commit-tree "${TARGET_SHA}^{tree}")
fi

# Step 4: Verify invariants before moving the release branch ref
git diff --exit-code "$TARGET_SHA" "$NEW_RELEASE_SHA"

PARENT_COUNT=$(git rev-list --parents -n 1 "$NEW_RELEASE_SHA" | awk '{print NF - 1}')
if [[ -n "$PREV_RELEASE_SHA" && "$PARENT_COUNT" -ne 1 ]]; then
  echo "Error: Expected exactly 1 parent on new release commit, got ${PARENT_COUNT}." >&2
  exit 1
fi
if git merge-base "$NEW_RELEASE_SHA" "$TARGET_SHA" >/dev/null 2>&1; then
  echo "Error: Invariant violation — new release commit shares ancestry with main!" >&2
  exit 1
fi

git branch -f release "$NEW_RELEASE_SHA"

echo ""
echo "=== Release ${TAG} ready locally ==="
echo "main commit:    ${TARGET_SHA:0:7} (tag: ${TAG})"
echo "release commit: ${NEW_RELEASE_SHA:0:7} (total release commits: $(git rev-list --count release))"
echo ""
git show --stat "$NEW_RELEASE_SHA"

MAIN_NEEDS_PUSH=false
if [[ -z "$FROM_REF" ]]; then
  if git show-ref --verify --quiet refs/remotes/origin/main; then
    if [[ "$(git rev-list --count origin/main..main)" -gt 0 ]]; then
      MAIN_NEEDS_PUSH=true
    fi
  elif [[ "$BUMPED_MAIN" == true ]]; then
    MAIN_NEEDS_PUSH=true
  fi
fi

if [[ "$DO_PUSH" == true ]]; then
  echo ""
  echo "==> Pushing to origin..."
  if [[ "$MAIN_NEEDS_PUSH" == true ]]; then
    git push origin main
  fi
  git push origin "$TAG"
  git push origin release
  echo "==> Done! GitHub Pages deployment triggered on 'release'."
else
  echo ""
  echo "Not pushed yet. Review above, then run:"
  if [[ "$MAIN_NEEDS_PUSH" == true ]]; then
    echo "  git push origin main ${TAG} release"
  else
    echo "  git push origin ${TAG} release"
  fi
fi
