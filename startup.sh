#!/bin/sh
set -eu
# Stay inside the folder that holds this script (the project root), wherever the
# workspace is mounted — /workspace on the App Builder host, a chat folder here.
cd "$(dirname "$0")"
node scripts/preview.mjs stop || true
if curl -sf -o /dev/null --max-time 2 http://127.0.0.1:8080/; then
  exit 0
fi
npm run dev >>/tmp/app-startup.log 2>&1 &
# DooV2
