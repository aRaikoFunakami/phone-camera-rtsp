"""概要: QR コードの合言葉と、配信用の鍵(camera/)の単体テスト。

時計を引数で渡せるので、15 分や 12 時間を待たずに期限切れを試せる。
"""

import os
import sys
import tempfile
import unittest

sys.path.insert(0, "/repo/camera")
from server import SESSION_TTL, TOKEN_TTL, Keys


class KeysTest(unittest.TestCase):
    def setUp(self):
        self.now = 0.0
        self.keys = Keys(lambda: self.now)

    def test_token_can_be_claimed_only_once(self):
        token = self.keys.issue()
        self.assertTrue(self.keys.pending(token))

        self.assertTrue(self.keys.ok(self.keys.claim(token)))

        self.assertFalse(self.keys.pending(token))
        self.assertIsNone(self.keys.claim(token))

    def test_unknown_values_are_rejected(self):
        # 鍵が 1 つもないときも、あるときも、知らない値は通さない
        self.assertFalse(self.keys.ok("x"))
        self.keys.claim(self.keys.issue())
        for value in ("x", "", None):
            self.assertFalse(self.keys.ok(value))
            self.assertIsNone(self.keys.claim(value))

    def test_new_phone_invalidates_previous_key(self):
        first = self.keys.claim(self.keys.issue())
        second = self.keys.claim(self.keys.issue())
        self.assertFalse(self.keys.ok(first))
        self.assertTrue(self.keys.ok(second))

    def test_token_expires(self):
        token = self.keys.issue()
        self.now = TOKEN_TTL - 1
        self.assertTrue(self.keys.pending(token))
        self.now = TOKEN_TTL
        self.assertFalse(self.keys.pending(token))
        self.assertIsNone(self.keys.claim(token))

    def test_key_expires(self):
        key = self.keys.claim(self.keys.issue())
        self.now = SESSION_TTL - 1
        self.assertTrue(self.keys.ok(key))
        self.now = SESSION_TTL
        self.assertFalse(self.keys.ok(key))

    def test_only_latest_20_tokens_stay_valid(self):
        # 画面を複数開けるように古い QR も残すが、際限なくは増やさない
        tokens = [self.keys.issue() for _ in range(21)]
        self.assertFalse(self.keys.pending(tokens[0]))
        self.assertTrue(all(self.keys.pending(token) for token in tokens[1:]))


class SavedKeyTest(unittest.TestCase):
    """camera を再起動しても、つないでいたスマホが QR を読み直さずに戻れること。"""

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = os.path.join(folder.name, "session.json")
        keys = Keys(lambda: 0, self.path)
        self.key = keys.claim(keys.issue())

    def test_key_survives_restart(self):
        self.assertTrue(Keys(lambda: 0, self.path).ok(self.key))

    def test_file_does_not_contain_the_key_itself(self):
        # ファイルを盗まれても配信できないように、ハッシュだけを残す
        with open(self.path) as file:
            self.assertNotIn(self.key, file.read())
        self.assertEqual(os.stat(self.path).st_mode & 0o777, 0o600)

    def test_broken_file_is_ignored(self):
        with open(self.path, "w") as file:
            file.write("{")
        self.assertFalse(Keys(lambda: 0, self.path).ok(self.key))


if __name__ == "__main__":
    unittest.main()
