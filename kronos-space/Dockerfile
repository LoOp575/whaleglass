FROM python:3.10-slim

WORKDIR /app

# libssl untuk requests/hf_hub (https) — minimal image
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# torch CPU dulu (jauh lebih kecil daripada wheel default yang bawa CUDA)
RUN pip install --no-cache-dir torch --index-url https://download.pytorch.org/whl/cpu

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# kode Kronos (vendored dari github.com/shiyu-coder/Kronos, MIT)
COPY model/ ./model/
COPY app.py .

EXPOSE 7860
CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "7860"]
