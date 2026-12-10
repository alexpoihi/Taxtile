#!/bin/bash
# Taxtile — double-click this file to open the app at http://localhost:5400
#
# The server only listens on this machine (127.0.0.1), so nothing is exposed
# to your network. Closing this Terminal window stops the app.

cd "$(dirname "$0")" || exit 1

PORT=5400
URL="http://localhost:$PORT/"

running() { lsof -nP -iTCP:"$PORT" -sTCP:LISTEN >/dev/null 2>&1; }

# Already running from an earlier double-click? Just open it again.
if running; then
  echo "Taxtile is already running — opening it in your browser."
  open "$URL"
  exit 0
fi

if ! command -v python3 >/dev/null 2>&1; then
  echo "Python 3 is needed to run Taxtile but was not found."
  echo "Install Apple's command line tools with:  xcode-select --install"
  echo
  read -r -p "Press Return to close."
  exit 1
fi

python3 -m http.server "$PORT" --bind 127.0.0.1 >/dev/null 2>&1 &
SERVER=$!
trap 'kill "$SERVER" 2>/dev/null' EXIT

# Wait for the server to come up before opening the browser.
for _ in $(seq 1 40); do
  running && break
  sleep 0.1
done

if ! running; then
  echo "Could not start Taxtile on port $PORT."
  echo "Something else may be using that port."
  echo
  read -r -p "Press Return to close."
  exit 1
fi

open "$URL"

echo
echo "  Taxtile is running at $URL"
echo
echo "  Leave this window open while you use it."
echo "  Close this window — or press Control-C — to stop."
echo

wait "$SERVER"
