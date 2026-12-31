"""概要: Mac の画面に出た QR コードの画像を読み、発行した URL と同じかを確かめる。画像はブラウザのテストが撮る。

OCR の画面の QR コードは、角の目印を丸くしてある。スマホでは読めるが、OpenCV では見つけられない。
そこで、目印だけを標準の四角い形に描き直してから読む。確かめるのは、中身が正しいこと。
"""

import cv2
import numpy as np

EYE = 7  # 角の目印の大きさ(マスの数)


def draw_standard_eyes(image):
    """緑の丸い目印を、黒い四角の目印に置き換える。"""
    blue, green, red = (image[:, :, i].astype(int) for i in range(3))
    rows, columns = np.where((green - red > 50) & (blue - red > 40))
    left, right, top, bottom = columns.min(), columns.max() + 1, rows.min(), rows.max() + 1
    count = 33  # この長さの URL では、縦横 33 マスになる
    cell = (right - left) / count
    for x, y in ((0, 0), (count - EYE, 0), (0, count - EYE)):
        for inset, color in ((0, 0), (1, 255), (2, 0)):
            start = (round(left + (x + inset) * cell), round(top + (y + inset) * cell))
            end_x = round(left + (x + EYE - inset) * cell) - 1
            end_y = round(top + (y + EYE - inset) * cell) - 1
            cv2.rectangle(image, start, (end_x, end_y), (color,) * 3, -1)
    return image


for name, has_round_eyes in (("qr-ocr", True), ("qr-only", False)):
    with open(f"/repo/tests/out/{name}.txt") as file:
        want = file.read()
    image = cv2.imread(f"/repo/tests/out/{name}.png")
    if has_round_eyes:
        image = draw_standard_eyes(image)
    got, _, _ = cv2.QRCodeDetector().detectAndDecode(image)
    assert got == want, f"{name}: 読めた内容が違う({len(got)} 文字)"
    print(f"{name}: 発行した URL と同じ")
