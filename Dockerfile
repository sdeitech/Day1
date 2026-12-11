FROM node:20-slim AS frontend-build

WORKDIR /frontend
COPY frontend/package.json frontend/package-lock.json* ./
RUN npm install
COPY frontend/ .
RUN npm run build
# vite.config.js outDir is ../web/dist relative to /frontend, i.e. /web/dist

FROM python:3.12-slim AS base

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    LITELLM_LOCAL_MODEL_COST_MAP=True

WORKDIR /app

COPY backend/requirements.txt backend/requirements.txt
RUN pip install --no-cache-dir -r backend/requirements.txt

COPY backend/ backend/
# Mirrors the repo layout (backend/ and web/ as siblings) so
# booking_agent/web.py's repo-root-relative lookup of web/dist still
# resolves correctly inside the image.
COPY --from=frontend-build /web/dist/ web/dist/

RUN useradd --create-home --uid 1000 agent \
    && chown -R agent:agent /app
USER agent

WORKDIR /app/backend
EXPOSE 8000

# ANTHROPIC_API_KEY, BOOKING_AGENT_MODEL, and BOOKING_AGENT_DOMAIN must
# be supplied at runtime (e.g. `docker run --env-file .env`), never
# baked into the image. BOOKING_AGENT_DOMAIN selects one of clinic
# (default), hotel, or florist; override with `--domain <name>`.
#
# Default entrypoint runs the CLI. To run the web frontend+backend
# together instead (the React build above is served by the same
# process as the API, so this one container is both):
#   docker run --rm --env-file backend/.env -p 8000:8000 --entrypoint python \
#     booking-agent webapp.py --host 0.0.0.0 --port 8000
# Or simply: `docker compose up --build` (see docker-compose.yml),
# which runs exactly that by default.
ENTRYPOINT ["python", "cli.py"]
