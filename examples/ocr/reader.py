"""概要: 最新のコマから文字を読み続ける。画面に出す値は、すべてこの Reader が持つ。"""

import logging
import os
import time

import numpy as np

from chooser import Choice, Chooser
from results import normalize

MIN_SCORE = float(os.environ.get("SCORE", "0.8"))  # 読み取りの確からしさの下限
CHECKS_PER_SECOND = 10  # コマを見に行く回数の上限
MAX_HISTORY = 200


def load_ocr():
    """RapidOCR を用意する。最初の 1 回は遅いので、白い画像を読ませて先に済ませる。"""
    from rapidocr import RapidOCR  # 読み込みに数秒かかる。画面は、それを待たずに開けるようにする

    logging.disable(logging.WARNING)
    ocr = RapidOCR(
        params={
            "EngineConfig.onnxruntime.intra_op_num_threads": 4,
            "EngineConfig.onnxruntime.inter_op_num_threads": 1,
            "Global.log_level": "error",
            "Global.use_cls": False,  # 上下が逆さの行は読まない
            "Det.limit_type": "max",
            "Det.limit_side_len": 640,  # 長い辺をここまで縮めてから、文字の場所を探す
        }
    )
    ocr(np.full((720, 1280, 3), 255, np.uint8))
    return ocr


class Reader:
    """send_note には、スマホに出す文を送る関数を渡す。スマホがなければ None。"""

    def __init__(self, video, results, send_note=None):
        self.video = video
        self.results = results
        self._send_note = send_note
        self._sent_note = None
        self._chooser = Chooser()

        # 画面に出す値
        self.boxes = []  # 印を付ける行。{"t": 文字, "p": 四隅の座標}
        self.size = (1280, 720)
        self.read_ms = 0
        self.history = []  # 最近のコマの扱い(Choice)
        self.checked = 0  # これまでに見たコマの数

    @property
    def is_moving(self) -> bool:
        return self._chooser.is_moving

    def run(self):
        ocr = load_ocr()
        print("OCR ready", flush=True)
        last_frame = None
        checked_at = 0.0
        while True:
            time.sleep(max(0.005, checked_at + 1 / CHECKS_PER_SECOND - time.time()))
            frame = self.video.frame
            if self.video.state != "live":
                self._forget()
                continue
            if frame is last_frame:
                continue
            last_frame = frame
            checked_at = time.time()
            self._check(frame, checked_at, ocr)
            self._tell_phone()

    def _forget(self):
        """映像がない間は、前の映像の結果を残さない。"""
        self.boxes = []
        self.results.previous_lines = set()
        self._chooser.reset()
        self._sent_note = None

    def _check(self, frame, now, ocr):
        self.size = frame.shape[1], frame.shape[0]
        choice = self._chooser.choose(frame, now, self.results.read_again)
        if choice == Choice.READ:
            self._read(frame, ocr)
        elif choice == Choice.MOVING:
            self.boxes = []  # 文字の位置がずれるので、印を消す
        self.history = [*self.history[-(MAX_HISTORY - 1) :], choice]
        self.checked += 1

    def _read(self, frame, ocr):
        self.results.read_again = False
        started_at = time.time()
        result = ocr(frame)
        self.read_ms = round((time.time() - started_at) * 1000)

        lines = usable_lines(result)
        before = self.results.previous_lines
        confirmed = self.results.add([text for text, _ in lines])
        self.boxes = [
            {"t": text, "p": np.round(corners).astype(int).tolist()}
            for text, corners in lines
            if text in confirmed
        ]
        self._chooser.finish_reading(is_steady=self.results.previous_lines == before)

    def _tell_phone(self):
        """スマホに出す文を、変わったときだけ送る。"""
        if self._chooser.is_moving:
            note = ("動いています。少し止めてください", True)
        elif self.boxes:
            note = (f"{len(self.boxes)}行 読めました", False)
        else:
            note = ("文字に向けてください", False)
        if self._send_note and note != self._sent_note:
            self._sent_note = note
            self._send_note(*note)


def usable_lines(result) -> list:
    """RapidOCR の結果から、確からしい行の (文字, 四隅の座標) を取り出す。1 文字だけの行は、汚れのことが多いので捨てる。"""
    if result.txts is None or result.boxes is None:
        return []
    return [
        (text, corners)
        for text, corners, score in zip(result.txts, result.boxes, result.scores)
        if score >= MIN_SCORE and len(normalize(text)) > 1
    ]
