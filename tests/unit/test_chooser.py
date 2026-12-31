"""概要: どのコマを OCR で読むかの判断(examples/ocr/chooser.py)の単体テスト。

本物の映像の代わりに、明るさだけが違う 1 色の絵を使う。明るさの差が、そのまま絵の差になる。
"""

import sys
import unittest

import numpy as np

sys.path.insert(0, "/repo/examples/ocr")
from chooser import Choice, Chooser


def picture(brightness):
    return np.full((720, 1280, 3), brightness, np.uint8)


class ChooserTest(unittest.TestCase):
    def setUp(self):
        self.chooser = Chooser()
        self.now = 0.0

    def show(self, brightness, **options):
        """0.1 秒ごとに 1 コマ見せる。"""
        self.now += 0.1
        return self.chooser.choose(picture(brightness), self.now, **options)

    def test_reads_until_result_is_steady_then_skips_same_picture(self):
        self.assertEqual(self.show(100), Choice.READ)
        self.chooser.finish_reading(is_steady=False)
        self.assertEqual(self.show(100), Choice.READ)
        self.chooser.finish_reading(is_steady=True)
        self.assertEqual(self.show(100), Choice.SAME)
        self.assertEqual(self.show(102), Choice.SAME)  # カメラのざらつき程度の違い

    def test_slow_change_is_compared_with_the_picture_that_was_read(self):
        # 1 コマごとの差は小さくても、読んだときの絵から離れたら読み直す
        self.show(100)
        self.chooser.finish_reading(is_steady=True)
        self.assertEqual(self.show(103), Choice.SAME)
        self.assertEqual(self.show(106), Choice.READ)

    def test_moving_picture_is_skipped_but_read_after_two_seconds(self):
        self.show(0)
        choices, warnings = [], []
        for count in range(22):
            choices.append(self.show(100 if count % 2 else 50))
            warnings.append(self.chooser.is_moving)
        self.assertEqual(set(choices[:19]), {Choice.MOVING})
        self.assertEqual(choices[-1], Choice.READ)
        self.assertFalse(warnings[5])  # 持ち替えただけでは、注意を出さない
        self.assertTrue(warnings[-1])

    def test_read_again_ignores_same_picture(self):
        self.show(100)
        self.chooser.finish_reading(is_steady=True)
        self.assertEqual(self.show(100, read_again=True), Choice.READ)

    def test_reset_forgets_previous_video(self):
        self.show(100)
        self.chooser.finish_reading(is_steady=True)
        self.chooser.reset()
        self.assertEqual(
            self.show(200), Choice.READ
        )  # 前の映像と比べれば「動いている」になる明るさ


if __name__ == "__main__":
    unittest.main()
