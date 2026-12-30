#!/bin/zsh
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
APP="$HERE/../target/desktop/AION Bot.app"
PLACE="$HOME/Applications/AION Bot.app"
IDENTITY="$(security find-identity -v -p codesigning | awk '/Apple Development|Developer ID Application/ { print $2; exit }')"
[[ -n "$IDENTITY" ]] || { echo "No signing certificate found. Add one in Xcode, Settings, Accounts"; exit 1; }

mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources" "$PLACE"
cp "$HERE/Info.plist" "$APP/Contents/Info.plist"
cp "$HERE/../app/icons/icon.icns" "$APP/Contents/Resources/icon.icns"
swiftc -O "$HERE"/*.swift -o "$APP/Contents/MacOS/aion-desktop"
codesign --force --timestamp=none --options runtime --entitlements "$HERE/Entitlements.plist" --sign "$IDENTITY" "$APP"
codesign --verify --strict "$APP"
rm -rf "$HOME/Applications/AION Desktop.app"
rsync -a --delete "$APP/" "$PLACE/"
echo "Installed $PLACE"
