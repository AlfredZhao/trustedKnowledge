FROM python:3.12-slim

ARG APP_VERSION=development
ARG GIT_COMMIT=unknown
ARG BUILD_TIME=unknown

LABEL org.opencontainers.image.source="https://github.com/AlfredZhao/trustedKnowledge" \
      org.opencontainers.image.version="${APP_VERSION}" \
      org.opencontainers.image.revision="${GIT_COMMIT}" \
      org.opencontainers.image.created="${BUILD_TIME}"

ENV PYTHONDONTWRITEBYTECODE=1 \
    TK_CONFIG_DIR=/app/tk-config \
    PYTHONUNBUFFERED=1 \
    TRUSTED_KNOWLEDGE_APP_VERSION="${APP_VERSION}" \
    TRUSTED_KNOWLEDGE_GIT_COMMIT="${GIT_COMMIT}" \
    TRUSTED_KNOWLEDGE_BUILD_TIME="${BUILD_TIME}" \
    TRUSTED_KNOWLEDGE_DEPLOYMENT_MODE="container" \
    TRUSTED_KNOWLEDGE_REQUIRE_DATABASE_SCHEMA_VERSION="true"

WORKDIR /app/backend

RUN apt-get update && apt-get install -y --no-install-recommends fonts-noto-cjk \
    && rm -rf /var/lib/apt/lists/*

COPY backend/requirements.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt

COPY backend /app/backend
COPY frontend/template /app/frontend/template
COPY CHANGELOG.md /app/CHANGELOG.md
COPY scripts/tk.py /usr/local/bin/tk

RUN groupadd --system --gid 10001 app \
    && useradd --system --uid 10001 --gid app --home-dir /app app \
    && mkdir -p /app/backend/data/media /app/backend/data/skills /app/logs \
    && mkdir -m 700 /app/tk-config \
    && chmod 755 /usr/local/bin/tk \
    && chown -R app:app /app

USER app

EXPOSE 8022

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8022"]

