#!/bin/zsh
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
APP="$HERE/target/release/bundle/macos/AION.app"
[[ -x "$APP/Contents/MacOS/AION" ]] || { echo "Build it first: npm run app"; exit 1; }
INSTALLED="${AION_APP:-/Applications/AION.app}"
rsync -a --delete "$APP/" "$INSTALLED/"
mkdir -p "$HOME/.aion"
dirname "$HERE" > "$HOME/.aion/source"
echo "Installed $INSTALLED, it runs AION live from $(dirname "$HERE")"
