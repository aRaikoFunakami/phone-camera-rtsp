"""概要: 読めた行を一覧に足すかどうかの判断(examples/ocr/)の単体テスト。"""

import sys
import unittest

sys.path.insert(0, "/repo/examples/ocr")
from results import Results


class ResultsTest(unittest.TestCase):
    def setUp(self):
        self.results = Results()

    def lines(self):
        return [group["lines"] for group in self.results.groups]

    def test_line_is_added_after_two_reads_in_a_row(self):
        self.assertEqual(self.results.add(["受付は10時から"]), [])
        self.assertEqual(self.lines(), [])

        # 初めて出てきた TEL の行は、まだ足さない
        self.assertEqual(
            self.results.add(["受付は10時から", "TEL 03-1234-5678"]), ["受付は10時から"]
        )
        self.assertEqual(self.lines(), [["受付は10時から"]])

    def test_gap_between_reads_starts_over(self):
        self.results.add(["受付は10時から"])
        self.results.add([])
        self.assertEqual(self.results.add(["受付は10時から"]), [])

    def test_similar_misreading_is_not_added(self):
        # 0 を O と読み違えただけの行で、一覧が増えないこと
        for text in ("受付は10時から", "受付は1O時から"):
            self.results.add([text])
            self.results.add([text])
        self.assertEqual(self.lines(), [["受付は10時から"]])

    def test_spaces_and_full_width_characters_are_treated_as_same(self):
        self.results.add(["TEL 03-1234"])
        self.assertEqual(self.results.add(["ＴＥＬ03-1234"]), ["ＴＥＬ03-1234"])

    def test_different_paper_makes_new_group(self):
        for text in ("受付は10時から", "スマホをカメラにする"):
            self.results.add([text])
            self.results.add([text])
        self.assertEqual(self.lines(), [["受付は10時から"], ["スマホをカメラにする"]])

    def test_only_latest_50_groups_are_kept(self):
        for number in range(51):
            text = chr(ord("亜") + number) * 5  # 互いに似ていない行
            self.results.add([text])
            self.results.add([text])
        self.assertEqual(len(self.results.groups), 50)

    def test_clear_empties_list_and_notifies_screen(self):
        self.results.add(["受付は10時から"])
        self.results.add(["受付は10時から"])
        version = self.results.version
        self.results.clear()
        self.assertEqual(self.lines(), [])
        self.assertGreater(
            self.results.version, version
        )  # 画面は、この番号が変わると一覧を描き直す


if __name__ == "__main__":
    unittest.main()
