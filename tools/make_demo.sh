#!/bin/bash
# 概要: 見本の映像を作り直す(tools/make_demo.py を参照)
set -euo pipefail; cd "$(dirname "$0")/.."
docker build -q -t phone-camera-rtsp-tools - >/dev/null <<'D'
FROM python:3.14-slim
RUN apt-get update -qq && apt-get install -y -qq --no-install-recommends ffmpeg fonts-ipafont-gothic >/dev/null && pip install -q numpy pillow opencv-python-headless
D
docker run --rm -v "$PWD/tools/make_demo.py:/make_demo.py:ro" -v "$PWD/examples/ocr:/out" phone-camera-rtsp-tools python /make_demo.py
