"""概要: QR コードに入れる合言葉(トークン)と、それと引き換えに渡す配信用の鍵を管理する。

合言葉は 1 回使うか 15 分で無効になる。鍵は 12 時間有効で、同時に有効なのは 1 つだけ。
"""

import hashlib
import hmac
import json
import os
import secrets
import threading
import time

TOKEN_TTL = 15 * 60  # 初めての人が証明書を入れる時間を見込む
SESSION_TTL = 12 * 3600
MAX_TOKENS = 20


def _hash(key) -> str:
    return hashlib.sha256(str(key).encode()).hexdigest()


def _open_private(path, flags):
    """自分だけが読み書きできるファイルとして開く。"""
    return os.open(path, flags, 0o600)


class Keys:
    """合言葉と鍵の発行と確認。複数のスレッドから同時に呼ばれる。

    file を渡すと、鍵のハッシュと期限を残す。camera を再起動しても、
    つないでいたスマホが QR コードを読み直さずに戻れるようにするため。
    """

    def __init__(self, now=time.time, file=None):
        self._now = now  # テストで時計を進められるように、外から渡す
        self._file = file
        self._lock = threading.Lock()
        self._tokens = {}  # 合言葉 -> 期限
        self._session = self._load()  # (鍵のハッシュ, 期限)。鍵がなければ None

    def issue(self) -> str:
        """新しい合言葉を作る。"""
        with self._lock:
            now = self._now()
            token = secrets.token_urlsafe(16)
            # 画面を複数開いても使えるように、期限内の古い合言葉も残す
            valid = [(old, end) for old, end in self._tokens.items() if end > now]
            self._tokens = dict(valid[-(MAX_TOKENS - 1) :])
            self._tokens[token] = now + TOKEN_TTL
            return token

    def claim(self, token) -> "str | None":
        """合言葉を鍵に引き換える。無効な合言葉なら None。前に渡した鍵は使えなくなる。"""
        with self._lock:
            end = self._tokens.pop(str(token), 0)
            if self._now() >= end:
                return None
            key = secrets.token_urlsafe(24)
            self._session = (_hash(key), self._now() + SESSION_TTL)
            self._save()
            return key

    def pending(self, token) -> bool:
        """合言葉が、まだ使われておらず、期限内か。"""
        with self._lock:
            return self._now() < self._tokens.get(token, 0)

    def ok(self, key) -> bool:
        """いま有効な鍵か。"""
        with self._lock:
            if not self._session:
                return False
            saved_hash, end = self._session
            # 比べる時間の差から鍵を推測されないように、== は使わない
            return self._now() < end and hmac.compare_digest(saved_hash, _hash(key))

    def _load(self):
        if not self._file:
            return None
        try:
            with open(self._file) as file:
                saved_hash, end = json.load(file)
            return str(saved_hash), float(end)
        except (OSError, ValueError, TypeError):
            return None  # 初回か、壊れている。QR コードを読み直せばよい

    def _save(self):
        if not self._file:
            return
        # 書いている途中で止まっても壊れないように、別名で書いてから置き換える
        temporary = self._file + ".new"
        with open(temporary, "w", opener=_open_private) as file:
            json.dump(self._session, file)
        os.replace(temporary, self._file)
