"""概要: カメラの映像から文字を読み続け、ブラウザの画面(8080)に出す見本アプリ。

遅れをためないための決まり:
- 映像は受信し続け、文字を読むのは最新の 1 コマだけ。間のコマは捨てる
- 前に読んだコマと同じ絵なら読まない(SAME)。手ぶれや紙の動きの途中も読まない(MOVE)
- 2 回続けて同じに読めた行だけを、確定として一覧に足す
"""
import difflib, http.server, json, logging, os, re, sys, threading, time, unicodedata, urllib.request
import cv2, numpy as np

URL, API = os.environ.get("CAMERA_URL", "demo.mp4"), os.environ.get("CAMERA_API")
SAME = float(os.environ.get("SAME", "4"))       # 縮めて比べた明るさの差の平均。これより小さければ同じ絵
MOVE = float(os.environ.get("MOVE", "6"))       # 直前のコマとの差。これより大きければ動いている途中
SCORE = float(os.environ.get("SCORE", "0.8"))   # 読み取りの確からしさの下限
FPS = 10                                        # 絵の変化を調べる回数の上限(毎秒)


def norm(s):
    return re.sub(r"\s", "", unicodedata.normalize("NFKC", s))


def alike(a, b):
    return difflib.SequenceMatcher(None, norm(a), norm(b)).ratio() >= .8


class Log:
    """確定した行の一覧。同じ紙を映している間は 1 つのまとまりに足していく。"""

    def __init__(self):
        self.groups, self.prev, self.version, self.again = [], set(), 0, False

    def add(self, lines):
        """読めた行を渡す。2 回続けて読めた行だけを足し、いま映っている確定済みの行の数を返す。"""
        now = {norm(x) for x in lines}
        sure, self.prev = [x for x in lines if norm(x) in self.prev], now
        if not sure:
            return 0
        g = self.groups[-1] if self.groups else None
        if not g or not any(alike(a, b) for a in lines for b in g["lines"]):
            g = {"time": time.time(), "lines": []}
            self.groups = [*self.groups[-49:], g]   # ponytail: 古いものから捨てる。残したいときはファイルに書く
        for x in sure:
            if not any(alike(x, y) for y in g["lines"]):
                g["lines"].append(x); self.version += 1
        return len(sure)

    def clear(self):
        self.groups, self.prev, self.version, self.again = [], set(), self.version + 1, True   # いま映っているものを読み直す


class Camera:
    """映像を受信し続け、最新の 1 コマだけを持つ。途切れたら、つながるまで開き直す。"""

    def __init__(self):
        self.frame, self.count, self.at, self.ever = None, 0, 0.0, False
        threading.Thread(target=self.run, daemon=True).start()

    def run(self):
        live = "://" in URL
        while True:
            cap = cv2.VideoCapture(URL, cv2.CAP_FFMPEG, [cv2.CAP_PROP_OPEN_TIMEOUT_MSEC, 5000, cv2.CAP_PROP_READ_TIMEOUT_MSEC, 3000])
            step, due = 0 if live else 1 / (cap.get(cv2.CAP_PROP_FPS) or 30), time.time()
            while True:
                ok, f = cap.read()
                if not ok:
                    break
                self.frame, self.count, self.at, self.ever = f, self.count + 1, time.time(), True
                due += step
                if not live:   # 動画ファイルは、実際の速さで流す
                    time.sleep(max(0, due - time.time()))
            cap.release()
            if live:
                time.sleep(1)

    @property
    def state(self):
        return "live" if time.time() - self.at < 2 else "lost" if self.ever else "wait"


class Reader:
    def __init__(self, cam):
        self.cam, self.log = cam, Log()
        self.ticks, self.seen, self.ms, self.moving, self.boxes, self.size = [], 0, 0, False, [], (1280, 720)

    def tick(self, kind):   # 1=読んだ 0=同じ絵なので省いた 2=動いているので省いた
        self.ticks = [*self.ticks[-199:], kind]; self.seen += 1

    def run(self):
        from rapidocr import RapidOCR
        logging.disable(logging.WARNING)
        ocr = RapidOCR(params={"EngineConfig.onnxruntime.intra_op_num_threads": 4, "EngineConfig.onnxruntime.inter_op_num_threads": 1,
                               "Global.log_level": "error", "Global.use_cls": False, "Det.limit_type": "max", "Det.limit_side_len": 640})
        ocr(np.full((720, 1280, 3), 255, np.uint8))   # 1 回目は遅いので、先に済ませる
        print("OCR ready", flush=True)
        last = ref = before = None; at = since = 0.0; steady = False; said = None
        while True:
            time.sleep(max(.005, at + 1 / FPS - time.time()))
            f = self.cam.frame
            if self.cam.state != "live":
                self.boxes, ref, before, self.moving, self.log.prev, said = [], None, None, False, set(), None
                continue
            if f is last:
                continue
            last, at = f, time.time(); self.size = f.shape[1], f.shape[0]
            g = cv2.GaussianBlur(cv2.resize(cv2.cvtColor(f, cv2.COLOR_BGR2GRAY), (320, 180), interpolation=cv2.INTER_AREA), (0, 0), 3).astype(np.float32)
            move = before is not None and bool(np.abs(g - before).mean() > MOVE); before = g
            since = (since or at) if move else 0.0
            self.moving = move and at - since > 1
            if move and at - since < 2:                 # 動き続ける絵でも、2 秒に達したら読む
                self.boxes = []; self.tick(2)
            elif steady and not self.log.again and ref is not None and np.abs(g - ref).mean() < SAME:
                self.tick(0)
            else:
                self.log.again = False; r = ocr(f); self.ms = round((time.time() - at) * 1000)
                got = [(t, b) for t, b, s in zip(r.txts or (), r.boxes if r.boxes is not None else (), r.scores or ()) if s >= SCORE and len(norm(t)) > 1]
                was = self.log.prev
                n = self.log.add([t for t, _ in got])
                self.boxes = [{"t": t, "p": np.round(b).astype(int).tolist()} for t, b in got if norm(t) in was]
                steady, ref = self.log.prev == was, g   # 2 回同じ結果になるまでは、同じ絵でも読む
                self.tick(1)
                if n == 0 and not got:
                    self.boxes = []
            note = ("動いています。少し止めてください", True) if self.moving else (f"{len(self.boxes)}行 読めました", False) if self.boxes else ("文字に向けてください", False)
            if API and note != said:
                said = note; threading.Thread(target=camera, args=("/note", {"text": note[0], "warn": note[1]}), daemon=True).start()


def camera(path, body=None):
    """カメラ部分の API を呼ぶ(QR コード、接続の状態、スマホに出す文)。"""
    req = urllib.request.Request(API + path, data=None if body is None else json.dumps(body).encode(), headers={"Host": "localhost:8892"})
    try:
        with urllib.request.urlopen(req, timeout=3) as r:
            return r.read()
    except OSError:
        return b""


class Web(http.server.BaseHTTPRequestHandler):
    def reply(self, code, body=b"", ctype="application/json", more={}):
        self.send_response(code); self.send_header("Content-Type", ctype); self.send_header("Content-Length", str(len(body)))
        for k, v in more.items():
            self.send_header(k, v)
        self.send_header("Cache-Control", "no-store"); self.end_headers(); self.wfile.write(body)

    def allowed(self):   # ほかのサイトのページから、この画面の中身を読ませない
        hosts = ("localhost:8080", "127.0.0.1:8080")
        return self.headers.get("Host") in hosts and self.headers.get("Origin", "http://localhost:8080") in ["http://" + h for h in hosts]

    def do_POST(self):
        if not self.allowed():
            return self.reply(403)
        if self.path == "/clear":
            READER.log.clear(); return self.reply(204)
        if self.path == "/token" and API:
            v = camera("/token", {}); return self.reply(200 if v else 502, v)
        self.reply(404)

    def do_GET(self):
        path, _, q = self.path.partition("?")
        if not self.allowed():
            return self.reply(403)
        if path in ("/", "/samples"):
            return self.reply(200, open("index.html" if path == "/" else "samples.html", "rb").read(), "text/html; charset=utf-8")
        if path == "/qr.js":
            return self.reply(200, camera("/qr.js") if API else b"", "text/javascript; charset=utf-8")
        if path == "/state" and API:
            v = camera("/state?" + q); return self.reply(200 if v else 502, v)
        try:
            if path == "/frame":
                return self.frame(q)
            if path == "/events":
                return self.events()
        except OSError:   # ブラウザが閉じた
            return
        self.reply(404)

    def frame(self, seen):
        """seen より新しい 1 コマを返す。無ければ 1 秒まで待つ。1 コマずつ分けて返すのは、途中で 1 回失敗しても次で戻れるようにするため。"""
        cam, end = READER.cam, time.time() + 1
        while (str(cam.count) == seen or cam.frame is None) and time.time() < end:
            time.sleep(.005)
        n, f = cam.count, cam.frame
        if f is None or str(n) == seen:
            return self.reply(204)
        self.reply(200, cv2.imencode(".jpg", f, [cv2.IMWRITE_JPEG_QUALITY, 80])[1].tobytes(), "image/jpeg", {"X-Frame": str(n)})

    def events(self):
        self.send_response(200); self.send_header("Content-Type", "text/event-stream"); self.send_header("Cache-Control", "no-store"); self.end_headers()
        seen, version = READER.seen, None
        while True:
            r, n = READER, READER.seen
            d = {"state": r.cam.state, "demo": not API, "moving": r.moving, "ms": r.ms, "size": r.size, "boxes": r.boxes, "ticks": r.ticks[-(n - seen):] if n > seen else []}
            seen = n
            if r.log.version != version:
                version = r.log.version; d["groups"] = r.log.groups
            self.wfile.write(b"data: " + json.dumps(d, ensure_ascii=False).encode() + b"\n\n")
            time.sleep(.1)

    def log_message(self, *a):
        pass


def demo():
    g = Log()
    assert g.add(["受付は10時から"]) == 0 and not g.groups                                      # 1 回だけでは確定しない
    assert g.add(["受付は10時から", "TEL 03-1234-5678"]) == 1 and g.groups[0]["lines"] == ["受付は10時から"]
    g.add(["受付は1O時から", "TEL 03-1234-5678"]); g.add(["受付は1O時から", "TEL 03-1234-5678"])
    assert g.groups[0]["lines"] == ["受付は10時から", "TEL 03-1234-5678"]                       # 似た読み違いは足さない
    g.add(["スマホをカメラにする"]); g.add(["スマホをカメラにする"]); assert len(g.groups) == 2  # 別の紙は別のまとまり
    v = g.version; g.clear(); assert not g.groups and g.version > v
    print("ok")


if __name__ == "__main__":
    if sys.argv[1:] == ["test"]:
        demo(); sys.exit()
    http.server.ThreadingHTTPServer.daemon_threads = True
    READER = Reader(Camera())
    threading.Thread(target=http.server.ThreadingHTTPServer(("", 8080), Web).serve_forever, daemon=True).start()
    READER.run()
