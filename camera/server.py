"""概要: スマホを Docker のカメラにする入口。QR コード 1 つで、証明書の準備から撮影まで案内する(標準ライブラリだけで動く)。

- 8892 (PC の 127.0.0.1 だけ): QR の画面。使い捨てトークンを発行し、つながったかを返す。スマホに出す短い文も受け取る
- 8891 (HTTP): 準備ページと、証明書(ca.crt)のダウンロード
- 8890 (HTTPS): 撮影ページ。トークンを配信用の鍵に 1 回だけ引き換える
- 8893 (Docker の中だけ): MediaMTX からの認証の問い合わせ
"""
import base64, hashlib, hmac, http.server, json, os, secrets, ssl, sys, tempfile, threading, time, urllib.request

TOKEN_TTL = 15 * 60       # 証明書を入れる手間の分を見込む
SESSION_TTL = 12 * 3600


class Keys:
    """使い捨てトークンと、引き換えた配信用の鍵。鍵は 1 つだけ有効(新しいスマホが来たら古いスマホは外れる)。
    file には鍵のハッシュと期限だけを残す。コンテナを再起動しても、つないでいたスマホが自分で戻れるようにするため。"""

    def __init__(self, now=time.time, file=None):
        self.now, self.lock, self.tokens, self.session, self.file = now, threading.Lock(), {}, None, file
        try:
            h, end = json.load(open(file)) if file else (None, 0)
            self.session = (str(h), float(end)) if h else None
        except (OSError, ValueError, TypeError):   # 初回か、壊れている。QR を読み直せばよい
            pass

    def issue(self) -> str:
        with self.lock:
            t, now = secrets.token_urlsafe(16), self.now()
            live = [(k, e) for k, e in self.tokens.items() if e > now][-19:]  # 画面を複数開けるように、ほかの QR も残す(20 個まで)
            self.tokens = dict([*live, (t, now + TOKEN_TTL)])
            return t

    def claim(self, token) -> "str | None":
        with self.lock:
            if self.now() >= self.tokens.pop(str(token), 0):
                return None
            key = secrets.token_urlsafe(24)
            self.session = (hashlib.sha256(key.encode()).hexdigest(), self.now() + SESSION_TTL)
            if self.file:
                with open(self.file + ".new", "w", opener=lambda p, f: os.open(p, f, 0o600)) as f:
                    json.dump(self.session, f)
                os.replace(self.file + ".new", self.file)
            return key

    def pending(self, token) -> bool:
        with self.lock:
            return self.now() < self.tokens.get(token, 0)

    def ok(self, key) -> bool:
        with self.lock:
            return bool(self.session) and self.now() < self.session[1] and hmac.compare_digest(self.session[0], hashlib.sha256(str(key).encode()).hexdigest())


KEYS = Keys(file="/state/session.json")
FINGERPRINT = ""   # 証明書の指紋。HTTP で配った証明書がすり替わっていないかを、Mac の画面と見比べる
API_PASS = secrets.token_urlsafe(24)   # MediaMTX の API を呼べるのは、このプロセスだけにする
NOTE = {"text": "", "warn": False}   # 映像を読むアプリからスマホへ返す短い文


class Base(http.server.BaseHTTPRequestHandler):
    timeout = 10
    files: dict = {}

    def send(self, code, body=b"", ctype="application/json", **headers):
        if not isinstance(body, bytes):
            body = json.dumps(body).encode()
        self.send_response(code)
        for k, v in {"Content-Type": ctype, "Content-Length": len(body), "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", **headers}.items():
            self.send_header(k.replace("_", "-"), str(v))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def body(self) -> dict:
        try:
            n = int(self.headers.get("Content-Length") or 0)
            v = json.loads(self.rfile.read(n)) if 0 < n <= 65536 else {}
            return v if isinstance(v, dict) else {}
        except ValueError:
            return {}

    def do_GET(self):
        path = self.path.split("?")[0]
        if path not in self.files:  # 配るのは表にあるファイルだけ
            return self.send(404)
        name, ctype = self.files[path]
        with open(name, "rb") as f:
            self.send(200, f.read(), ctype)

    do_HEAD = do_GET

    def log_message(self, fmt, *args):
        if self.server.server_port == 8893 or getattr(self, "path", "").split("?")[0] in ("/note", "/state"):   # 毎秒来るので残さない。認証の失敗は MediaMTX が残す
            return
        print(self.server.server_port, ascii(self.command), ascii(getattr(self, "path", "").split("?")[0]), *args[1:2], flush=True)   # ? の後にはトークンが入る


HTML, JS = "text/html; charset=utf-8", "text/javascript; charset=utf-8"


class Setup(Base):  # 8891
    files = {"/": ("phone/setup.html", HTML), "/phone-camera.crt": ("/k/ca.crt", "application/x-x509-ca-cert")}


class Camera(Base):  # 8890
    files = {"/": ("phone/index.html", HTML)}

    def do_GET(self):
        if self.path.split("?")[0] == "/ping":  # 準備ページが、証明書が効いているかを試す先
            return self.send(204, Access_Control_Allow_Origin="*")
        if self.path == "/note":
            ok = KEYS.ok(self.headers.get("Authorization", "").removeprefix("Bearer "))
            return self.send(200, NOTE) if ok else self.send(401)
        super().do_GET()

    def do_POST(self):
        if self.path != "/claim":
            return self.send(404)
        key = KEYS.claim(self.body().get("token"))
        if key:
            NOTE.update(text="", warn=False)   # 前のスマホに出した文を残さない
        ua = self.headers.get("User-Agent", "")
        print("claim:", "ok" if key else "expired", next((n for n in ("iPhone", "iPad", "Android") if n in ua), "other"), flush=True)
        self.send(200, {"key": key}) if key else self.send(410, {"error": "expired"})


class Pc(Base):  # 8892
    files = {"/": ("pc/index.html", HTML), "/qr.js": ("pc/qr.js", JS)}

    def parse_request(self):
        if not super().parse_request():
            return False
        if self.headers.get("Host") not in ("localhost:8892", "127.0.0.1:8892"):  # DNS rebinding 対策
            self.send(403)
            return False
        if self.headers.get("Origin", "http://localhost:8892") not in ("http://localhost:8892", "http://127.0.0.1:8892"):  # ほかのサイトからの POST を断る
            self.send(403)
            return False
        return True

    def do_POST(self):
        if self.path == "/note":
            b = self.body()
            NOTE.update(text=str(b.get("text", ""))[:60], warn=b.get("warn") is True)
            return self.send(204)
        if self.path != "/token":
            return self.send(404)
        token = KEYS.issue()
        self.send(200, {"token": token, "url": f"http://{os.environ['QR_HOST']}:8891/#{token}", "ttl": TOKEN_TTL, "ca": FINGERPRINT})

    def do_GET(self):
        path, _, token = self.path.partition("?")
        if path != "/state":
            return super().do_GET()
        try:
            basic = base64.b64encode(f"camera:{API_PASS}".encode()).decode()
            with urllib.request.urlopen(urllib.request.Request("http://mediamtx:9997/v3/paths/get/phone", headers={"Authorization": "Basic " + basic}), timeout=2) as r:
                live = bool(json.load(r).get("ready"))
        except (OSError, ValueError):
            live = False
        self.send(200, {"live": live, "pending": KEYS.pending(token)})


class Auth(Base):  # 8893
    def do_POST(self):
        b = self.body(); action, password = b.get("action"), str(b.get("password")).encode()
        ok = (action == "api" and hmac.compare_digest(password, API_PASS.encode())
              or b.get("path") == "phone" and (action == "publish" and KEYS.ok(b.get("token"))
                                               or action == "read" and hmac.compare_digest(password, os.environ["READER_PASS"].encode())))
        self.send(200 if ok else 401)


class Server(http.server.ThreadingHTTPServer):
    tls = None

    def finish_request(self, request, client_address):
        if self.tls:  # TLS の握手は接続ごとのスレッドで行う(1 台が止まっても、ほかを待たせない)
            request.settimeout(10)
            try:
                request = self.tls.wrap_socket(request, server_side=True)
            except OSError:  # 証明書を信頼していないスマホは、ここで切ってくる
                return
        super().finish_request(request, client_address)
        if self.tls:
            request.close()


def demo():
    t = [0.0]
    k = Keys(lambda: t[0])
    a = k.issue(); assert k.pending(a); s = k.claim(a)
    assert s and k.ok(s) and k.claim(a) is None and not k.ok("x") and not k.ok(None)   # 1 回だけ使える
    b, c = k.issue(), k.issue(); assert k.pending(b) and k.pending(c)                   # 画面を 2 つ開いても両方使える
    s2 = k.claim(c); assert k.ok(s2) and not k.ok(s)                                    # 新しいスマホで古い鍵は無効
    d = k.issue(); t[0] = TOKEN_TTL; assert k.claim(d) is None                          # 期限切れ
    t[0] = SESSION_TTL; assert not k.ok(s2)
    with tempfile.TemporaryDirectory() as d:                                            # 再起動しても鍵は有効。鍵そのものは残さない
        p = d + "/s"; k = Keys(lambda: 0, p); s = k.claim(k.issue()); assert Keys(lambda: 0, p).ok(s) and s not in open(p).read()
        open(p, "w").write("{"); assert not Keys(lambda: 0, p).ok(s)
    print("ok")


if __name__ == "__main__":
    if sys.argv[1:] == ["test"]:
        demo(); sys.exit()
    if not os.environ.get("QR_HOST") or not os.environ.get("READER_PASS"):
        sys.exit("準備ができていない。docker compose up ではなく ./start.sh で起動する")
    FINGERPRINT = hashlib.sha256(ssl.PEM_cert_to_DER_cert(open("/k/ca.crt").read())).digest().hex(" ", 2).upper()
    tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER); tls.load_cert_chain("/k/server.crt", "/k/server.key")
    for port, handler in ((8890, Camera), (8891, Setup), (8892, Pc), (8893, Auth)):
        s = Server(("", port), handler); s.tls = tls if port == 8890 else None
        threading.Thread(target=s.serve_forever, daemon=True).start()
    print("ready", flush=True); threading.Event().wait()
