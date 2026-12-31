"""概要: そのコマを OCR で読む必要があるかを決める。

OCR は 1 回に 0.1 秒ほどかかるので、読んでも結果が変わらないコマと、ぶれて読めないコマを省く。
判断の流れは docs/design.md の「読むコマの選び方」にある。
"""

import enum
import os

import cv2
import numpy as np

# 縮めた絵どうしの、明るさの差の平均で比べる
SAME_BELOW = float(os.environ.get("SAME", "4"))  # 読んだときの絵との差がこれより小さければ、同じ絵
MOVING_ABOVE = float(
    os.environ.get("MOVE", "6")
)  # 直前のコマとの差がこれより大きければ、動いている途中

READ_ANYWAY_AFTER = 2  # 動き続けていても、この秒数に達したら読む。手ぶれが止まらない人もいるため
WARN_AFTER = 1  # 動きがこの秒数を超えて続いたら、「止めてください」と出す


class Choice(enum.IntEnum):
    """コマの扱い。画面の下の帯も、この番号で色を分ける。"""

    SAME = 0  # 同じ絵なので読まない
    READ = 1  # 読む
    MOVING = 2  # 動いている途中なので読まない


def shrink(frame):
    """小さな白黒の絵にして、ぼかす。カメラのざらつき程度の違いを、動きと取り違えないため。"""
    gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
    small = cv2.resize(gray, (320, 180), interpolation=cv2.INTER_AREA)
    return cv2.GaussianBlur(small, (0, 0), 3).astype(np.float32)


def difference(a, b) -> float:
    return float(np.abs(a - b).mean())


class Chooser:
    def __init__(self):
        self.is_moving = False
        self.reset()

    def reset(self):
        """映像が途切れたときに呼ぶ。前の映像とは比べない。"""
        self.is_moving = False
        self._current = None  # 直前に見たコマ
        self._reference = None  # 読み取りの結果が落ち着いたときのコマ
        self._moving_since = None

    def choose(self, frame, now, read_again=False) -> Choice:
        """frame を読むかどうかを決める。now は秒。read_again が True なら、同じ絵でも読む。"""
        previous, self._current = self._current, shrink(frame)

        moved = previous is not None and difference(self._current, previous) > MOVING_ABOVE
        if not moved:
            self._moving_since = None
        elif self._moving_since is None:
            self._moving_since = now
        moving_for = now - self._moving_since if moved else 0
        self.is_moving = moving_for > WARN_AFTER

        if moved and moving_for < READ_ANYWAY_AFTER:
            return Choice.MOVING
        if self._reference is not None and not read_again:
            if difference(self._current, self._reference) < SAME_BELOW:
                return Choice.SAME
        return Choice.READ

    def finish_reading(self, is_steady):
        """読んだ後に呼ぶ。前回と同じ結果になるまでは、同じ絵でも読み続ける。"""
        self._reference = self._current if is_steady else None
