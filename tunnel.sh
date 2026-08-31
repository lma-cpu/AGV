#!/bin/bash
set -e

# Resolve to the repo root regardless of where the script is invoked from.
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"

echo "=== HarborFlow — Cloudflare Quick Tunnel ==="
echo "Starts backend + frontend, then creates a public https://*.trycloudflare.com URL."
echo "Keep this terminal open for the whole demo — closing it stops the site."
echo ""

# Backend
source backend/.venv/bin/activate
uvicorn backend.main:app --host 127.0.0.1 --port 8000 &
BACKEND_PID=$!
echo "  Backend  -> http://localhost:8000 (pid $BACKEND_PID)"

# Frontend
npm run dev --prefix frontend &
FRONTEND_PID=$!
echo "  Frontend -> http://localhost:5173 (pid $FRONTEND_PID)"

trap "kill $BACKEND_PID $FRONTEND_PID 2>/dev/null; exit" SIGINT SIGTERM

# Wait until the frontend is reachable before creating the tunnel
echo ""
echo "Waiting for the frontend to come up..."
until curl -s -o /dev/null http://localhost:5173; do sleep 1; done
echo "Frontend is up."
echo ""

# Public tunnel (quick tunnel, no Cloudflare account needed)
echo "Creating tunnel — copy the https://*.trycloudflare.com URL below:"
echo ""
cloudflared tunnel --url http://localhost:5173
