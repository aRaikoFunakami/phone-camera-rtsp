#!/bin/bash
# 概要: 映像が来ている間に、RTSP の口を確かめる。Mac から読める、パスワードなしでは読めない、LAN 側には開いていない
set -euo pipefail; cd "$(dirname "$0")/.."; . ./.env
probe() { ffprobe -v error -rtsp_transport tcp -timeout 4000000 -select_streams v -show_entries stream=codec_name,width,height -of csv=p=0 "$1" 2>&1 | head -1; }
A=$(probe "rtsp://reader:$READER_PASS@127.0.0.1:8654/phone"); B=$(probe "rtsp://127.0.0.1:8654/phone" || true)
echo "Mac から: $A"; echo "パスワードなし: ${B##*: }"
[[ $A == h264,* ]] && [[ $B != h264* ]]
! nc -z -G 2 "$HOST_IP" 8654 2>/dev/null && echo "LAN 側: 閉じている"
for p in 8080 8892; do ! nc -z -G 2 "$HOST_IP" $p 2>/dev/null && echo "LAN 側 $p: 閉じている"; done
