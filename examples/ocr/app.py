"""概要: カメラの映像から文字を読み続け、Mac のブラウザ(8080)に出す見本アプリ。

- video.py: 映像を受信し、最新の 1 コマを持つ
- chooser.py: そのコマを読む必要があるかを決める
- reader.py: OCR で読む
- results.py: 2 回続けて読めた行を一覧に残す
- app.py(このファイル): 部品をつなぎ、画面に答える
"""

import http.server
import json
import os
import threading
import time
import urllib.request

import cv2

from reader import Reader
from results import Results
from video import Video

CAMERA_API = os.environ.get("CAMERA_API")  # スマホなしの見本(demo)では、空になる
ORIGINS = ("http://localhost:8080", "http://127.0.0.1:8080")
EVENT_INTERVAL = 0.1
FRAME_WAIT = 1  # 新しいコマがないときに、待つ秒数

HTML = "text/html; charset=utf-8"
CSS = "text/css; charset=utf-8"
JS = "text/javascript; charset=utf-8"

# 配ってよいファイル。URL のパス -> (ファイル名, 種類)
FILES = {
    "/": ("index.html", HTML),
    "/style.css": ("style.css", CSS),
    "/app.js": ("app.js", JS),
    "/qr-panel.js": ("qr-panel.js", JS),
    "/text-list.js": ("text-list.js", JS),
    "/video-view.js": ("video-view.js", JS),
    "/samples": ("samples.html", HTML),
}


def ask_camera(path, body=None) -> bytes:
    """camera に頼む(QR コードの発行、接続の状態、スマホに出す文)。答えがなければ空を返す。"""
    data = None if body is None else json.dumps(body).encode()
    # camera は、Mac の中からの要求だけを受け付ける。Docker の中から頼むので、名前を合わせる
    headers = {"Host": "localhost:8892"}
    request = urllib.request.Request(CAMERA_API + path, data, headers)
    try:
        with urllib.request.urlopen(request, timeout=3) as reply:
            return reply.read()
    except OSError:
        return b""


def send_note(text, warn):
    """スマホに出す文を送る。答えを待つ間も読み取りが止まらないように、別のスレッドで送る。"""
    body = {"text": text, "warn": warn}
    threading.Thread(target=ask_camera, args=("/note", body), daemon=True).start()


class Handler(http.server.BaseHTTPRequestHandler):
    reader: Reader  # main が入れる

    def do_GET(self):
        path, _, query = self.path.partition("?")
        if not self.is_allowed():
            return self.send(403)
        if path in FILES:
            name, content_type = FILES[path]
            with open(name, "rb") as file:
                return self.send(200, file.read(), content_type)
        if path == "/qr.js":
            # QR コードの計算は camera が持っている。demo では QR コードを出さないので、空でよい
            return self.send(200, ask_camera(path) if CAMERA_API else b"", JS)
        if path == "/state" and CAMERA_API:
            return self.relay(f"/state?{query}")
        try:
            if path == "/frame":
                return self.send_frame(seen=query)
            if path == "/events":
                return self.send_events()
        except OSError:
            return  # ブラウザが閉じた
        self.send(404)

    def do_POST(self):
        if not self.is_allowed():
            return self.send(403)
        if self.path == "/clear":
            self.reader.results.clear()
            return self.send(204)
        if self.path == "/token" and CAMERA_API:
            return self.relay("/token", {})
        self.send(404)

    def is_allowed(self) -> bool:
        """ほかのサイトのページから、映像や文字を読ませない。"""
        host_ok = f"http://{self.headers.get('Host')}" in ORIGINS
        return host_ok and self.headers.get("Origin", ORIGINS[0]) in ORIGINS

    def relay(self, path, body=None):
        reply = ask_camera(path, body)
        self.send(200 if reply else 502, reply)

    def send(self, status, body=b"", content_type="application/json", **headers):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for name, value in headers.items():
            self.send_header(name.replace("_", "-"), value)
        self.end_headers()
        self.wfile.write(body)

    def send_frame(self, seen):
        """seen 番より新しい 1 コマを返す。なければ少し待つ。

        映像を流し続けずに 1 コマずつ返すのは、途中で 1 回失敗しても、次のコマで戻れるようにするため。
        """
        video = self.reader.video
        deadline = time.time() + FRAME_WAIT
        while (video.frame is None or str(video.count) == seen) and time.time() < deadline:
            time.sleep(0.005)
        count, frame = video.count, video.frame
        if frame is None or str(count) == seen:
            return self.send(204)
        _, jpeg = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, 80])
        self.send(200, jpeg.tobytes(), "image/jpeg", X_Frame=str(count))

    def send_events(self):
        """画面に出す値を送り続ける(Server-Sent Events)。一覧は、変わったときだけ入れる。"""
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        reader = self.reader
        sent_checked, sent_version = reader.checked, None
        while True:
            checked, version = reader.checked, reader.results.version
            new = checked - sent_checked
            event = {
                "state": reader.video.state,
                "demo": not CAMERA_API,
                "moving": reader.is_moving,
                "ms": reader.read_ms,
                "size": reader.size,
                "boxes": reader.boxes,
                "ticks": reader.history[-new:] if new else [],
            }
            if version != sent_version:
                event["groups"] = reader.results.groups
            sent_checked, sent_version = checked, version
            line = json.dumps(event, ensure_ascii=False)
            self.wfile.write(f"data: {line}\n\n".encode())
            time.sleep(EVENT_INTERVAL)

    def log_message(self, *args):
        pass  # 毎秒何回も来るので、記録しない


def main():
    video = Video(os.environ.get("CAMERA_URL", "demo.mp4"))
    reader = Reader(video, Results(), send_note if CAMERA_API else None)
    Handler.reader = reader
    server = http.server.ThreadingHTTPServer(("", 8080), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    reader.run()


if __name__ == "__main__":
    main()
