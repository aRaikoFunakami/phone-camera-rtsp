#!/bin/bash
# 概要: 証明書と .env を用意して、カメラと OCR の見本を起動する。証明書は、無いときと期限が近いときだけ作る。
#   ./start.sh            全部を起動する
#   ./start.sh camera     カメラだけを起動する
#   ./start.sh --ip       QR コードに Mac の名前ではなく IP アドレスを入れる(名前でつながらないネットワーク用)
#   HOST_IP=... HOST_NAME=... で、自動で調べた値を上書きできる
set -euo pipefail
cd "$(dirname "$0")"
umask 077 # 鍵やパスワードを、ほかのユーザーから読めないようにする

DAYS=365
RENEW_SECONDS=604800 # 期限まで 7 日を切ったら作り直す

IP=${HOST_IP:-$(ipconfig getifaddr en0 || ipconfig getifaddr en1 || true)}
if [ -z "$IP" ]; then
  echo "Mac の IP アドレスが分からない。Wi-Fi につなぐか、HOST_IP=... を付けて実行する"
  exit 1
fi
NAME=${HOST_NAME:-$(scutil --get LocalHostName).local}
QR=$NAME # QR コードに入れる宛先
if [ "${1:-}" = --ip ]; then
  QR=$IP
  shift
fi

certificate_is_usable() {
  openssl x509 -in .local/server.crt -noout -checkend "$RENEW_SECONDS" >/dev/null 2>&1 &&
    grep -qxF "$QR" .local/hosts # いまの宛先が、証明書に入っているか
}

make_certificate() {
  # 認証局の鍵は、署名のあとすぐ捨てる。スマホに信頼させた認証局で、ほかの証明書を作れないようにするため
  T=$(mktemp -d)
  trap 'rm -r "$T"' EXIT

  # 自分専用の認証局
  cat > "$T/ca.conf" <<'CONF'
[req]
distinguished_name=d
x509_extensions=v
[d]
[v]
basicConstraints=critical,CA:TRUE
keyUsage=critical,keyCertSign
subjectKeyIdentifier=hash
CONF
  openssl req -x509 -newkey rsa:2048 -nodes -days "$DAYS" -config "$T/ca.conf" \
    -subj "/CN=Phone Camera ($(date +%Y-%m-%d))" -keyout "$T/ca.key" -out .local/ca.crt 2>/dev/null

  # サーバーの証明書。名前と IP アドレスの、どちらでもつながるようにする
  openssl req -newkey rsa:2048 -nodes -subj "/CN=$NAME" \
    -keyout .local/server.key -out "$T/server.csr" 2>/dev/null
  cat > "$T/server.ext" <<CONF
subjectAltName=DNS:$NAME,IP:$IP
extendedKeyUsage=serverAuth
basicConstraints=CA:FALSE
CONF
  openssl x509 -req -in "$T/server.csr" -CA .local/ca.crt -CAkey "$T/ca.key" -days "$DAYS" -sha256 \
    -set_serial "0x$(openssl rand -hex 8)" -extfile "$T/server.ext" -out .local/server.crt 2>/dev/null
  printf '%s\n%s\n' "$NAME" "$IP" > .local/hosts

  rm -r "$T"
  trap - EXIT
  echo "証明書を作った。スマホには、最初の 1 回だけ証明書を入れる"
}

mkdir -p .local
certificate_is_usable || make_certificate
[ -s .local/reader.pass ] || openssl rand -hex 16 > .local/reader.pass

cat > .env <<ENV
QR_HOST=$QR
HOST_IP=$IP
READER_PASS=$(cat .local/reader.pass)
ENV

FINGERPRINT=$(openssl x509 -in .local/ca.crt -noout -fingerprint -sha256 | cut -d= -f2)
echo "証明書の指紋(SHA-256): $FINGERPRINT"
docker compose up -d --build "$@"
cat <<'M'

起動した。次のページを Mac のブラウザで開く
  OCR の見本    http://localhost:8080
  カメラだけ    http://localhost:8892
止めるとき      docker compose stop
記録を見るとき  docker compose logs -f
M
