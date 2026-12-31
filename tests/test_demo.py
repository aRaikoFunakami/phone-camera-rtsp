"""概要: 同梱の動画に映る 12 行が、すべて正しく読めるかを確かめる。tests/run.sh demo が動かす。"""

import json
import re
import statistics
import time
import unicodedata
import urllib.request

SECONDS = 34  # 動画は 15 秒で 1 周する。2 周分を見る
READ = 1  # examples/ocr/chooser.py の Choice.READ
WANT = [
    "本日の会議室は302です",
    "受付は10時から",
    "TEL 03-1234-5678",
    "スマホをカメラにする",
    "QRコードを読み取る",
    "カメラの使用を許可する",
    "映像がDockerに届く",
    "文字認識のメモ",
    "同じ紙を映している間は、読み取りを省く。",
    "価格は税込1,980円、合計49,500円です。",
    "古い喫茶店の看板が見えた。",
    "ポート番号は8889を使う。",
]


def normalize(text):
    """全角と半角、空白の違いは、間違いに数えない。"""
    return re.sub(r"\s", "", unicodedata.normalize("NFKC", text))


def watch_events():
    """画面に届く値を SECONDS 秒の間ためて、最後の一覧、読み取り時間、コマの扱いを返す。"""
    groups, read_ms, choices = [], [], []
    deadline = time.time() + SECONDS
    with urllib.request.urlopen("http://localhost:8080/events", timeout=30) as reply:
        for line in reply:
            if line.startswith(b"data: "):
                event = json.loads(line.removeprefix(b"data: "))
                groups = event.get("groups", groups)  # 一覧は、変わったときだけ届く
                read_ms.append(event["ms"])
                choices += event["ticks"]
            if time.time() > deadline:
                break
    return groups, read_ms, choices


groups, read_ms, choices = watch_events()
want = {normalize(line) for line in WANT}
got = {normalize(line) for group in groups for line in group["lines"]}
skipped = sum(choice != READ for choice in choices) / len(choices)

print(f"読めた行: {len(want & got)} / {len(want)}")
print(f"1 回の読み取り(中央値): {statistics.median(read_ms):.0f} ミリ秒")
print(f"読まずに省いたコマ: {skipped:.0%}")
assert not want - got, f"読めなかった行: {want - got}"
assert not got - want, f"間違えて読んだ行: {got - want}"
