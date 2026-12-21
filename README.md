# Cadence

Lean self-hosted personal running & training web app, designed for a single-user OVH VPS.

**PR 5 (`feat/ai-proposals`)** adds review-before-apply AI coaching proposals: `ai_proposals` schema, deterministic local analyzer (no external LLM keys), accept/reject/undo with atomic plan snapshots, and Training Plan UI wiring.

## Architecture

```
Internet → Caddy (TLS :443)
             ├─ /*          → static SPA (/srv)
             └─ /api/*      → 127.0.0.1:8000 FastAPI
           Postgres 18 on 127.0.0.1:5432
           daily pg_dump → ./backups/
```

| Layer | Stack |
| --- | --- |
| UI | Vite + React + TypeScript, Inter, light/dark semantic tokens |
| API | Python 3.12, FastAPI, SQLAlchemy 2 (async), Alembic |
| Auth | Argon2id password + WebAuthn passkeys + server-backed `HttpOnly` session cookies |
| Secrets at rest | Fernet (`integration_credentials.ciphertext`) |
| Ingest | Garmin Connect Activities CSV + `.fit` via `fitdecode` |
| Deploy | Multi-stage non-root Docker (Node + Python + Caddy), loopback binds |

### API surface (`/api/v1`)

| Method | Path | Auth |
| --- | --- | --- |
| GET | `/health` | public |
| POST | `/auth/login`, `/auth/logout` | public |
| POST | `/auth/passkeys/login/options`, `/auth/passkeys/login/verify` | public |
| POST | `/auth/passkeys/register/options`, `/auth/passkeys/register/verify` | session |
| GET / DELETE | `/auth/passkeys`, `/auth/passkeys/{id}` | session |
| GET | `/auth/me` | session |
| POST | `/imports/csv`, `/imports/fit` | session |
| GET | `/activities`, `/activities/{id}` | session |
| GET | `/prs` | session |
| GET | `/analytics/heatmap?year=YYYY` | session |
| GET | `/training-plans`, `/training-plans/{id}` | session |
| GET | `/coaching/proposals` | session |
| POST | `/coaching/proposals` | session |
| POST | `/coaching/proposals/generate` | session |
| POST | `/coaching/proposals/{id}/accept` | session |
| POST | `/coaching/proposals/{id}/reject` | session |
| POST | `/coaching/proposals/{id}/undo` | session |
| GET | `/export/json` | session |
| GET | `/integrations/garmin/status` | session |
| POST | `/integrations/garmin/key` | session |
| DELETE | `/integrations/garmin/key` | session |
| POST | `/integrations/garmin/sync` | session |

### SPA views

1. **Dashboard** — KPI strip, monthly/weekly trends, year heatmap, recent activities  
2. **KPIs & PRs** — 5K / 10K / HM vs 2027 targets, longest run, biggest climb  
3. **Activity detail** — summary, GPS track, pace/HR/elevation streams, splits  
4. **Training plan** — active rebuild table, coaching proposals (review-before-apply), collapsible blocks  
5. **Sync & Settings** — Garmin Personal API connect/rotate/disconnect, Sync now, CSV/FIT upload, JSON export, passkey management, theme toggle  

## Local development

### Backend

```bash
python -m venv .venv
source .venv/bin/activate
pip install -e ".[dev]"

cp .env.example .env
# Set SECRET_KEY and generate FERNET_KEY:
python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"

docker compose up -d db
alembic upgrade head
cadence bootstrap-owner --username florian
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

### Frontend

```bash
cd frontend
npm ci
npm run dev   # proxies /api → http://127.0.0.1:8000
```

### Checks

```bash
# Backend
ruff check app tests
mypy app
pytest -q

# Frontend
cd frontend
npm run typecheck
npm run lint
npm test
npm run build
```

## OVH deployment overview

1. Point DNS at the VPS; set `CADENCE_DOMAIN` in `.env`.
2. Copy `.env.example` → `.env` with strong `SECRET_KEY`, `FERNET_KEY`, and `POSTGRES_PASSWORD`. Set `COOKIE_SECURE=true`.
3. `docker compose up -d --build` — builds SPA into the Caddy image; app & Postgres listen on `127.0.0.1` only.
4. `docker compose exec app alembic upgrade head`
5. `docker compose exec app cadence bootstrap-owner --username <you>`
6. Backups land in `./backups/` via `scripts/backup_pg.sh`.

## Explicitly deferred

- Read-only MCP server
