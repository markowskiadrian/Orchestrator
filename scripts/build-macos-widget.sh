#!/usr/bin/env bash
set -euo pipefail

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "Native WidgetKit desktop widgets are only supported on macOS." >&2
  exit 1
fi

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
PROJECT="$ROOT_DIR/macos-widget/OrchestratorWidgets.xcodeproj"
DERIVED_DATA="$ROOT_DIR/build/widget-derived"
RELEASE_APP="$ROOT_DIR/release/OrchestratorWidgets.app"
INSTALL_APP="$HOME/Applications/OrchestratorWidgets.app"
ARCH="$(uname -m)"

SIGN_IDENTITY="$(security find-identity -v -p codesigning 2>/dev/null | sed -n 's/.*"\(Apple Development:[^"]*\)".*/\1/p' | head -n 1 || true)"
if [[ -z "$SIGN_IDENTITY" ]]; then
  SIGN_IDENTITY="-"
fi

echo "Building OrchestratorWidgets.app ($ARCH)..."
xcodebuild \
  -project "$PROJECT" \
  -target OrchestratorWidgets \
  -configuration Release \
  OBJROOT="$DERIVED_DATA/Build/Intermediates" \
  SYMROOT="$DERIVED_DATA/Build/Products" \
  ARCHS="$ARCH" \
  ONLY_ACTIVE_ARCH=YES \
  CODE_SIGNING_ALLOWED=NO \
  CODE_SIGNING_REQUIRED=NO \
  build

BUILT_APP="$DERIVED_DATA/Build/Products/Release/OrchestratorWidgets.app"
if [[ ! -d "$BUILT_APP" ]]; then
  echo "Build succeeded but OrchestratorWidgets.app was not found at $BUILT_APP" >&2
  exit 1
fi

EXT_PATH="$BUILT_APP/Contents/PlugIns/OrchestratorWidgetExtension.appex"
EXT_ENT="$ROOT_DIR/macos-widget/OrchestratorWidgetExtension/OrchestratorWidgetExtension.entitlements"
APP_ENT="$ROOT_DIR/macos-widget/OrchestratorWidgetsApp/OrchestratorWidgetsApp.entitlements"

if [[ "$SIGN_IDENTITY" == "-" ]]; then
  echo "No Apple Development identity found — applying ad-hoc signature."
else
  echo "Signing with local Apple Development identity."
fi

codesign --force --sign "$SIGN_IDENTITY" --entitlements "$EXT_ENT" --options runtime --timestamp=none "$EXT_PATH"
codesign --force --sign "$SIGN_IDENTITY" --entitlements "$APP_ENT" --options runtime --timestamp=none "$BUILT_APP"

mkdir -p "$ROOT_DIR/release" "$HOME/Applications"
rm -rf "$RELEASE_APP" "$INSTALL_APP"
cp -R "$BUILT_APP" "$RELEASE_APP"
cp -R "$BUILT_APP" "$INSTALL_APP"

LSREGISTER="/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister"
if [[ -x "$LSREGISTER" ]]; then
  "$LSREGISTER" -f "$INSTALL_APP" || true
fi

pluginkit -a "$INSTALL_APP/Contents/PlugIns/OrchestratorWidgetExtension.appex" || true
echo "Checking WidgetKit extension registration:"
pluginkit -m -v -i app.orchestrator.widgets.extension || true
echo "Installed to: $INSTALL_APP"
