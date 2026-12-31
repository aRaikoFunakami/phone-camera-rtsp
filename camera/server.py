"""概要: スマホを Docker のカメラにする入口。Python の標準ライブラリだけで動く。

4 つのポートで、相手ごとに別の受け口を開く。
- 8890 (HTTPS): 撮影ページ。合言葉を配信用の鍵に引き換える
- 8891 (HTTP): 証明書を入れる前のスマホが開く、準備ページ
- 8892: Mac の中だけで使う。QR コードの画面と、その操作
- 8893: Docker の中だけで使う。MediaMTX からの認証の問い合わせ
"""

import base64
import hashlib
import hmac
import http.server
import json
import os
import secrets
import ssl
import sys
import threading
import urllib.request

from keys import TOKEN_TTL, Keys

CAMERA_PORT, SETUP_PORT, MAC_PORT, AUTH_PORT = 8890, 8891, 8892, 8893
MEDIAMTX_STATUS = "http://mediamtx:9997/v3/paths/get/phone"
MAX_BODY = 65536
MAX_NOTE = 60  # スマホに出す文の長さの上限
SOCKET_TIMEOUT = 10

HTML = "text/html; charset=utf-8"
CSS = "text/css; charset=utf-8"
JS = "text/javascript; charset=utf-8"
CERTIFICATE = "application/x-x509-ca-cert"  # この種類で返すと、iPhone が証明書として扱う

phone_keys = Keys(file="/state/session.json")
# MediaMTX の API を使うためのパスワード。起動のたびに作り、このプロセスの外には出さない
api_password = secrets.token_urlsafe(24)
# 映像を読むアプリから、スマホへ返す短い文
note = {"text": "", "warn": False}


def same(received, expected) -> bool:
    """パスワードを比べる。かかる時間の差から推測されないようにする。"""
    return hmac.compare_digest(str(received).encode(), expected.encode())


class Handler(http.server.BaseHTTPRequestHandler):
    """4 つの受け口に共通の処理。"""

    timeout = SOCKET_TIMEOUT
    files: dict = {}  # 配ってよいファイル。URL のパス -> (ファイル名, 種類)

    def do_GET(self):
        path = self.path.split("?")[0]
        if path not in self.files:
            return self.send(404)
        name, content_type = self.files[path]
        with open(name, "rb") as file:
            self.send(200, file.read(), content_type)

    do_HEAD = do_GET

    def send(self, status, body=b"", content_type="application/json", **headers):
        """答えを返す。body が bytes でなければ、JSON にする。"""
        if not isinstance(body, bytes):
            body = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "no-referrer")
        for name, value in headers.items():
            self.send_header(name.replace("_", "-"), value)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def read_json(self) -> dict:
        """受け取った JSON を返す。読めないときは空にする。"""
        try:
            length = int(self.headers.get("Content-Length") or 0)
            value = json.loads(self.rfile.read(length)) if 0 < length <= MAX_BODY else {}
        except ValueError:
            return {}
        return value if isinstance(value, dict) else {}

    def log_message(self, format, *args):
        port = self.server.server_port
        # 失敗した接続では、path がないことがある。? の後ろには合言葉が入るので、記録に残さない
        path = getattr(self, "path", "").split("?")[0]
        if port == AUTH_PORT or path in ("/note", "/state"):
            return  # 毎秒のように来るので残さない。認証の失敗は MediaMTX が記録する
        status = args[1:2]
        print(port, ascii(self.command), ascii(path), *status, flush=True)


class SetupHandler(Handler):
    """8891: 準備ページと、証明書のダウンロード。"""

    files = {
        "/": ("phone/setup.html", HTML),
        "/setup.css": ("phone/setup.css", CSS),
        "/setup.js": ("phone/setup.js", JS),
        "/phone-camera.crt": ("/k/ca.crt", CERTIFICATE),
    }


class CameraHandler(Handler):
    """8890: 撮影ページ。"""

    files = {
        "/": ("phone/index.html", HTML),
        "/style.css": ("phone/style.css", CSS),
        "/app.js": ("phone/app.js", JS),
        "/camera.js": ("phone/camera.js", JS),
        "/fullscreen.js": ("phone/fullscreen.js", JS),
        "/messages.js": ("phone/messages.js", JS),
        "/player.js": ("phone/player.js", JS),
        "/sender.js": ("phone/sender.js", JS),
        "/session.js": ("phone/session.js", JS),
    }

    def do_GET(self):
        path = self.path.split("?")[0]
        if path == "/ping":
            # 準備ページが、証明書が効いているかを確かめるために呼ぶ
            return self.send(204, Access_Control_Allow_Origin="*")
        if path == "/note":
            key = self.headers.get("Authorization", "").removeprefix("Bearer ")
            return self.send(200, note) if phone_keys.ok(key) else self.send(401)
        super().do_GET()

    def do_POST(self):
        if self.path != "/claim":
            return self.send(404)
        key = phone_keys.claim(self.read_json().get("token"))
        print("claim:", "ok" if key else "expired", self.phone_name(), flush=True)
        if not key:
            return self.send(410, {"error": "expired"})
        note.update(text="", warn=False)  # 前のスマホに出した文を残さない
        self.send(200, {"key": key})

    def phone_name(self) -> str:
        user_agent = self.headers.get("User-Agent", "")
        for name in ("iPhone", "iPad", "Android"):
            if name in user_agent:
                return name
        return "other"


class MacHandler(Handler):
    """8892: QR コードの画面と、ocr からの依頼。"""

    files = {
        "/": ("pc/index.html", HTML),
        "/style.css": ("pc/style.css", CSS),
        "/app.js": ("pc/app.js", JS),
        "/qr.js": ("pc/qr.js", JS),
    }
    hosts = (f"localhost:{MAC_PORT}", f"127.0.0.1:{MAC_PORT}")

    def parse_request(self):
        """ほかのサイトを開いたブラウザからの要求を、ここで断る。"""
        if not super().parse_request():
            return False
        # Host も見るのは、別の名前をこの Mac に向ける攻撃(DNS rebinding)を防ぐため
        origins = [f"http://{host}" for host in self.hosts]
        host_ok = self.headers.get("Host") in self.hosts
        origin_ok = self.headers.get("Origin", origins[0]) in origins
        if host_ok and origin_ok:
            return True
        self.send(403)
        return False

    def do_GET(self):
        path, _, token = self.path.partition("?")
        if path == "/state":
            return self.send(200, {"live": is_streaming(), "pending": phone_keys.pending(token)})
        super().do_GET()

    def do_POST(self):
        if self.path == "/note":
            body = self.read_json()
            note.update(text=str(body.get("text", ""))[:MAX_NOTE], warn=body.get("warn") is True)
            return self.send(204)
        if self.path == "/token":
            token = phone_keys.issue()
            url = f"http://{os.environ['QR_HOST']}:{SETUP_PORT}/#{token}"
            fingerprint = certificate_fingerprint()
            return self.send(200, {"token": token, "url": url, "ttl": TOKEN_TTL, "ca": fingerprint})
        self.send(404)


class AuthHandler(Handler):
    """8893: MediaMTX が、映像を送る人と読む人を通してよいかを聞いてくる。"""

    def do_POST(self):
        self.send(200 if self.is_allowed(self.read_json()) else 401)

    def is_allowed(self, request) -> bool:
        action = request.get("action")
        password = request.get("password")
        if action == "api":
            return same(password, api_password)
        if request.get("path") != "phone":
            return False
        if action == "publish":
            return phone_keys.ok(request.get("token"))
        if action == "read":
            return same(password, os.environ["READER_PASS"])
        return False


def is_streaming() -> bool:
    """スマホの映像が MediaMTX に届いているか。"""
    login = base64.b64encode(f"camera:{api_password}".encode()).decode()
    request = urllib.request.Request(MEDIAMTX_STATUS, headers={"Authorization": f"Basic {login}"})
    try:
        with urllib.request.urlopen(request, timeout=2) as reply:
            return bool(json.load(reply).get("ready"))
    except (OSError, ValueError):
        return False


def certificate_fingerprint() -> str:
    """証明書の指紋(SHA-256)。すり替えられていないかを、iPhone の表示と見比べるために出す。"""
    with open("/k/ca.crt") as file:
        certificate = ssl.PEM_cert_to_DER_cert(file.read())
    return hashlib.sha256(certificate).digest().hex(" ", 2).upper()


class Server(http.server.ThreadingHTTPServer):
    """接続ごとにスレッドを使うサーバー。tls を渡すと HTTPS になる。"""

    def __init__(self, port, handler, tls=None):
        super().__init__(("", port), handler)
        self.tls = tls

    def finish_request(self, request, client_address):
        if not self.tls:
            return super().finish_request(request, client_address)
        # TLS の握手は、接続ごとのスレッドで動くここで行う。
        # 受け付けの段階で行うと、1 台が途中で止まっただけで、ほかのスマホも待たされる
        request.settimeout(SOCKET_TIMEOUT)
        try:
            request = self.tls.wrap_socket(request, server_side=True)
        except OSError:
            return  # 証明書を信頼していないスマホは、ここで切ってくる
        super().finish_request(request, client_address)
        request.close()


def main():
    if not os.environ.get("QR_HOST") or not os.environ.get("READER_PASS"):
        sys.exit("準備ができていない。docker compose up ではなく ./start.sh で起動する")
    tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    tls.load_cert_chain("/k/server.crt", "/k/server.key")
    servers = (
        Server(CAMERA_PORT, CameraHandler, tls),
        Server(SETUP_PORT, SetupHandler),
        Server(MAC_PORT, MacHandler),
        Server(AUTH_PORT, AuthHandler),
    )
    for server in servers:
        threading.Thread(target=server.serve_forever, daemon=True).start()
    print("ready", flush=True)
    threading.Event().wait()


if __name__ == "__main__":
    main()
