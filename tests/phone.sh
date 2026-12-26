#!/bin/bash
# 概要: 疑似スマホの試験(tests/phone.mjs)。先に ./start.sh を動かしておく。本物のスマホがつながっていると、そのスマホは外れる
set -euo pipefail; cd "$(dirname "$0")/.."; mkdir -p tests/out; . ./.env
printf 'FROM mcr.microsoft.com/playwright:v1.64.1-noble\nWORKDIR /t\nRUN npm init -y >/dev/null && npm i playwright@1.64.1 >/dev/null 2>&1\n' | docker build -q -t phone-camera-rtsp-pw - >/dev/null
[ -e tests/out/fake.mjpeg ] || docker run --rm -v "$PWD:/w" --entrypoint python phone-camera-rtsp-ocr -c '
import cv2
c = cv2.VideoCapture("/w/examples/ocr/demo.mp4"); o = open("/w/tests/out/fake.mjpeg", "wb")
while True:
    ok, f = c.read()
    if not ok: break
    o.write(cv2.imencode(".jpg", f, [cv2.IMWRITE_JPEG_QUALITY, 90])[1].tobytes())'
HOST_=$(sed -n 1p .local/hosts)
docker run --rm --network "container:$(docker compose ps -q ocr)" -v "$PWD/tests/${1:-phone}.mjs:/t/phone.mjs:ro" -v "$PWD/tests/out:/out" phone-camera-rtsp-pw \
  sh -c "echo '$HOST_IP $HOST_' >> /etc/hosts && node phone.mjs"
