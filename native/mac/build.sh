#!/bin/zsh
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
OUT="$HERE/../target/release"
[[ "$(uname -m)" == arm64 ]] && ARCH=arm64 || ARCH=x86_64

mkdir -p "$OUT"
swiftc -O -warnings-as-errors -target "$ARCH-apple-macosx13.3" "$HERE"/*.swift -o "$OUT/aion-mac"
