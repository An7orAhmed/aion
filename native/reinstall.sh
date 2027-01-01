#!/bin/zsh
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
LABEL="local.aion.reinstall"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG="$HOME/.aion/logs/reinstall.log"
INSTALLED="${AION_APP:-/Applications/AION.app}"
RUNNING="$INSTALLED/Contents/MacOS/AION"
URL="http://localhost:${AION_PORT:-9999}/api/runs"
WAIT="${AION_WAIT:-60}"
TRIES=480

is_busy() { curl -fsS -m 10 -H 'x-aion: 1' "$URL" 2>/dev/null | grep -qE '"status":"(running|starting|queued)"'; }
is_open() { pgrep -f "^$RUNNING" >/dev/null; }
forget() { rm -f "$PLIST"; }

case "${1:-}" in
  at)
    [[ "${2:-}" =~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' ]] || { echo "Time is like 04:00"; exit 1; }
    mkdir -p "${PLIST:h}" "${LOG:h}"
    HOUR=$((10#${2%:*})) MINUTE=$((10#${2#*:}))
    cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array><string>/bin/zsh</string><string>$HERE/reinstall.sh</string><string>now</string></array>
  <key>StartCalendarInterval</key>
  <dict><key>Hour</key><integer>$HOUR</integer><key>Minute</key><integer>$MINUTE</integer></dict>
  <key>StandardOutPath</key><string>$LOG</string>
  <key>StandardErrorPath</key><string>$LOG</string>
</dict>
</plist>
EOF
    plutil -lint -s "$PLIST"
    launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
    launchctl bootstrap "gui/$(id -u)" "$PLIST"
    echo "AION closes, installs and opens once at $2"
    ;;
  off)
    forget
    launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
    echo "No reinstall planned"
    ;;
  now)
    forget
    for ((turn = 0; turn < TRIES; turn++)); do is_busy || break; sleep "$WAIT"; done
    if is_busy; then echo "$(date) a chat still runs, nothing was changed"; exit 1; fi
    if is_open; then
      pkill -TERM -f "^$RUNNING"
      for ((turn = 0; turn < 60; turn++)); do is_open || break; sleep 0.5; done
      if is_open; then echo "$(date) AION did not close, nothing was changed"; exit 1; fi
    fi
    trap 'open "$INSTALLED"' EXIT
    "$HERE/install.sh"
    echo "$(date) done"
    ;;
  *) echo "Use: reinstall.sh now | at 04:00 | off"; exit 1 ;;
esac
