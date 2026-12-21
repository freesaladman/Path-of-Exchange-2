#!/bin/sh
# Installs or updates Path of Exchange 2 on macOS from the latest GitHub release.
#   curl -fsSL https://raw.githubusercontent.com/freesaladman/Path-of-Exchange-2/main/scripts/install.sh | sh
# POEX_VERSION (e.g. v0.1.0) picks a release. POEX_APP_DIR (default /Applications, or
# ~/Applications when that is not writable) picks where the app goes.
set -eu

REPO="freesaladman/Path-of-Exchange-2"
APP_NAME="Path of Exchange 2"

fail() {
    echo "poex install: $*" >&2
    exit 1
}

[ "$(uname -s)" = "Darwin" ] || fail "this script installs the macOS app; on Windows use install.ps1"

if [ -n "${POEX_VERSION:-}" ]; then
    api="https://api.github.com/repos/$REPO/releases/tags/$POEX_VERSION"
else
    api="https://api.github.com/repos/$REPO/releases/latest"
fi
json=$(curl -fsSL "$api") || fail "could not read the release from GitHub"
tag=$(printf '%s\n' "$json" | sed -n 's/^ *"tag_name": *"\([^"]*\)".*/\1/p' | head -n 1)
# One universal build runs on both Apple Silicon and Intel.
url=$(printf '%s\n' "$json" | sed -n 's/^ *"browser_download_url": *"\([^"]*\.app\.tar\.gz\)".*/\1/p' | head -n 1)
[ -n "$url" ] || fail "release $tag has no macOS app"

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

echo "Downloading $APP_NAME $tag..."
curl -fsSL -o "$tmp/app.tar.gz" "$url" || fail "download failed: $url"
curl -fsSL -o "$tmp/app.tar.gz.sha256" "$url.sha256" || fail "download failed: $url.sha256"
expected=$(awk '{ print $1; exit }' "$tmp/app.tar.gz.sha256")
actual=$(shasum -a 256 "$tmp/app.tar.gz" | awk '{ print $1 }')
[ "$expected" = "$actual" ] || fail "checksum mismatch for $url"

tar -xzf "$tmp/app.tar.gz" -C "$tmp"
[ -d "$tmp/$APP_NAME.app" ] || fail "the archive has no $APP_NAME.app"

app_dir="${POEX_APP_DIR:-/Applications}"
if [ -z "${POEX_APP_DIR:-}" ] && [ ! -w "$app_dir" ]; then
    app_dir="$HOME/Applications"
fi
mkdir -p "$app_dir"
app="$app_dir/$APP_NAME.app"

# Quit a running copy before replacing it. Your data folder is kept.
osascript -e "quit app \"$APP_NAME\"" >/dev/null 2>&1 && sleep 1 || true
pkill -x path-of-exchange-2 >/dev/null 2>&1 || true
rm -rf "$app"
mv "$tmp/$APP_NAME.app" "$app"
# Unsigned build: drop the quarantine flag so Gatekeeper doesn't block the first launch.
xattr -dr com.apple.quarantine "$app" 2>/dev/null || true

echo "Installed $app ($tag)"
open "$app"
