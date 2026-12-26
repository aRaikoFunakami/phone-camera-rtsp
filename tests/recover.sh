#!/bin/bash
# 概要: 接続が切れても自力で戻るかの試験(tests/recover.mjs)。先に ./start.sh を動かしておく。本物のスマホがつながっていると、そのスマホは外れる
set -euo pipefail; cd "$(dirname "$0")/.."; mkdir -p tests/out; rm -f tests/out/step
tests/phone.sh recover & P=$!
step() { until [ "$(cat tests/out/step 2>/dev/null)" = "$1" ]; do kill -0 $P 2>/dev/null || { wait $P; exit 1; }; sleep .3; done; }
step 1; docker compose restart -t 1 camera mediamtx 2>/dev/null
step 2; docker compose stop -t 1 camera 2>/dev/null; docker compose restart -t 1 mediamtx 2>/dev/null; sleep 8; docker compose start camera 2>/dev/null
wait $P
