#!/bin/zsh
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
TRIPLE="$(rustc -vV | sed -n 's/^host: //p')"
NODE_VERSION="v26.15.1"
[[ "$TRIPLE" == aarch64-* ]] && ARCH=arm64 || ARCH=x64
NAME="node-$NODE_VERSION-darwin-$ARCH"
CACHE="$HERE/target/node"
BIN="$HERE/app/bin"
SITE="https://nodejs.org/dist/$NODE_VERSION"

mkdir -p "$CACHE" "$BIN"
if [[ ! -x "$CACHE/$NAME/bin/node" ]]; then
  curl -fsSL "$SITE/$NAME.tar.gz" -o "$CACHE/$NAME.tar.gz"
  curl -fsSL "$SITE/SHASUMS256.txt" -o "$CACHE/sums.txt"
  (cd "$CACHE" && grep " $NAME.tar.gz\$" sums.txt | shasum -a 256 -c -)
  tar -xzf "$CACHE/$NAME.tar.gz" -C "$CACHE" "$NAME/bin/node"
fi
cargo build --release --manifest-path "$HERE/Cargo.toml" -p aion-render
"$HERE/mac/build.sh"
cp "$CACHE/$NAME/bin/node" "$BIN/node-$TRIPLE"
cp "$HERE/target/release/aion-render" "$BIN/aion-render-$TRIPLE"
cp "$HERE/target/release/aion-mac" "$BIN/aion-mac-$TRIPLE"
cd "$HERE/app"
npx --yes @tauri-apps/cli@2.13.1 build --bundles app
echo "$HERE/target/release/bundle/macos/AION.app"
