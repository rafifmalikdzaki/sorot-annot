# syntax=docker/dockerfile:1
# Multi-stage non-root container for Sorot FastAPI + MCP Agent Service

FROM python:3.12-slim AS builder
WORKDIR /build
RUN python -m venv /opt/venv
ENV PATH="/opt/venv/bin:$PATH"
RUN pip install --no-cache-dir --upgrade pip fastapi uvicorn httpx

FROM python:3.12-slim AS runtime
RUN groupadd -r sorot && useradd -r -g sorot sorot
COPY --from=builder /opt/venv /opt/venv
ENV PATH="/opt/venv/bin:$PATH"
WORKDIR /app
COPY --chown=sorot:sorot services/agent /app/services/agent
USER sorot
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health')"
CMD ["uvicorn", "services.agent.app:app", "--host", "0.0.0.0", "--port", "8000"]
