# Cadence

Lean self-hosted personal running & training web app, designed for a single-user OVH VPS.

**PR 1 (`feat/backend-core`)** delivers the production backend foundation: FastAPI + Postgres 18, Argon2id session auth, Fernet encryption-at-rest, CSV/`.fit` ingestion with dedup upsert, PR engine, annual heatmap, and JSON export.

Frontend (PR 2) and live Garmin Personal API sync (PR 3) are intentionally out of scope here.

## Architecture

```
Internet → Caddy (TLS :443) → 127.0.0.1:8000 FastAPI
                              127.0.0.1:5432 Postgres 18
                              daily pg_dump → ./backups/
```

| Layer | Stack |
| --- | --- |
| API | Python 3.12, FastAPI, SQLAlchemy 2 (async), Alembic |
| Auth | Argon2id password + server-backed `HttpOnly` session cookies |
| Secrets at rest | Fernet (`integration_credentials.ciphertext`) |
| Ingest | Garmin Connect Activities CSV + `.fit` via `fitdecode` |
| Deploy | Multi-stage non-root Docker, compose bound to loopback, Caddy |

### Dedup upsert

Activities match on `garmin_activity_id` when present, else `(start_time, distance_m)` within tight tolerance. Uploading a `.fit` after a CSV summary **upgrades the same row** (attaches streams / richer metrics) instead of duplicating.

### Core schema

`users`, `sessions`, `activities`, `activity_streams` (JSONB splits + series), `personal_records`, `training_plans`, `training_plan_sessions`, `daily_health`, `integration_credentials`.

### API surface (`/api/v1`)

| Method | Path | Auth |
| --- | --- | --- |
| GET | `/health` | public |
| POST | `/auth/login`, `/auth/logout` | public |
| GET | `/auth/me` | session |
| POST | `/imports/csv`, `/imports/fit` | session |
| GET | `/activities`, `/activities/{id}` | session |
| GET | `/prs` | session |
| GET | `/analytics/heatmap?year=YYYY` | session |
| GET | `/export/json` | session |

## Local development

### Prerequisites

- Python 3.12+
- Postgres 18 (local or via compose)

### Setup

```bash
python -m venv .venv
source .venv/bin/activate
pip install -e ".[dev]"

cp .env.example .env
# Set SECRET_KEY and generate FERNET_KEY:
python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"

# Start Postgres (example)
docker compose up -d db

alembic upgrade head
cadence bootstrap-owner --username florian
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

### Tests / lint

```bash
ruff check app tests
mypy app
pytest -q
```

CI (`.github/workflows/ci.yml`) runs the same checks against a Postgres 18 service container.

## OVH deployment overview

1. Point DNS at the VPS; set `CADENCE_DOMAIN` / edit `Caddyfile`.
2. Copy `.env.example` → `.env` with strong `SECRET_KEY`, `FERNET_KEY`, and `POSTGRES_PASSWORD`. Set `COOKIE_SECURE=true`.
3. `docker compose up -d` — app & Postgres listen on `127.0.0.1` only; Caddy publishes 80/443.
4. `docker compose exec app cadence bootstrap-owner --username <you>`
5. `docker compose exec app alembic upgrade head`
6. Backups land in `./backups/` via `scripts/backup_pg.sh` (retention from `BACKUP_RETENTION_DAYS`).

## Explicitly deferred

- WebAuthn Passkeys
- `ai_proposals` / AI coaching
- Read-only MCP server
- Frontend SPA (PR 2)
- Garmin Personal API HTTP sync (PR 3)
