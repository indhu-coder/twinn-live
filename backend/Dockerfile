# Twinn Live backend image — used for BOTH the web service and the
# Celery worker service on Railway/Render/Fly/VPS. Same image,
# different start command per service (see DEPLOY-WEB-GUIDE.md):
#   web:    uvicorn app.main:app --host 0.0.0.0 --port $PORT
#   worker: celery -A app.celery_app:celery_app worker -B --loglevel=info
# (-B embeds Beat in the worker: run exactly ONE worker replica.)
FROM python:3.12-slim

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PIP_NO_CACHE_DIR=1

WORKDIR /app

COPY pyproject.toml ./
COPY app ./app
COPY alembic ./alembic
COPY alembic.ini ./
COPY scripts ./scripts

RUN pip install --upgrade pip && pip install .

# Hosts inject PORT; default 8000 for local docker runs.
EXPOSE 8000
CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
