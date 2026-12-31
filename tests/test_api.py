"""概要: camera と ocr の受け口が、docs/design.md の「通信の約束」どおりに答えるかを確かめる。

中の作りには触れず、HTTP の答えだけを見る。コードを書き直しても、このテストは変えない。
"""

import json
import re
import ssl
import unittest
import urllib.error
import urllib.request

SETUP = "http://phone-camera.test:8891"
CAMERA = "https://phone-camera.test:8890"
QR_SCREEN = "http://localhost:8892"
AUTH = "http://camera:8893"
OCR = "http://localhost:8080"

NO_BODY = object()
TRUST = ssl.create_default_context(cafile="/repo/tests/out/certs/ca.crt")


def call(url, body=None, **headers):
    """(状態コード, 本文, ヘッダー) を返す。body を渡すと POST になる。

    断られるはずの POST には NO_BODY を渡す。サーバーは本文を読まずに接続を閉じるので、
    本文を付けると、答えを受け取る前に切れることがある。
    """
    data = None if body is None else b"" if body is NO_BODY else json.dumps(body).encode()
    request = urllib.request.Request(
        url, data, {k.replace("_", "-"): v for k, v in headers.items()}
    )
    context = TRUST if url.startswith("https") else None
    try:
        with urllib.request.urlopen(request, timeout=10, context=context) as reply:
            return reply.status, reply.read(), reply.headers
    except urllib.error.HTTPError as error:
        with error:
            return error.code, error.read(), error.headers


def new_key():
    """QR コードを読んだスマホと同じ手順で、配信用の鍵をもらう。"""
    token = json.loads(call(QR_SCREEN + "/token", {})[1])["token"]
    return json.loads(call(CAMERA + "/claim", {"token": token})[1])["key"]


class SetupPageTest(unittest.TestCase):
    """8891: 証明書を入れる前のスマホが開く。"""

    def test_page_and_certificate(self):
        self.assertEqual(call(SETUP + "/")[0], 200)
        status, certificate, headers = call(SETUP + "/phone-camera.crt")
        self.assertEqual(status, 200)
        # この種類で返さないと、iPhone は証明書として扱わない
        self.assertEqual(headers["Content-Type"], "application/x-x509-ca-cert")
        with open("/repo/tests/out/certs/ca.crt", "rb") as file:
            self.assertEqual(certificate, file.read())

    def test_other_files_are_not_served(self):
        for path in (
            "/server.key",
            "/k/server.key",
            "/../k/server.key",
            "/server.py",
            "/claim",
            "/token",
        ):
            self.assertEqual(call(SETUP + path)[0], 404, path)


class CameraPageTest(unittest.TestCase):
    """8890: 撮影ページ。"""

    def test_ping_can_be_read_from_setup_page(self):
        status, _, headers = call(CAMERA + "/ping")
        self.assertEqual((status, headers["Access-Control-Allow-Origin"]), (204, "*"))

    def test_claim(self):
        token = json.loads(call(QR_SCREEN + "/token", {})[1])["token"]
        self.assertEqual(call(CAMERA + "/claim", {"token": token})[0], 200)
        self.assertEqual(call(CAMERA + "/claim", {"token": token})[0], 410)
        for wrong in ({"token": "x"}, {}, []):
            self.assertEqual(call(CAMERA + "/claim", wrong)[0], 410, wrong)

    def test_note_reaches_only_the_phone_with_the_key(self):
        key = new_key()
        self.assertEqual(
            json.loads(call(CAMERA + "/note", Authorization="Bearer " + key)[1])["text"], ""
        )

        self.assertEqual(call(QR_SCREEN + "/note", {"text": "あ" * 100, "warn": True})[0], 204)
        note = json.loads(call(CAMERA + "/note", Authorization="Bearer " + key)[1])
        self.assertEqual(note, {"text": "あ" * 60, "warn": True})  # 長い文は 60 字で切る

        self.assertEqual(call(CAMERA + "/note")[0], 401)
        self.assertEqual(call(CAMERA + "/note", Authorization="Bearer x")[0], 401)

    def test_unknown_paths(self):
        self.assertEqual(call(CAMERA + "/server.key")[0], 404)
        self.assertEqual(call(CAMERA + "/token", NO_BODY)[0], 404)


class QrScreenTest(unittest.TestCase):
    """8892: Mac の中だけで使う。"""

    def test_token_and_state(self):
        issued = json.loads(call(QR_SCREEN + "/token", {})[1])
        self.assertEqual(set(issued), {"token", "url", "ttl", "ca"})
        self.assertEqual(issued["url"], f"{SETUP}/#{issued['token']}")
        self.assertEqual(issued["ttl"], 15 * 60)
        self.assertRegex(issued["ca"], r"^([0-9A-F]{4} ){15}[0-9A-F]{4}$")

        state = json.loads(call(QR_SCREEN + "/state?" + issued["token"])[1])
        self.assertTrue(state["pending"])
        self.assertIsInstance(state["live"], bool)
        self.assertFalse(json.loads(call(QR_SCREEN + "/state?x")[1])["pending"])

    def test_other_sites_are_rejected(self):
        # 別のサイトを開いたブラウザから、合言葉を発行させない
        self.assertEqual(call(QR_SCREEN + "/token", NO_BODY, Host="evil.example:8892")[0], 403)
        self.assertEqual(call(QR_SCREEN + "/token", NO_BODY, Origin="http://evil.example")[0], 403)
        self.assertEqual(call(QR_SCREEN + "/token", {}, Origin=QR_SCREEN)[0], 200)


class AuthTest(unittest.TestCase):
    """8893: MediaMTX からの「この人を通してよいか」に答える。"""

    def ask(self, **body):
        return call(AUTH + "/", body)[0]

    def test_publish(self):
        key = new_key()
        self.assertEqual(self.ask(action="publish", path="phone", token=key), 200)
        self.assertEqual(self.ask(action="publish", path="phone", token="x"), 401)
        self.assertEqual(self.ask(action="publish", path="other", token=key), 401)
        self.assertEqual(self.ask(action="read", path="phone", token=key), 401)

    def test_read(self):
        self.assertEqual(self.ask(action="read", path="phone", password="test-reader-pass"), 200)
        self.assertEqual(self.ask(action="read", path="phone", password="x"), 401)
        self.assertEqual(self.ask(action="read", path="other", password="test-reader-pass"), 401)

    def test_everything_else(self):
        for body in (
            {},
            {"action": "api"},
            {"action": "api", "password": "test-reader-pass"},
            {"action": "metrics"},
        ):
            self.assertEqual(self.ask(**body), 401, body)


class OcrScreenTest(unittest.TestCase):
    """8080: OCR の画面。"""

    def test_first_event_has_everything_the_screen_needs(self):
        with urllib.request.urlopen(OCR + "/events", timeout=10) as reply:
            line = reply.readline()
        event = json.loads(line.removeprefix(b"data: "))
        self.assertEqual(
            set(event),
            {"state", "demo", "moving", "ms", "size", "boxes", "ticks", "groups"},
        )
        self.assertFalse(event["demo"])

    def test_clear_and_relay_to_camera(self):
        self.assertEqual(call(OCR + "/clear", {})[0], 204)
        issued = json.loads(call(OCR + "/token", {})[1])
        self.assertTrue(json.loads(call(OCR + "/state?" + issued["token"])[1])["pending"])

    def test_other_sites_are_rejected(self):
        for path in ("/", "/events", "/frame", "/state"):
            self.assertEqual(call(OCR + path, Host="evil.example:8080")[0], 403, path)
            self.assertEqual(call(OCR + path, Origin="http://evil.example")[0], 403, path)
        self.assertEqual(call(OCR + "/clear", NO_BODY, Origin="http://evil.example")[0], 403)

    def test_source_code_is_not_served(self):
        for path in ("/app.py", "/../app.py", "/demo.mp4", "/nothing"):
            self.assertEqual(call(OCR + path)[0], 404, path)


class PageFilesTest(unittest.TestCase):
    """ページが読み込む CSS と JavaScript が、すべて届くこと。サーバーの表への書き忘れを見つける。"""

    TYPES = {".js": "text/javascript", ".css": "text/css"}

    def check(self, base, path, seen):
        if path in seen:
            return
        seen.add(path)
        status, body, headers = call(base + path)
        self.assertEqual(status, 200, base + path)
        for ending, kind in self.TYPES.items():
            if path.endswith(ending):
                self.assertTrue(headers["Content-Type"].startswith(kind), path)
        text = body.decode()
        # <script src>, <link href>, import ... from のうち、このサーバーの中のもの
        found = re.findall(
            r"""(?:src=|href=|from |import )["'](\.?/[\w./-]+\.(?:js|css))["']""", text
        )
        for name in found:
            self.check(base, "/" + name.removeprefix(".").removeprefix("/"), seen)

    def test_pages(self):
        for base, path in (
            (SETUP, "/"),
            (CAMERA, "/"),
            (QR_SCREEN, "/"),
            (OCR, "/"),
            (OCR, "/samples"),
        ):
            with self.subTest(base + path):
                self.check(base, path, set())


if __name__ == "__main__":
    unittest.main()
