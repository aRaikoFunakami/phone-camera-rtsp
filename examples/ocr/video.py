"""概要: 映像を受信し続け、最新の 1 コマだけを持つ。

OCR は受信より遅い。すべてのコマを順に渡すと遅れがたまっていくので、間のコマは捨てる。
"""

import threading
import time

import cv2

LOST_AFTER = 2  # この秒数コマが来なければ、途切れたとみなす
RETRY_INTERVAL = 1
OPEN_OPTIONS = [cv2.CAP_PROP_OPEN_TIMEOUT_MSEC, 5000, cv2.CAP_PROP_READ_TIMEOUT_MSEC, 3000]


class Video:
    """url は RTSP の URL か、動画ファイルの名前。途切れたら、つながるまで開き直す。"""

    def __init__(self, url):
        self.frame = None
        self.count = 0  # 受信したコマの数。画面が、新しいコマかどうかを見分けるのに使う
        self._url = url
        self._is_live = "://" in url
        self._received_at = 0.0
        threading.Thread(target=self._run, daemon=True).start()

    @property
    def state(self) -> str:
        """wait(まだ一度も届いていない)、live(受信中)、lost(途切れた)のどれか。"""
        if self.frame is None:
            return "wait"
        return "live" if time.time() - self._received_at < LOST_AFTER else "lost"

    def _run(self):
        while True:
            capture = cv2.VideoCapture(self._url, cv2.CAP_FFMPEG, OPEN_OPTIONS)
            self._receive(capture)
            capture.release()
            if self._is_live:
                time.sleep(RETRY_INTERVAL)

    def _receive(self, capture):
        """途切れるか、動画の終わりに着くまで読む。"""
        interval = 1 / (capture.get(cv2.CAP_PROP_FPS) or 30)
        next_at = time.time()
        while True:
            ok, frame = capture.read()
            if not ok:
                return
            self._received_at = time.time()
            # 番号を後で増やす。逆にすると、前のコマに新しい番号が付いて画面へ届くことがある
            self.frame = frame
            self.count += 1
            if not self._is_live:  # 動画ファイルは、実際の速さで流す
                next_at += interval
                time.sleep(max(0, next_at - time.time()))
