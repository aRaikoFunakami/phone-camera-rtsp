#!/bin/bash
# 概要: 証明書と .env を用意して、カメラと OCR の見本を起動する。証明書は、無いときと期限が近いときだけ作る。
#   ./start.sh            全部を起動する
#   ./start.sh camera     カメラだけを起動する
#   ./start.sh --ip       QR コードに Mac の名前ではなく IP アドレスを入れる(名前でつながらないネットワーク用)
#   HOST_IP=... HOST_NAME=... で、自動で調べた値を上書きできる
set -euo pipefail; cd "$(dirname "$0")"; umask 077
IP=${HOST_IP:-$(ipconfig getifaddr en0 || ipconfig getifaddr en1 || true)}
[ -n "$IP" ] || { echo "Mac の IP アドレスが分からない。Wi-Fi につなぐか、HOST_IP=... を付けて実行する"; exit 1; }
NAME=${HOST_NAME:-$(scutil --get LocalHostName).local}
QR=$NAME; if [ "${1:-}" = --ip ]; then QR=$IP; shift; fi
mkdir -p .local
if ! openssl x509 -in .local/server.crt -noout -checkend 604800 >/dev/null 2>&1 || ! grep -qxF "$QR" .local/hosts; then
  # 認証局の鍵は、署名のあとすぐ捨てる。スマホに信頼させた認証局で、ほかの証明書を作れないようにするため
  T=$(mktemp -d); trap 'rm -r "$T"' EXIT
  openssl req -x509 -newkey rsa:2048 -nodes -days 365 -keyout "$T/ca.key" -out .local/ca.crt -subj "/CN=Phone Camera ($(date +%Y-%m-%d))" \
    -config <(printf '[req]\ndistinguished_name=d\nx509_extensions=v\n[d]\n[v]\nbasicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign\nsubjectKeyIdentifier=hash\n') 2>/dev/null
  openssl req -newkey rsa:2048 -nodes -keyout .local/server.key -out "$T/s.csr" -subj "/CN=$NAME" 2>/dev/null
  printf 'subjectAltName=DNS:%s,IP:%s\nextendedKeyUsage=serverAuth\nbasicConstraints=CA:FALSE\n' "$NAME" "$IP" > "$T/ext"
  openssl x509 -req -in "$T/s.csr" -CA .local/ca.crt -CAkey "$T/ca.key" -set_serial "0x$(openssl rand -hex 8)" -days 365 -sha256 -extfile "$T/ext" -out .local/server.crt 2>/dev/null
  printf '%s\n%s\n' "$NAME" "$IP" > .local/hosts
  rm -r "$T"; trap - EXIT
  echo "証明書を作った。スマホには、最初の 1 回だけ証明書を入れる"
fi
[ -s .local/reader.pass ] || openssl rand -hex 16 > .local/reader.pass
printf 'QR_HOST=%s\nHOST_IP=%s\nREADER_PASS=%s\n' "$QR" "$IP" "$(cat .local/reader.pass)" > .env
echo "証明書の指紋(SHA-256): $(openssl x509 -in .local/ca.crt -noout -fingerprint -sha256 | cut -d= -f2)"
docker compose up -d --build "$@"
cat <<'M'

起動した。次のページを Mac のブラウザで開く
  OCR の見本    http://localhost:8080
  カメラだけ    http://localhost:8892
止めるとき      docker compose stop
記録を見るとき  docker compose logs -f
M
