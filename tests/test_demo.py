"""概要: 見本の映像の文字が、すべて正しく読めるかを確かめる。先に docker compose up demo を動かしておく。

実行: python3 tests/test_demo.py
"""
import json
import re
import time
import unicodedata
import urllib.request

WANT = ["本日の会議室は302です", "受付は10時から", "TEL 03-1234-5678", "スマホをカメラにする", "QRコードを読み取る", "カメラの使用を許可する", "映像がDockerに届く",
        "文字認識のメモ", "同じ紙を映している間は、読み取りを省く。", "価格は税込1,980円、合計49,500円です。", "古い喫茶店の看板が見えた。", "ポート番号は8889を使う。"]
norm = lambda s: re.sub(r"\s", "", unicodedata.normalize("NFKC", s))
want, got, ms, ticks, groups, begin = {norm(x) for x in WANT}, set(), [], [], [], time.time()

with urllib.request.urlopen("http://localhost:8080/events", timeout=30) as r:
    for line in r:
        if line.startswith(b"data: "):
            d = json.loads(line[6:]); groups = d.get("groups", groups); ticks += d["ticks"]; ms.append(d["ms"])
            got = {norm(x) for g in groups for x in g["lines"]}
        if time.time() - begin > 34:   # 見本は 15 秒で 1 周する。2 周分を見る
            break
print("読めた行:", len(want & got), "/", len(want), " 足りない:", want - got or "なし", " 余分:", got - want or "なし")
print("まとまり:", len(groups), " 1回の読み取り(中央値):", sorted(ms)[len(ms) // 2], "ミリ秒  読まずに省いたコマ:", f"{100 * sum(t != 1 for t in ticks) / len(ticks):.0f}%")
assert want <= got and not got - want
