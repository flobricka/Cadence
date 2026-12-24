# Cadence

Lean self-hosted personal running & training web app, designed for a single-user OVH VPS.

**PR 6 (`feat/readonly-mcp`)** adds a scoped, strictly read-only MCP server: `mcp_tokens` schema, session-authenticated token management, Bearer-gated `/mcp` JSON-RPC tools, and Sync & Settings UI — never unauthenticated on public HTTPS.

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
| MCP | Separate auth surface: `MCP_ENABLED` gate + scoped `cad_mcp_…` Bearer tokens (SHA-256 at rest) |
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
| GET | `/dashboard/archive` | session |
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

| Tool | Required scope | Notes |
| --- | --- | --- |
| `list_activities` | `read:activities` | |
| `get_activity` | `read:activities` | |
| `get_prs` | `read:prs` | |
| `get_heatmap` | `read:activities` | |
| `get_training_plan` | `read:plans` | |
| `get_daily_health` | `read:health` | |
| `push_session_to_garmin` | `write:plans` | Requires `MCP_WRITE_ENABLED=true` |
| `push_week_to_garmin` | `write:plans` | Requires `MCP_WRITE_ENABLED=true` |

Tokens are created in **Sync & Settings**; plaintext is shown once; only SHA-256 digests are stored.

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

1. **Overview** (`/`): the year track, this week against the plan, race goals, latest activities, aerobic efficiency, archive by month and sport
2. **Races** (`/kpis`): 5K / 10K / half against the 2027 goals as lanes, pace band, longest activity and biggest climb
3. **Activities** (`/activities`): by month, filtered by sport; each one replays on its route with linked pace, heart-rate and elevation charts, zones and splits
4. **Plan** (`/plan`): current week, coaching suggestions (review before apply), session calendar, road to the 2027 half
5. **Settings** (`/sync`): Garmin Personal API, **Garmin Workout Push**, sync, CSV/FIT import, JSON export, passkeys, MCP tokens, appearance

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
3. Leave `MCP_ENABLED=false` unless you intentionally enable the MCP surface.
   Keep `MCP_WRITE_ENABLED=false` unless you need write tools (Garmin push).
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
