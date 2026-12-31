"""概要: 見本の映像 examples/ocr/demo.mp4 を作る。紙 3 枚を机に順に置き、手持ちで撮ったように揺らす。映っている文字はすべて架空。

実行: tools/make_demo.sh
"""

import subprocess

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

W, H, FPS, HOLD, MOVE = 1280, 720, 30, 5.0, 0.7
PAGES = [
    [(74, "本日の会議室は302です"), (56, "受付は10時から"), (56, "TEL 03-1234-5678")],
    [
        (66, "スマホをカメラにする"),
        (46, "QRコードを読み取る"),
        (46, "カメラの使用を許可する"),
        (46, "映像がDockerに届く"),
    ],
    [
        (48, "文字認識のメモ"),
        (33, "同じ紙を映している間は、読み取りを省く。"),
        (33, "価格は税込1,980円、合計49,500円です。"),
        (33, "古い喫茶店の看板が見えた。"),
        (33, "ポート番号は8889を使う。"),
    ],
]
rng = np.random.default_rng(3)


def paper(rows):
    """文字を書いた紙の絵を作る。"""
    im = Image.new("RGB", (1000, 600), (252, 251, 247))
    d = ImageDraw.Draw(im)
    y = (600 - sum(int(s * 1.6) for s, _ in rows)) // 2
    for size, text in rows:
        d.text(
            (70, y),
            text,
            font=ImageFont.truetype("/usr/share/fonts/opentype/ipafont-gothic/ipagp.ttf", size),
            fill=(28, 32, 34),
            stroke_width=1 if size > 50 else 0,
            stroke_fill=(28, 32, 34),
        )
        y += int(size * 1.6)
    return cv2.cvtColor(np.array(im), cv2.COLOR_RGB2BGR)


yy, xx = np.mgrid[0 : H + 80, 0 : W + 80].astype(np.float32)
light = 1.12 - 0.5 * np.hypot((xx - 420) / W, (yy - 160) / H)
grain = cv2.GaussianBlur(
    rng.normal(0, 1, (H + 80, W + 80)).astype(np.float32), (0, 0), sigmaX=60, sigmaY=0.9
)
desk = np.float32([88, 116, 128])[None, None] * (1 + grain[..., None] * 0.9)
papers = [paper(p) for p in PAGES]
ffmpeg = (
    f"ffmpeg -y -loglevel error -f rawvideo -pix_fmt bgr24 -s {W}x{H} -r {FPS} -i - "
    "-c:v libx264 -crf 24 -preset slow -pix_fmt yuv420p -movflags +faststart /out/demo.mp4"
)
out = subprocess.Popen(ffmpeg.split(), stdin=subprocess.PIPE)


def put(scene, img, dx):
    """紙 img を、影を付けて机 scene に置く。dx は横のずれ。"""
    tilt = [(150, 95), (1130, 62), (1172, 655), (112, 672)]
    dst = np.float32(tilt) + np.float32([dx + 40, 40])
    M = cv2.getPerspectiveTransform(np.float32([[0, 0], [1000, 0], [1000, 600], [0, 600]]), dst)
    size = (W + 80, H + 80)
    m = cv2.warpPerspective(np.ones((600, 1000), np.float32), M, size)[..., None]
    shadow = cv2.GaussianBlur(
        cv2.warpAffine(m[..., 0], np.float32([[1, 0, 10], [0, 1, 26]]), size), (0, 0), 20
    )[..., None]
    scene = scene * (1 - 0.5 * shadow)
    return (
        scene * (1 - m)
        + cv2.warpPerspective(img, M, size, flags=cv2.INTER_AREA).astype(np.float32) * m
    )


def ease(t):
    """動き始めと終わりをゆっくりにする。0〜1 を 0〜1 にする。"""
    return t * t * (3 - 2 * t)


x = y = 0.0
for i, img in enumerate(papers):
    still = put(desk, img, 0) * light[..., None]
    for n in range(int(HOLD * FPS)):
        t = n / FPS
        x = 0.94 * x + rng.normal(0, 0.35)
        y = 0.94 * y + rng.normal(0, 0.35)
        if t < MOVE:  # 前の紙が左へ出て、次の紙が右から入る
            k = ease(t / MOVE)
            s = put(put(desk, papers[i - 1], -1500 * k), img, 1500 * (1 - k)) * light[..., None]
            s = cv2.blur(s, (max(1, int(70 * np.sin(np.pi * t / MOVE))), 1))
        else:
            s = still
        f = cv2.warpAffine(s, np.float32([[1, 0, x - 40], [0, 1, y - 40]]), (W, H))
        out.stdin.write(np.clip(f + rng.normal(0, 2.5, f.shape), 0, 255).astype(np.uint8).tobytes())
out.stdin.close()
assert out.wait() == 0
