"""Garmin Workout Push — connect, MFA, token-bundle import, upload & schedule."""

from __future__ import annotations

import base64
import json
import logging
import secrets
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from typing import Any, Literal, cast

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models.garmin_push import GarminPushConnection
from app.models.training_plan import TrainingPlan, TrainingPlanSession
from app.security.crypto import CryptoError, decrypt_bytes, encrypt_bytes
from app.services.garmin.redact import assert_no_plaintext, redact_text, safe_error_message
from app.services.garmin_workout_builder import build_workout_json as build_workout_json
from app.services.training_plan_order import planned_date

logger = logging.getLogger(__name__)

PushStatus = Literal["connected", "pending_mfa", "expired", "disconnected"]
PushSource = Literal["credentials", "token_bundle"]

MFA_TICKET_TTL = timedelta(minutes=15)


class GarminPushError(Exception):
    """User-facing Garmin Workout Push failure."""

    def __init__(self, detail: str, *, status_code: int = 400) -> None:
        self.detail = detail
        self.status_code = status_code
        super().__init__(detail)


@dataclass
class StoredPushPayload:
    """Decrypted connection payload (tokens and/or pending MFA client_state)."""

    kind: Literal["tokens", "mfa"]
    tokens_json: str | None = None
    client_state: dict[str, Any] | None = None
    email_hint: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "kind": self.kind,
            "tokens_json": self.tokens_json,
            "client_state": self.client_state,
            "email_hint": self.email_hint,
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> StoredPushPayload:
        kind = data.get("kind")
        if kind not in {"tokens", "mfa"}:
            raise ValueError("Invalid Garmin push payload kind")
        return cls(
            kind=cast(Literal["tokens", "mfa"], kind),
            tokens_json=data.get("tokens_json"),
            client_state=data.get("client_state"),
            email_hint=data.get("email_hint"),
        )


def _encrypt_payload(payload: StoredPushPayload) -> bytes:
    raw = json.dumps(payload.to_dict(), separators=(",", ":")).encode("utf-8")
    return encrypt_bytes(raw)


def _decrypt_payload(ciphertext: bytes) -> StoredPushPayload:
    raw = decrypt_bytes(ciphertext)
    data = json.loads(raw.decode("utf-8"))
    if not isinstance(data, dict):
        raise ValueError("Invalid Garmin push credential payload")
    return StoredPushPayload.from_dict(data)


def _secrets_from_payload(payload: StoredPushPayload | None) -> list[str]:
    secrets_list: list[str] = []
    if payload is None:
        return secrets_list
    if payload.tokens_json:
        secrets_list.append(payload.tokens_json)
        try:
            parsed = json.loads(payload.tokens_json)
            for key in ("di_token", "di_refresh_token", "access_token", "refresh_token"):
                value = parsed.get(key)
                if isinstance(value, str) and value:
                    secrets_list.append(value)
        except (json.JSONDecodeError, AttributeError, TypeError):
            pass
    if payload.client_state:
        secrets_list.append(json.dumps(payload.client_state, separators=(",", ":")))
    # Ignore tiny fragments — they false-positive against ordinary response text.
    return [s for s in secrets_list if s and len(s) >= 8]


async def get_connection_row(session: AsyncSession) -> GarminPushConnection | None:
    result = await session.execute(
        select(GarminPushConnection).order_by(GarminPushConnection.id.asc()).limit(1)
    )
    return result.scalar_one_or_none()


async def get_or_create_connection(session: AsyncSession) -> GarminPushConnection:
    row = await get_connection_row(session)
    if row is not None:
        return row
    row = GarminPushConnection(status="disconnected")
    session.add(row)
    await session.flush()
    return row


async def get_push_payload(session: AsyncSession) -> StoredPushPayload | None:
    row = await get_connection_row(session)
    if row is None or row.ciphertext is None:
        return None
    try:
        return _decrypt_payload(row.ciphertext)
    except (CryptoError, ValueError, json.JSONDecodeError) as exc:
        logger.warning("Failed to decrypt Garmin push payload: %s", type(exc).__name__)
        return None


def _make_client(
    *,
    email: str | None = None,
    password: str | None = None,
    return_on_mfa: bool = True,
) -> Any:
    from garminconnect import Garmin

    return Garmin(
        email=email,
        password=password,
        return_on_mfa=return_on_mfa,
        verify_login=True,
    )


def _dump_tokens(client: Any) -> str:
    dumps = getattr(client.client, "dumps", None)
    if callable(dumps):
        return str(dumps())
    raise GarminPushError("Garmin client does not expose a token dump")


def _token_expires_at(tokens_json: str) -> datetime | None:
    """Best-effort expiry from DI JWT `exp` claim (no signature verification)."""
    try:
        data = json.loads(tokens_json)
    except json.JSONDecodeError:
        return None
    token = data.get("di_token") or data.get("access_token")
    if not isinstance(token, str) or token.count(".") < 2:
        return None
    try:
        payload_b64 = token.split(".")[1]
        padding = "=" * (-len(payload_b64) % 4)
        payload = json.loads(base64.urlsafe_b64decode(payload_b64 + padding))
        exp = payload.get("exp")
        if isinstance(exp, (int, float)):
            return datetime.fromtimestamp(float(exp), tz=UTC)
    except (ValueError, TypeError, json.JSONDecodeError, OSError):
        return None
    return None


def _validate_token_bundle(raw: str) -> str:
    """Accept JSON or base64(JSON) garminconnect token dumps; return JSON string."""
    text = raw.strip()
    if not text:
        raise GarminPushError("Token bundle is empty")

    candidates = [text]
    try:
        decoded = base64.b64decode(text, validate=True).decode("utf-8")
        candidates.append(decoded)
    except (ValueError, UnicodeDecodeError):
        pass

    last_error = "Token bundle is not valid JSON"
    for candidate in candidates:
        try:
            data = json.loads(candidate)
        except json.JSONDecodeError as exc:
            last_error = str(exc)
            continue
        if not isinstance(data, dict):
            last_error = "Token bundle must be a JSON object"
            continue
        # garminconnect 0.3+ DI tokens
        if data.get("di_token") and data.get("di_refresh_token"):
            return json.dumps(data, separators=(",", ":"))
        # Older/garth-shaped bundles — still accept if they look like oauth dumps
        if any(k in data for k in ("oauth1_token", "oauth2_token", "access_token")):
            return json.dumps(data, separators=(",", ":"))
        last_error = "Token bundle missing di_token/di_refresh_token"
    raise GarminPushError(f"Invalid token bundle: {last_error}")


async def connect_with_credentials(
    session: AsyncSession,
    *,
    email: str,
    password: str,
) -> dict[str, Any]:
    email_clean = email.strip()
    if not email_clean or not password:
        raise GarminPushError("Email and password are required")

    client = _make_client(email=email_clean, password=password, return_on_mfa=True)
    try:
        status, client_state = client.login()
    except Exception as exc:  # noqa: BLE001
        msg = safe_error_message(exc, [password, email_clean])
        logger.warning("Garmin push connect failed: %s", msg)
        raise GarminPushError(
            "Garmin login failed. Check email/password, or import a token bundle "
            "if this server's IP is blocked.",
            status_code=400,
        ) from exc

    row = await get_or_create_connection(session)

    if status == "needs_mfa":
        ticket = secrets.token_urlsafe(24)
        payload = StoredPushPayload(
            kind="mfa",
            client_state=client_state if isinstance(client_state, dict) else {},
            email_hint=email_clean,
        )
        row.status = "pending_mfa"
        row.source = "credentials"
        row.ciphertext = _encrypt_payload(payload)
        row.mfa_ticket = ticket
        row.detail = "Awaiting MFA code"
        row.expires_at = datetime.now(tz=UTC) + MFA_TICKET_TTL
        await session.flush()
        pending: dict[str, Any] = {
            "status": "pending_mfa",
            "mfa_ticket": ticket,
            "source": "credentials",
        }
        assert_no_plaintext(pending, [password, email_clean, *_secrets_from_payload(payload)])
        return pending

    tokens_json = _dump_tokens(client)
    payload = StoredPushPayload(kind="tokens", tokens_json=tokens_json, email_hint=email_clean)
    row.status = "connected"
    row.source = "credentials"
    row.ciphertext = _encrypt_payload(payload)
    row.mfa_ticket = None
    row.detail = None
    row.expires_at = _token_expires_at(tokens_json)
    await session.flush()
    connected: dict[str, Any] = {
        "status": "connected",
        "source": "credentials",
        "expires_at": row.expires_at.isoformat() if row.expires_at else None,
    }
    assert_no_plaintext(
        connected, [password, email_clean, tokens_json, *_secrets_from_payload(payload)]
    )
    return connected


async def verify_mfa(
    session: AsyncSession,
    *,
    mfa_ticket: str,
    mfa_code: str,
) -> dict[str, Any]:
    ticket = mfa_ticket.strip()
    code = mfa_code.strip()
    if not ticket or not code:
        raise GarminPushError("MFA ticket and code are required")
    if not re_fullmatch_digits(code):
        raise GarminPushError("MFA code must be 6 digits")

    row = await get_connection_row(session)
    if (
        row is None
        or row.status != "pending_mfa"
        or row.mfa_ticket != ticket
        or row.ciphertext is None
    ):
        raise GarminPushError("MFA session expired or invalid. Start Connect again.")

    if row.expires_at is not None and row.expires_at <= datetime.now(tz=UTC):
        row.status = "expired"
        row.mfa_ticket = None
        await session.flush()
        raise GarminPushError("MFA session expired. Start Connect again.")

    try:
        payload = _decrypt_payload(row.ciphertext)
    except (CryptoError, ValueError) as exc:
        raise GarminPushError("MFA session corrupted. Start Connect again.") from exc

    if payload.kind != "mfa" or not payload.client_state:
        raise GarminPushError("MFA session invalid. Start Connect again.")

    client = _make_client(return_on_mfa=True)
    try:
        client.resume_login(payload.client_state, code)
    except Exception as exc:  # noqa: BLE001
        msg = safe_error_message(exc, [code, *_secrets_from_payload(payload)])
        logger.warning("Garmin MFA verify failed: %s", msg)
        raise GarminPushError("MFA code rejected. Try again.", status_code=400) from exc

    tokens_json = _dump_tokens(client)
    stored = StoredPushPayload(
        kind="tokens",
        tokens_json=tokens_json,
        email_hint=payload.email_hint,
    )
    row.status = "connected"
    row.source = "credentials"
    row.ciphertext = _encrypt_payload(stored)
    row.mfa_ticket = None
    row.detail = None
    row.expires_at = _token_expires_at(tokens_json)
    await session.flush()
    out = {
        "status": "connected",
        "source": "credentials",
        "expires_at": row.expires_at.isoformat() if row.expires_at else None,
    }
    assert_no_plaintext(out, [code, tokens_json, *_secrets_from_payload(stored)])
    return out


def re_fullmatch_digits(code: str) -> bool:
    return bool(code.isdigit() and 4 <= len(code) <= 8)


async def import_token_bundle(session: AsyncSession, *, bundle: str) -> dict[str, Any]:
    tokens_json = _validate_token_bundle(bundle)

    # Validate by loading into a client (no network if tokens parse)
    client = _make_client(return_on_mfa=False)
    try:
        client.login(tokenstore=tokens_json)
    except Exception as exc:  # noqa: BLE001
        # Some environments block SSO; structural validity is enough for import.
        # Re-check structure only if login fails for network reasons.
        msg = safe_error_message(exc, [tokens_json])
        logger.info("Token bundle login probe: %s", msg)
        # Still accept structurally valid bundles — OVH may block SSO but DI
        # refresh can work later, or tokens were freshly exported.
        if "structur" in msg.lower() or "missing token" in msg.lower():
            raise GarminPushError("Token bundle could not be loaded.") from exc

    row = await get_or_create_connection(session)
    payload = StoredPushPayload(kind="tokens", tokens_json=tokens_json)
    row.status = "connected"
    row.source = "token_bundle"
    row.ciphertext = _encrypt_payload(payload)
    row.mfa_ticket = None
    row.detail = None
    row.expires_at = _token_expires_at(tokens_json)
    await session.flush()
    out = {
        "status": "connected",
        "source": "token_bundle",
        "expires_at": row.expires_at.isoformat() if row.expires_at else None,
    }
    assert_no_plaintext(out, [tokens_json, *_secrets_from_payload(payload)])
    return out


async def disconnect(session: AsyncSession) -> dict[str, Any]:
    row = await get_connection_row(session)
    if row is None:
        return {"status": "disconnected", "detail": "No Garmin Workout Push connection."}
    row.status = "disconnected"
    row.source = None
    row.ciphertext = None
    row.mfa_ticket = None
    row.detail = None
    row.expires_at = None
    await session.flush()
    return {"status": "disconnected", "detail": "Garmin Workout Push disconnected."}


async def connection_status(session: AsyncSession) -> dict[str, Any]:
    row = await get_connection_row(session)
    if row is None:
        return {
            "status": "disconnected",
            "source": None,
            "expires_at": None,
            "updated_at": None,
        }
    status = row.status
    if status == "connected" and row.expires_at and row.expires_at <= datetime.now(tz=UTC):
        # Soft-mark expired without wiping tokens (refresh may still work)
        status = "expired"
    out = {
        "status": status,
        "source": row.source if status != "disconnected" else None,
        "expires_at": row.expires_at.isoformat() if row.expires_at else None,
        "updated_at": row.updated_at.isoformat() if row.updated_at else None,
        "mfa_pending": status == "pending_mfa",
    }
    payload = await get_push_payload(session)
    assert_no_plaintext(out, _secrets_from_payload(payload))
    return out


def session_date_for(
    plan: TrainingPlan,
    session: TrainingPlanSession,
) -> date:
    """Date to schedule a session on. day_of_week is 1=Mon…7=Sun."""
    if plan.start_date is None:
        raise GarminPushError("Training plan has no start_date; cannot schedule on Garmin.")
    if session.day_of_week is None:
        raise GarminPushError("Session has no day_of_week; cannot schedule on Garmin.")
    dow = int(session.day_of_week)
    # Accept 0–6 (Mon–Sun) by normalizing to 1–7
    if dow == 0:
        dow = 1
    elif dow < 1 or dow > 7:
        raise GarminPushError("Session day_of_week must be 1–7 (Mon–Sun).")
    return planned_date(plan.start_date, session.week_number, dow)


async def _authenticated_client(session: AsyncSession) -> Any:
    row = await get_connection_row(session)
    if row is None or row.status in {None, "disconnected"} or row.ciphertext is None:
        raise GarminPushError(
            "Connect Garmin Workout Push in Sync & settings first.",
            status_code=400,
        )
    if row.status == "pending_mfa":
        raise GarminPushError("Finish MFA before pushing workouts.", status_code=400)

    payload = await get_push_payload(session)
    if payload is None or payload.kind != "tokens" or not payload.tokens_json:
        raise GarminPushError(
            "Garmin Workout Push session expired. Reconnect or import a token bundle.",
            status_code=400,
        )

    client = _make_client(return_on_mfa=False)
    try:
        client.login(tokenstore=payload.tokens_json)
    except Exception as exc:  # noqa: BLE001
        msg = safe_error_message(exc, _secrets_from_payload(payload))
        logger.warning("Garmin push auth failed: %s", msg)
        row.status = "expired"
        await session.flush()
        raise GarminPushError(
            "Garmin session expired. Reconnect or import a fresh token bundle.",
            status_code=400,
        ) from exc

    # Persist refreshed tokens if the client rotated them
    try:
        fresh = _dump_tokens(client)
        if fresh and fresh != payload.tokens_json:
            payload.tokens_json = fresh
            row.ciphertext = _encrypt_payload(payload)
            row.expires_at = _token_expires_at(fresh)
            row.status = "connected"
            await session.flush()
    except GarminPushError:
        pass
    return client


@dataclass
class PushSessionResult:
    session_id: int
    ok: bool
    garmin_workout_id: str | None = None
    garmin_scheduled_date: date | None = None
    garmin_pushed_at: datetime | None = None
    error: str | None = None
    detail: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "session_id": self.session_id,
            "ok": self.ok,
            "garmin_workout_id": self.garmin_workout_id,
            "garmin_scheduled_date": (
                self.garmin_scheduled_date.isoformat() if self.garmin_scheduled_date else None
            ),
            "garmin_pushed_at": (
                self.garmin_pushed_at.isoformat() if self.garmin_pushed_at else None
            ),
            "error": self.error,
            "detail": self.detail,
        }


def _entry_id(entry: Any) -> str | None:
    """Id of a Garmin calendar entry; its key differs between endpoints."""
    if not isinstance(entry, dict):
        return None
    for key in ("workoutScheduleId", "scheduledWorkoutId", "scheduleId", "id"):
        value = entry.get(key)
        if isinstance(value, int | str) and str(value).isdigit():
            return str(value)
    return None


def _calendar_entries(garmin: Any, session: TrainingPlanSession) -> list[str]:
    """Entries that put this session's workout on the day it was last sent for."""
    if session.garmin_schedule_id:
        return [session.garmin_schedule_id]
    if not session.garmin_workout_id or session.garmin_scheduled_date is None:
        return []
    # Sent by a release that did not keep the entry id: look the day up.
    day = session.garmin_scheduled_date.isoformat()
    try:
        entries = garmin.get_scheduled_workouts_by_period(day, day)
    except Exception as exc:  # noqa: BLE001
        logger.warning("Garmin calendar lookup failed: %s", redact_text(str(exc))[:200])
        return []
    found: list[str] = []
    for entry in entries if isinstance(entries, list) else []:
        if not isinstance(entry, dict):
            continue
        workout = entry.get("workout")
        workout_id = entry.get("workoutId") or (
            workout.get("workoutId") if isinstance(workout, dict) else None
        )
        entry_id = _entry_id(entry)
        if entry_id and str(workout_id) == session.garmin_workout_id:
            found.append(entry_id)
    return found


def _remove_entries(garmin: Any, entry_ids: list[str]) -> bool:
    ok = True
    for entry_id in entry_ids:
        try:
            garmin.unschedule_workout(entry_id)
        except Exception as exc:  # noqa: BLE001
            ok = False
            logger.warning("Garmin unschedule failed: %s", redact_text(str(exc))[:200])
    return ok


async def push_session(
    db: AsyncSession,
    session: TrainingPlanSession,
    plan: TrainingPlan,
    *,
    client: Any | None = None,
) -> PushSessionResult:
    """Upload (or update) a workout and schedule it on the session date."""
    try:
        scheduled = session_date_for(plan, session)
        workout = build_workout_json(session)
        garmin = client or await _authenticated_client(db)

        workout_id: str | None = session.garmin_workout_id
        if workout_id:
            try:
                garmin.update_workout(workout_id, workout)
            except Exception:  # noqa: BLE001
                # Template may have been deleted on Garmin — create fresh
                result = garmin.upload_workout(workout)
                workout_id = str(
                    result.get("workoutId") or result.get("workout_id") or result.get("id")
                )
        else:
            result = garmin.upload_workout(workout)
            workout_id = str(
                result.get("workoutId") or result.get("workout_id") or result.get("id")
            )

        if not workout_id or workout_id == "None":
            raise GarminPushError("Garmin did not return a workout id")

        previous_date = session.garmin_scheduled_date
        old_entries = _calendar_entries(garmin, session)
        # Add the new date before removing the old one, so a failure in between
        # leaves the workout on the calendar twice rather than not at all.
        entry = garmin.schedule_workout(workout_id, scheduled.isoformat())
        entry_id = _entry_id(entry)
        cleared = _remove_entries(garmin, [e for e in old_entries if e != entry_id])
        detail = None
        if (
            previous_date is not None
            and previous_date != scheduled
            and not (cleared and old_entries)
        ):
            detail = (
                f"Sent, but the workout may still show on {previous_date:%b} {previous_date.day} "
                "in Garmin. Remove it there."
            )
        now = datetime.now(tz=UTC)
        session.garmin_schedule_id = entry_id
        session.garmin_workout_id = workout_id
        session.garmin_scheduled_date = scheduled
        session.garmin_pushed_at = now
        session.garmin_push_error = None
        await db.flush()
        return PushSessionResult(
            session_id=session.id,
            ok=True,
            garmin_workout_id=workout_id,
            garmin_scheduled_date=scheduled,
            garmin_pushed_at=now,
            detail=detail,
        )
    except GarminPushError as exc:
        session.garmin_push_error = exc.detail[:500]
        await db.flush()
        return PushSessionResult(session_id=session.id, ok=False, error=exc.detail)
    except Exception as exc:  # noqa: BLE001
        detail = redact_text(str(exc))[:300] or "Push failed"
        logger.warning("Garmin push session %s failed: %s", session.id, detail)
        session.garmin_push_error = detail
        await db.flush()
        return PushSessionResult(session_id=session.id, ok=False, error=detail)


async def push_session_by_id(db: AsyncSession, session_id: int) -> PushSessionResult:
    stmt = (
        select(TrainingPlanSession)
        .options(selectinload(TrainingPlanSession.plan))
        .where(TrainingPlanSession.id == session_id)
    )
    session = (await db.execute(stmt)).scalar_one_or_none()
    if session is None or session.plan is None:
        raise GarminPushError("Training plan session not found", status_code=404)
    return await push_session(db, session, session.plan)


async def push_week(
    db: AsyncSession,
    *,
    plan_id: int | None,
    week_number: int,
) -> dict[str, Any]:
    if week_number < 1:
        raise GarminPushError("week_number must be >= 1")

    if plan_id is not None:
        stmt = (
            select(TrainingPlan)
            .options(selectinload(TrainingPlan.sessions))
            .where(TrainingPlan.id == plan_id)
        )
        plan = (await db.execute(stmt)).scalar_one_or_none()
        if plan is None:
            raise GarminPushError("Training plan not found", status_code=404)
    else:
        active = (
            select(TrainingPlan)
            .options(selectinload(TrainingPlan.sessions))
            .where(TrainingPlan.status == "active")
            .order_by(TrainingPlan.start_date.desc().nullslast(), TrainingPlan.id.desc())
            .limit(1)
        )
        plan = (await db.execute(active)).scalar_one_or_none()
        if plan is None:
            raise GarminPushError("No active training plan found", status_code=404)

    sessions = [s for s in plan.sessions if s.week_number == week_number]
    if not sessions:
        raise GarminPushError(f"No sessions in week {week_number}", status_code=404)
    sessions = [s for s in sessions if s.completed_activity_id is None]
    if not sessions:
        raise GarminPushError(f"Every session in week {week_number} is already done")

    client = await _authenticated_client(db)
    results: list[PushSessionResult] = []
    for session in sorted(sessions, key=lambda s: (s.day_of_week or 99, s.id)):
        results.append(await push_session(db, session, plan, client=client))

    ok = sum(1 for r in results if r.ok)
    return {
        "plan_id": plan.id,
        "week_number": week_number,
        "pushed": ok,
        "failed": len(results) - ok,
        "results": [r.to_dict() for r in results],
    }


__all__ = [
    "GarminPushError",
    "PushSessionResult",
    "StoredPushPayload",
    "connect_with_credentials",
    "connection_status",
    "disconnect",
    "import_token_bundle",
    "push_session",
    "push_session_by_id",
    "push_week",
    "session_date_for",
    "verify_mfa",
]
