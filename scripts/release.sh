#!/usr/bin/env bash
set -e

# Usage:
#   ./scripts/release.sh [patch|minor|major] [--local]
#
# Without --local: tags and pushes — GitLab CI/CD builds and releases.
# With    --local: builds locally, uploads artifacts, creates release via API.

# ── Parse args ────────────────────────────────────────────────────────────────
BUMP="patch"
LOCAL=false

for arg in "$@"; do
  case $arg in
    --local) LOCAL=true ;;
    patch|minor|major) BUMP=$arg ;;
    *) echo "Usage: $0 [patch|minor|major] [--local]"; exit 1 ;;
  esac
done

# ── Version bump ──────────────────────────────────────────────────────────────
LAST=$(git tag --sort=-v:refname | grep -E '^v[0-9]+\.[0-9]+\.[0-9]+$' | head -1)
LAST=${LAST:-v0.0.0}
IFS='.' read -r MAJOR MINOR PATCH <<< "${LAST#v}"

case $BUMP in
  major) MAJOR=$((MAJOR + 1)); MINOR=0; PATCH=0 ;;
  minor) MINOR=$((MINOR + 1)); PATCH=0 ;;
  patch) PATCH=$((PATCH + 1)) ;;
esac

NEW="v${MAJOR}.${MINOR}.${PATCH}"
SEMVER="${MAJOR}.${MINOR}.${PATCH}"
echo "Last tag : $LAST"
echo "New tag  : $NEW"
echo ""

read -p "Confirm release $NEW? [y/N] " CONFIRM
[[ "$CONFIRM" =~ ^[Yy]$ ]] || { echo "Aborted."; exit 0; }

# ── Sync package.json version to match the release tag ────────────────────────
sed -i "s/\"version\": \".*\"/\"version\": \"${SEMVER}\"/" package.json
echo "Updated package.json → $SEMVER"

# ── Commit & push ─────────────────────────────────────────────────────────────
git add -A
git diff --cached --quiet || git commit -m "release $NEW"

# Push branch with ci.skip — version bump should never trigger backend/admin deploy
git push origin main -o ci.skip

if $LOCAL; then
  # Skip CI on tag too — building locally
  git tag "$NEW"
  git push origin "$NEW" -o ci.skip
else
  # Push tag normally — triggers electron build pipeline only (tag rules, not branch rules)
  git tag "$NEW"
  git push origin "$NEW"
  echo ""
  echo "Released $NEW — pipeline triggered."
  exit 0
fi

if ! command -v glab &>/dev/null; then
  echo "Error: glab CLI not found. Install it from https://gitlab.com/gitlab-org/cli"
  exit 1
fi

echo ""
echo "Building Linux + Windows..."
npm run build:release

APPIMAGE=$(ls dist/*.AppImage 2>/dev/null | head -1)
DEB=$(ls dist/*.deb           2>/dev/null | head -1)
EXE=$(ls dist/*.exe           2>/dev/null | head -1)

if [ -z "$APPIMAGE" ] && [ -z "$DEB" ] && [ -z "$EXE" ]; then
  echo "Error: no build artifacts found in dist/"
  exit 1
fi

F_APPIMAGE="replydude-${NEW}.AppImage"
F_DEB="replydude-${NEW}.deb"
F_EXE="replydude-${NEW}-setup.exe"

export GITLAB_HOST=gitlab.com
GLAB="glab --repo myreplyguy/monorepo"
GITLAB_PROJECT="myreplyguy%2Fmonorepo"

# Upload to generic packages registry via glab api (handles auth/token refresh automatically)
upload_package() {
  local file="$1" name="$2"
  [ -z "$file" ] && return
  echo "Uploading $name..."
  glab api --method PUT "projects/$GITLAB_PROJECT/packages/generic/replydude/$NEW/$name" \
    --input "$file" > /dev/null
}

add_link() {
  local name="$1"
  [ -z "$name" ] && return
  local url="https://gitlab.com/api/v4/projects/$GITLAB_PROJECT/packages/generic/replydude/$NEW/$name"
  glab api --method POST "projects/$GITLAB_PROJECT/releases/$NEW/assets/links" \
    -f name="$name" -f url="$url" -f link_type="package" > /dev/null
}

echo "Creating release $NEW..."
$GLAB release create "$NEW" \
  --name "ReplyDude $NEW" \
  --notes "## ReplyDude $NEW"

[ -n "$APPIMAGE" ] && upload_package "$APPIMAGE" "$F_APPIMAGE"
[ -n "$DEB" ]      && upload_package "$DEB"      "$F_DEB"
[ -n "$EXE" ]      && upload_package "$EXE"      "$F_EXE"

[ -n "$APPIMAGE" ] && add_link "$F_APPIMAGE"
[ -n "$DEB" ]      && add_link "$F_DEB"
[ -n "$EXE" ]      && add_link "$F_EXE"

echo ""
echo "Released $NEW ✓"
