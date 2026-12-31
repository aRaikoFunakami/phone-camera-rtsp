"""概要: スマホの映像を読む最短の例。CAMERA_URL は .env の READER_PASS を使って作る(README を参照)。"""

import os
import time

import cv2

while True:
    cap = cv2.VideoCapture(os.environ["CAMERA_URL"])
    while cap.isOpened():
        ok, frame = cap.read()
        if not ok:  # スマホを替えたときなどに途切れる。開き直せば続きが届く
            break
        print(frame.shape, flush=True)
    cap.release()
    time.sleep(1)
