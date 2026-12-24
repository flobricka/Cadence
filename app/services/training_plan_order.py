"""Stable Mon→Sun ordering for training plan sessions."""

from __future__ import annotations

from datetime import date, timedelta
from typing import Any


def _day_key(day_of_week: int | None) -> int:
    """Ascending weekday key; nulls last.

    Works for both 0=Mon…6=Sun and 1=Mon…7=Sun as long as a plan is consistent.
    """
    if day_of_week is None:
        return 99
    return int(day_of_week)


def session_sort_key(session: Any) -> tuple[int, int, int]:
    if isinstance(session, dict):
        week = int(session.get("week_number") or 0)
        day = session.get("day_of_week")
        sid = int(session.get("id") or 0)
        return (week, _day_key(None if day is None else int(day)), sid)
    week = int(session.week_number)
    day = session.day_of_week
    sid = int(session.id)
    return (week, _day_key(None if day is None else int(day)), sid)


def sort_sessions(sessions: list[Any]) -> list[Any]:
    return sorted(sessions, key=session_sort_key)


def planned_date(start: date, week_number: int, day_of_week: int) -> date:
    """Calendar date of a session: week 1 is the Monday-to-Sunday week holding `start`.

    `day_of_week` is 1 = Monday to 7 = Sunday, so the weekday is right even for a
    plan that does not start on a Monday.
    """
    monday = start - timedelta(days=start.weekday())
    return monday + timedelta(days=(week_number - 1) * 7 + day_of_week - 1)
