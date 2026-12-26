FROM python:3.12-slim
# rapidocr は GUI 用の OpenCV を入れるので、画面なしで動く版に替える
RUN pip install --no-cache-dir rapidocr==3.10.1 onnxruntime==1.32.0 && pip uninstall -y opencv-python && pip install --no-cache-dir opencv-python-headless
WORKDIR /app
COPY . .
ENV PYTHONUNBUFFERED=1
CMD ["python", "app.py"]
