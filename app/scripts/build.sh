#!/usr/bin/env bash
# Build "New Tab Helper.app" end-to-end.
#   1. build the React extension (new-tab-v2/dist/)
#   2. compile the Swift menubar binary (release)
#   3. assemble the .app bundle with Resources/{extension, server}
#   4. ad-hoc codesign so LaunchServices trusts it
#
# Output: app/dist/New Tab Helper.app
# Drag that into /Applications, double-click, menubar icon appears.

set -euo pipefail

APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
REPO_DIR="$(cd "$APP_DIR/.." && pwd)"
OUT_DIR="$APP_DIR/dist"
APP_NAME="New Tab Helper"
APP_BUNDLE="$OUT_DIR/$APP_NAME.app"

say() { printf "\n\033[1;33m==>\033[0m %s\n" "$*"; }

# ---------------------------------------------------------------------------
say "building extension (new-tab-v2 → dist/)"
# ---------------------------------------------------------------------------
( cd "$REPO_DIR/new-tab-v2" && pnpm run build )

# ---------------------------------------------------------------------------
say "compiling Swift binary (release)"
# ---------------------------------------------------------------------------
( cd "$APP_DIR" && swift build -c release )

BIN_PATH="$APP_DIR/.build/release/NewTabHelper"
if [[ ! -f "$BIN_PATH" ]]; then
    echo "error: binary not found at $BIN_PATH" >&2
    exit 1
fi

# ---------------------------------------------------------------------------
say "assembling .app bundle"
# ---------------------------------------------------------------------------
rm -rf "$APP_BUNDLE"
mkdir -p "$APP_BUNDLE/Contents/MacOS"
mkdir -p "$APP_BUNDLE/Contents/Resources/server"
mkdir -p "$APP_BUNDLE/Contents/Resources/extension"

# Binary + plist
cp "$BIN_PATH" "$APP_BUNDLE/Contents/MacOS/NewTabHelper"
cp "$APP_DIR/Info.plist" "$APP_BUNDLE/Contents/Info.plist"

# Server sources — ship just what Bun needs at runtime.
# We deliberately skip node_modules/ and data.db* — Bun will install deps
# on first launch if missing (via bun.lock), and the DB is created on
# first request under ~/Library/Application Support/NewTabHelper/.
cp "$REPO_DIR/server/server.ts"                 "$APP_BUNDLE/Contents/Resources/server/"
cp "$REPO_DIR/server/pty-bridge.py"             "$APP_BUNDLE/Contents/Resources/server/"
cp "$REPO_DIR/server/package.json"              "$APP_BUNDLE/Contents/Resources/server/"
cp "$REPO_DIR/server/bun.lock"                  "$APP_BUNDLE/Contents/Resources/server/"
cp "$REPO_DIR/server/tsconfig.json"             "$APP_BUNDLE/Contents/Resources/server/"
if [[ -f "$REPO_DIR/server/.env" ]]; then
    cp "$REPO_DIR/server/.env"                  "$APP_BUNDLE/Contents/Resources/server/"
else
    cp "$REPO_DIR/server/.env.example"          "$APP_BUNDLE/Contents/Resources/server/.env"
    echo "note: .env not present; copied .env.example. Edit and set UH_TOKEN before vitals will work."
fi

# Built extension
cp -R "$REPO_DIR/new-tab-v2/dist/." "$APP_BUNDLE/Contents/Resources/extension/"

# ---------------------------------------------------------------------------
say "ad-hoc code sign"
# ---------------------------------------------------------------------------
# Ad-hoc signature (identifier '-') is sufficient for local use, and is
# required for SMAppService (launch-at-login) to accept the bundle.
codesign --force --deep --sign - "$APP_BUNDLE"

say "done"
echo "    $APP_BUNDLE"
echo ""
echo "Next:"
echo "  1. Drag '$APP_NAME.app' to /Applications."
echo "  2. Double-click to launch (menubar icon appears)."
echo "  3. Menu → 'Reveal extension in Finder' → in chrome://extensions,"
echo "     'Load unpacked', pick that folder. One-time setup."
