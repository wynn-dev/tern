set -euo pipefail

app=$1
widget="$app/PlugIns/TernWidgetsExtension.appex"
group="group.$TERN_BUNDLE_ID.widgets"
metadata=$(mktemp)
trap 'rm -f "$metadata"' EXIT

check() {
  local actual
  actual=$(/usr/libexec/PlistBuddy -c "Print :$2" "$1")
  if [[ "$actual" != "$3" ]]; then
    echo "::error::$1: expected $2 to be $3, got $actual"
    exit 1
  fi
}

prepare() {
  local bundle=$1 id=$2 target=$3
  check "$bundle/Info.plist" CFBundleIdentifier "$id"
  check "$bundle/Info.plist" CFBundleVersion "$TERN_BUILD_NUMBER"
  check "$bundle/Info.plist" TernWidgetGroup "$group"
  codesign --force --sign - --entitlements "ios/$target/$target.entitlements" "$bundle"
  codesign --display --entitlements - --xml "$bundle" > "$metadata"
  check "$metadata" com.apple.security.application-groups:0 "$group"
}

check "$widget/Info.plist" NSExtension:NSExtensionPointIdentifier com.apple.widgetkit-extension
check "$widget/Info.plist" CFBundleShortVersionString "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$app/Info.plist")"
for framework in "$app"/Frameworks/*.framework; do
  if [[ -d "$framework" ]]; then codesign --force --sign - "$framework"; fi
done
prepare "$widget" "$TERN_BUNDLE_ID.widgets" TernWidgetsExtension
prepare "$app" "$TERN_BUNDLE_ID" Tern
codesign --verify --deep --strict "$app"
