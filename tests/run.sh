#!/bin/bash
# 概要: 自動テストをまとめて実行する。専用の環境で動くので、./start.sh で使っている途中でも試せる。
#   tests/run.sh              全部
#   tests/run.sh unit api     選んだものだけ
#   ONLY=iphone tests/run.sh phone     phone のうち iphone.test.mjs だけ
#   SLOT=1 tests/run.sh recover        別の環境(0〜4)で動かす。番号を変えれば、同時に 2 つ走らせられる
# 種類:
#   unit     鍵と一覧の単体テスト、開いているポート(数秒)
#   api      camera と ocr の受け口
#   demo     同梱の動画の 12 行がすべて読めるか(約 40 秒)
#   phone    疑似カメラのスマホで、QR コードから文字が出るまで
#   qr       phone が撮った画面写真の QR コードを、読み取り用の別のライブラリで読む
#   recover  途中で止まっても自動で戻るか
set -euo pipefail
cd "$(dirname "$0")/.."
OUT=$PWD/tests/out
export SLOT=${SLOT:-0}
COMPOSE=(docker compose -p "phone-camera-rtsp-test$SLOT" -f tests/compose.yml)
PLAYWRIGHT=1.66.1

# --- 準備 ---

make_certificates() {
  mkdir -p "$OUT/certs"
  [ -s "$OUT/certs/server.crt" ] && openssl x509 -in "$OUT/certs/server.crt" -noout -checkend 86400 >/dev/null && return
  ( cd "$OUT/certs"
    openssl req -x509 -newkey rsa:2048 -nodes -days 30 -keyout ca.key -out ca.crt -subj "/CN=Test" \
      -addext "basicConstraints=critical,CA:TRUE" -addext "keyUsage=critical,keyCertSign" \
      -addext "subjectKeyIdentifier=hash"
    openssl req -newkey rsa:2048 -nodes -keyout server.key -out server.csr -subj "/CN=phone-camera.test"
    # authorityKeyIdentifier がないと、Python 3.13 以降が証明書を断る
    printf '%s\n' subjectAltName=DNS:phone-camera.test extendedKeyUsage=serverAuth \
      basicConstraints=CA:FALSE authorityKeyIdentifier=keyid > server.ext
    openssl x509 -req -in server.csr -CA ca.crt -CAkey ca.key -days 30 -sha256 \
      -set_serial "0x$(openssl rand -hex 8)" -extfile server.ext -out server.crt
  ) 2>/dev/null
}

# OCR のイメージの中で Python を動かす。リポジトリは /repo に見える
python_in() { docker run --rm -i --network "$1" -v "$PWD:/repo:ro" phone-camera-rtsp-ocr python "${@:2}"; }

# テストの環境の中でブラウザを動かす
browser_in() {
  docker run --rm --network "container:$("${COMPOSE[@]}" ps -q net)" -e SHOTS="${SHOTS:-after}" \
    -v "$PWD/tests/phone:/t/tests:ro" -v "$OUT:/out" phone-camera-rtsp-browser "$@"
}

prepare_browser() {
  printf 'FROM mcr.microsoft.com/playwright:v%s-noble\nWORKDIR /t\nRUN npm init -y && npm i playwright@%s\n' \
    "$PLAYWRIGHT" "$PLAYWRIGHT" | docker build -q -t phone-camera-rtsp-browser - >/dev/null
  # 疑似カメラに映す動画。Chromium が読める MJPEG にしておく
  [ -s "$OUT/fake.mjpeg" ] || docker run --rm -v "$PWD:/repo" phone-camera-rtsp-ocr python -c '
import cv2
video = cv2.VideoCapture("/repo/examples/ocr/demo.mp4")
with open("/repo/tests/out/fake.mjpeg", "wb") as out:
    while True:
        ok, frame = video.read()
        if not ok:
            break
        out.write(cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, 90])[1].tobytes())'
}

wait_for_ocr() {
  for _ in $(seq 60); do
    "${COMPOSE[@]}" logs "$1" 2>/dev/null | grep -q "OCR ready" && return
    sleep 0.5
  done
  echo "$1 が起動しない"; "${COMPOSE[@]}" logs --tail 20 "$1"; exit 1
}

start_stack() {
  "${COMPOSE[@]}" up -d mediamtx camera ocr 2>/dev/null
  wait_for_ocr ocr
}

# --- テスト ---

run_unit() {
  python_in none -m unittest discover -s /repo/tests/unit
  docker compose --env-file /dev/null config --format json 2>/dev/null | python3 tests/test_ports.py
}

run_api() {
  start_stack
  python_in "container:$("${COMPOSE[@]}" ps -q net)" /repo/tests/test_api.py
}

run_demo() {
  "${COMPOSE[@]}" up -d demo 2>/dev/null
  wait_for_ocr demo
  python_in "container:$("${COMPOSE[@]}" ps -q demo)" /repo/tests/test_demo.py
  "${COMPOSE[@]}" rm -sf demo 2>/dev/null
}

run_phone() {
  start_stack
  prepare_browser
  # スマホ役は同時に 1 台しかつなげないので、1 ファイルずつ順に動かす
  browser_in sh -c "node --test --test-concurrency=1 --test-reporter=spec tests/${ONLY:-*}.test.mjs"
}

run_qr() { python_in none /repo/tests/check_qr.py; }

run_recover() {
  start_stack
  prepare_browser
  rm -f "$OUT/step"
  browser_in node tests/recover.mjs &
  local browser=$!
  wait_step() {
    until [ "$(cat "$OUT/step" 2>/dev/null)" = "$1" ]; do
      kill -0 "$browser" 2>/dev/null || { wait "$browser"; exit 1; }
      sleep 0.3
    done
  }
  wait_step 1
  "${COMPOSE[@]}" restart -t 1 camera mediamtx 2>/dev/null
  wait_step 2
  "${COMPOSE[@]}" stop -t 1 camera 2>/dev/null
  "${COMPOSE[@]}" restart -t 1 mediamtx 2>/dev/null
  sleep 8
  "${COMPOSE[@]}" start camera 2>/dev/null
  wait "$browser"
}

for tool in camera ocr; do
  docker image inspect "phone-camera-rtsp-$tool" >/dev/null 2>&1 || docker compose build "$tool"
done
make_certificates
trap '"${COMPOSE[@]}" down -v 2>/dev/null' EXIT
[ $# -gt 0 ] || set -- unit api demo phone qr recover
for kind in "$@"; do
  echo "== $kind"
  "run_$kind"
done
echo "すべて合格"
