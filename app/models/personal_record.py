"""Stored personal records / best efforts."""

from datetime import datetime

from sqlalchemy import DateTime, Float, ForeignKey, String, UniqueConstraint, func
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base


class PersonalRecord(Base):
    __tablename__ = "personal_records"
    __table_args__ = (
        UniqueConstraint("distance_label", name="uq_personal_records_distance_label"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    distance_label: Mapped[str] = mapped_column(String(32), nullable=False)
    distance_m: Mapped[float] = mapped_column(Float, nullable=False)
    best_time_s: Mapped[float] = mapped_column(Float, nullable=False)
    best_pace_s_per_km: Mapped[float | None] = mapped_column(Float, nullable=True)
    activity_id: Mapped[int | None] = mapped_column(
        ForeignKey("activities.id", ondelete="SET NULL"), nullable=True
    )
    achieved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )
