FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    KERAS_BACKEND=torch \
    GRADIO_SERVER_NAME=0.0.0.0 \
    PORT=7860

WORKDIR /app

COPY requirements-render.txt .
RUN pip install --no-cache-dir -r requirements-render.txt

COPY app/app.py ./app/app.py
COPY app/__init__.py ./app/__init__.py
COPY artifacts/pneumonia_vgg16_nihcxr14.keras ./artifacts/pneumonia_vgg16_nihcxr14.keras
COPY artifacts/pneumonia_vgg16_training_report.json ./artifacts/pneumonia_vgg16_training_report.json

EXPOSE 7860

CMD ["python", "-u", "-m", "app.app"]
