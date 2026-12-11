#!/bin/zsh
# Starts Hummingbird on this computer and opens it in the browser (the desktop "허밍버드" app runs this).
# The app (http://localhost:3010) and the photo recognition server (127.0.0.1:8001) are started only if not
# already running, so pressing the icon twice opens the browser without starting anything twice.
# Logs: ~/Library/Logs/Hummingbird/. Stop: scripts/launch-local.sh stop
set -u
ROOT="${0:A:h:h}"
LOGS="$HOME/Library/Logs/Hummingbird"
URL="http://localhost:3010"
export PATH="$HOME/.hermes/node/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:$PATH"
mkdir -p "$LOGS"
cd "$ROOT" || exit 1

listening() { lsof -nP -iTCP:"$1" -sTCP:LISTEN >/dev/null 2>&1; }

if [[ "${1:-}" == "stop" ]]; then
  for port in 3010 8001; do
    pids=$(lsof -nP -t -iTCP:"$port" -sTCP:LISTEN 2>/dev/null)
    [[ -n "$pids" ]] && kill $pids
  done
  exit 0
fi

if ! listening 8001 && [[ -x .venv-omr/bin/python ]]; then
  nohup .venv-omr/bin/python -m omr.dev_server >"$LOGS/omr.log" 2>&1 &
fi
if ! listening 3010; then
  OMR_DEV_URL=http://127.0.0.1:8001 nohup npm run dev >"$LOGS/app.log" 2>&1 &
fi
# Wait for the app to answer (first start compiles for a few seconds), then open it.
for _ in {1..90}; do
  curl -s -o /dev/null "$URL" && break
  sleep 1
done
open "$URL"
