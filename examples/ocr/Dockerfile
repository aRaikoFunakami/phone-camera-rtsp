FROM python:3.14-slim
# rapidocr は GUI 用の OpenCV を入れるので、画面なしで動く版に替える
RUN pip install --no-cache-dir rapidocr==3.10.1 onnxruntime==1.32.0 \
 && pip uninstall -y opencv-python \
 && pip install --no-cache-dir opencv-python-headless==5.1.0.95
WORKDIR /app
COPY . .
# スマホを待つ間、「まだ映像が無い」という FFmpeg の文を毎秒出さない
ENV PYTHONUNBUFFERED=1 OPENCV_LOG_LEVEL=ERROR OPENCV_FFMPEG_LOGLEVEL=-8
CMD ["python", "app.py"]
