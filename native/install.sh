#!/bin/zsh
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
APP="$HERE/target/release/bundle/macos/AION.app"
[[ -x "$APP/Contents/MacOS/AION" ]] || { echo "Build it first: npm run app"; exit 1; }
rsync -a --delete "$APP/" /Applications/AION.app/
mkdir -p "$HOME/.aion"
dirname "$HERE" > "$HOME/.aion/source"
echo "Installed /Applications/AION.app, it runs AION live from $(dirname "$HERE")"
