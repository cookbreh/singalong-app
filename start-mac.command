#!/bin/bash
# Starts Singalong on this computer only (Mac and Linux).
cd "$(dirname "$0")/app" || exit 1
show() { [ -n "$NO_BROWSER" ] || open "$1" 2>/dev/null || xdg-open "$1" 2>/dev/null; }
PORT=8123
PAGE=$(curl -s -m 2 "http://localhost:$PORT/")
if [[ $PAGE == *"<title>Singalong</title>"* ]]; then
  if [[ $PAGE != *"$(grep -o 'name="singalong-version" content="[0-9]*"' index.html)"* ]]; then
    echo "An older Singalong is still running. Close its window, then start this one again."; exit 1
  fi
  echo "Singalong is already running."; show "http://localhost:$PORT/"; exit 0
fi
while (exec 3<>"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null; do PORT=$((PORT+1)); done
echo "Singalong is running at http://localhost:$PORT/"
echo "Keep this window open while you sing. Close it when you are done."
(sleep 1; show "http://localhost:$PORT/") &
if [ "$(uname)" = Darwin ] && ! xcode-select -p >/dev/null 2>&1; then
  exec /usr/bin/ruby -run -e httpd . -p "$PORT" -b 127.0.0.1
fi
exec python3 -m http.server "$PORT" --bind 127.0.0.1
