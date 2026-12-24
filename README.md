# Cadence

Lean self-hosted personal running & training web app, designed for a single-user OVH VPS.

Scoped MCP server: `mcp_tokens` schema, session-authenticated token management, Bearer-gated `/mcp` JSON-RPC tools (read by default; write tools opt-in via `MCP_WRITE_ENABLED`), and Sync & Settings UI — never unauthenticated on public HTTPS.

## Architecture

```
Internet → Caddy (TLS :443)
             ├─ /*          → static SPA (/srv)
             ├─ /api/*      → 127.0.0.1:8000 FastAPI (session cookie)
             └─ /mcp        → 127.0.0.1:8000 FastAPI (scoped Bearer; MCP_ENABLED)
           Postgres 18 on 127.0.0.1:5432
           daily pg_dump → ./backups/
```

| Layer | Stack |
| --- | --- |
| UI | Vite + React + TypeScript, Archivo, light/dark tokens |
| API | Python 3.12, FastAPI, SQLAlchemy 2 (async), Alembic |
| Auth | Argon2id password + WebAuthn passkeys + server-backed `HttpOnly` session cookies |
| MCP | Separate auth surface: `MCP_ENABLED` + optional `MCP_WRITE_ENABLED` + scoped `cad_mcp_…` Bearer tokens (SHA-256 at rest) |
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
| GET | `/analytics/heatmap?year=YYYY&sport=running\|cycling` (sport optional) | session |
| GET | `/activities/{id}/rivals` (latest and fastest earlier run of about the same length) | session |
| GET / PATCH | `/settings` (race goals, colours, motion, units, overview layout) | session |
| GET | `/dashboard/archive` | session |
| GET | `/training-plans`, `/training-plans/{id}` | session |
| PATCH | `/training-plans/{id}/sessions` (move unfinished sessions, all or none) | session |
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
| GET | `/garmin-push/status` | session |
| POST | `/garmin-push/connect` | session |
| POST | `/garmin-push/verify-mfa` | session |
| POST | `/garmin-push/import-token` | session |
| DELETE | `/garmin-push/connection` | session |
| POST | `/plans/sessions/{id}/push-garmin` | session |
| POST | `/plans/{id}/weeks/{n}/push-garmin` | session |
| GET / POST / DELETE | `/mcp/tokens`, `/mcp/tokens/{id}` | session |

### MCP (`/mcp`)

| Method | Path | Auth |
| --- | --- | --- |
| POST | `/mcp` | `MCP_ENABLED=true` **and** `Authorization: Bearer cad_mcp_…` |

JSON-RPC 2.0 methods: `initialize`, `tools/list`, `tools/call`, `ping`.

| Tool | Required scope | Gate |
| --- | --- | --- |
| `list_activities` | `read:activities` | `MCP_ENABLED` |
| `get_activity` | `read:activities` | `MCP_ENABLED` |
| `get_prs` | `read:prs` | `MCP_ENABLED` |
| `get_heatmap` | `read:activities` | `MCP_ENABLED` |
| `get_training_plan` | `read:plans` | `MCP_ENABLED` |
| `get_daily_health` | `read:health` | `MCP_ENABLED` |
| `update_activity` | `write:activities` | `MCP_ENABLED` + `MCP_WRITE_ENABLED` |
| `create_coaching_proposal` | `write:coaching` | `MCP_ENABLED` + `MCP_WRITE_ENABLED` |
| `upsert_training_plan` | `write:plans` | `MCP_ENABLED` + `MCP_WRITE_ENABLED` |
| `push_session_to_garmin` | `write:plans` | `MCP_ENABLED` + `MCP_WRITE_ENABLED` |
| `push_week_to_garmin` | `write:plans` | `MCP_ENABLED` + `MCP_WRITE_ENABLED` |

Write tools are omitted from `tools/list` when `MCP_WRITE_ENABLED=false` (default) and `tools/call` returns JSON-RPC `-32003` with `"MCP write tools are disabled"`. Coaching proposals are always review-before-apply (never auto-applied). Tokens are created in **Sync & Settings**; plaintext is shown once; only SHA-256 digests are stored.

### Garmin Workout Push (OVH IP fallback)

Garmin SSO sometimes blocks datacenter IPs. On a home computer:

```bash
pip install 'garminconnect>=0.3.22'
python scripts/export_garmin_tokens.py --out garmin_tokens.json
```

Then in **Sync & settings → Garmin Workout Push**, paste or upload the JSON
(or `--base64` output). Cadence encrypts it with `FERNET_KEY` and never echoes
the raw tokens. Session passwords are never stored.

### SPA views

1. **Overview** (`/`): the year track by distance, time or climb, with a runner you can take back to any day; below it, blocks you arrange yourself (this week, twelve weeks, race goals, latest, aerobic efficiency, archive)
2. **Races** (`/kpis`): 5K / 10K / half against your goals as lanes, goal times and race days you set there, pace band, longest activity and biggest climb
3. **Activities** (`/activities`): by month, filtered by sport; each one replays on its route, alone or against last time, your old best or goal pace, with linked pace, heart-rate and elevation charts, zones and splits
4. **Plan** (`/plan`): current week, coaching suggestions (review before apply), session calendar where sessions move by drag, arrows or keyboard, road to the half
5. **Settings** (`/sync`): Garmin Personal API, **Garmin Workout Push**, sync, CSV/FIT import, JSON export, passkeys, MCP tokens, colours, motion and units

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
npm run demo  # same interface on invented sample data, no backend needed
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
2. Copy `.env.example` → `.env` with strong `SECRET_KEY`, `FERNET_KEY`, and `POSTGRES_PASSWORD` (compose fails closed if unset). Set `COOKIE_SECURE=true` and `CADENCE_DOMAIN`. For `APP_ENV=production`, placeholder secrets and `COOKIE_SECURE=false` are rejected at startup.
3. Leave `MCP_ENABLED=false` (and `MCP_WRITE_ENABLED=false`) unless you intentionally enable the MCP surface.
4. `docker compose up -d --build` — builds SPA into the Caddy image; app & Postgres listen on `127.0.0.1` only. Postgres 18 data volume mounts at `/var/lib/postgresql` (not `.../data`).
5. `docker compose exec app alembic upgrade head`
6. `docker compose exec app cadence bootstrap-owner --username <you>`
7. Backups land in `./backups/` via `scripts/backup_pg.sh`.

### Safe MCP deployment options (Euclid guardrail)

Never expose `/mcp` unauthenticated on public HTTPS. Prefer one of:

1. **Scoped Bearer over HTTPS (default Caddy `/mcp` handle)**  
   Set `MCP_ENABLED=true`, create a token in Sync & Settings, and configure the MCP client with:
   `Authorization: Bearer cad_mcp_…` against `https://your.domain/mcp`.  
   Revoke tokens immediately if leaked. Keep scopes minimal.

2. **Localhost-only**  
   Keep `MCP_ENABLED=true` on the app bound to `127.0.0.1:8000`, comment out the Caddy `/mcp*` handle, and point clients at `http://127.0.0.1:8000/mcp` with a Bearer token (still required).

3. **Tailscale-only**  
   Serve Cadence on a Tailscale IP / MagicDNS hostname and do not publish MCP to the public internet. Bearer tokens remain mandatory when `MCP_ENABLED=true`.
