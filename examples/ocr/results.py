"""概要: 読めた行のうち、2 回続けて読めたものだけを一覧に残す。

1 回だけ読めた行は、手ぶれなどによる読み間違いのことがある。
"""

import difflib
import re
import time
import unicodedata

MAX_GROUPS = 50  # 古いまとまりから捨てる。残したいときは、ファイルに書くように変える
SIMILAR = 0.8


def normalize(text) -> str:
    """全角と半角、空白の違いをなくす。"""
    return re.sub(r"\s", "", unicodedata.normalize("NFKC", text))


def is_similar(a, b) -> bool:
    return difflib.SequenceMatcher(None, normalize(a), normalize(b)).ratio() >= SIMILAR


class Results:
    """確定した行の一覧。同じ紙を映している間は、1 つのまとまりに足していく。"""

    def __init__(self):
        self.groups = []  # {"time": 最初に読めた時刻, "lines": [行, ...]} の並び。新しいものが後ろ
        self.version = 0  # 一覧が変わるたびに増やす。画面は、これを見て描き直す
        self.previous_lines = set()
        self.read_again = False  # True なら、同じ絵でも読み直してほしい

    def add(self, lines) -> list:
        """1 回の読み取りで読めた行を渡す。前回も読めていた行を一覧に足し、その行を返す。"""
        confirmed = [line for line in lines if normalize(line) in self.previous_lines]
        self.previous_lines = {normalize(line) for line in lines}
        if not confirmed:
            return []

        group = self._group_for(lines)
        for line in confirmed:
            # 前に足した行と少しだけ違うものは、同じ行の読み間違いとみなす
            if not any(is_similar(line, known) for known in group["lines"]):
                group["lines"].append(line)
                self.version += 1
        return confirmed

    def clear(self):
        self.groups = []
        self.version += 1
        self.previous_lines = set()
        self.read_again = True

    def _group_for(self, lines) -> dict:
        """いま映っている紙のまとまりを返す。似た行が 1 つもなければ、別の紙とみなして新しく作る。"""
        if self.groups:
            latest = self.groups[-1]
            if any(is_similar(line, known) for line in lines for known in latest["lines"]):
                return latest
        group = {"time": time.time(), "lines": []}
        self.groups = [*self.groups[-(MAX_GROUPS - 1) :], group]
        return group
