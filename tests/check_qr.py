"""概要: Mac の画面に出た QR コードの画像を読み、発行した URL と同じかを確かめる。画像はブラウザのテストが撮る。"""

import cv2

for name in ("qr-ocr", "qr-only"):
    with open(f"/repo/tests/out/{name}.txt") as file:
        want = file.read()
    got, _, _ = cv2.QRCodeDetector().detectAndDecode(cv2.imread(f"/repo/tests/out/{name}.png"))
    assert got == want, f"{name}: 読めた内容が違う({len(got)} 文字)"
    print(f"{name}: 発行した URL と同じ")
