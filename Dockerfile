# ---------------------------------------------------------------------------
# HarborFlow — single-service image for Railway / any container host.
#
# Stage 1: build the React frontend with Node.
# Stage 2: Python runtime + SWI-Prolog (for the Prolog dispatch KB), the
#          FastAPI backend, and the built frontend served statically.
# ---------------------------------------------------------------------------

# --- Stage 1: frontend build -------------------------------------------------
FROM node:20-alpine AS frontend
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# --- Stage 2: backend runtime ------------------------------------------------
FROM python:3.12-slim

# SWI-Prolog for the Prolog dispatch policy (backend/prolog.py). Kept in one
# layer with a cleanup so the final image stays small.
RUN apt-get update \
    && apt-get install -y --no-install-recommends swi-prolog \
    && rm -rf /var/lib/apt/lists/*

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1

WORKDIR /app

COPY backend/requirements.txt ./backend/requirements.txt
RUN pip install --no-cache-dir -r backend/requirements.txt

COPY backend/ ./backend/
COPY --from=frontend /app/frontend/dist ./frontend/dist

# Railway injects $PORT; default to 8000 for local `docker run`.
ENV PORT=8000
EXPOSE $PORT

CMD ["sh", "-c", "uvicorn backend.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
