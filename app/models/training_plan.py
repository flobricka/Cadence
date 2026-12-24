"""Training plans and planned sessions."""

from datetime import date, datetime

from sqlalchemy import (
    Date,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    Text,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db import Base


class TrainingPlan(Base):
    __tablename__ = "training_plans"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(128), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    start_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    end_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="active")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )

    sessions = relationship(
        "TrainingPlanSession",
        back_populates="plan",
        cascade="all, delete-orphan",
        # Mon→Sun within each week; API also re-sorts for nulls-last safety.
        order_by=(
            "TrainingPlanSession.week_number, "
            "TrainingPlanSession.day_of_week, "
            "TrainingPlanSession.id"
        ),
    )


class TrainingPlanSession(Base):
    __tablename__ = "training_plan_sessions"

    id: Mapped[int] = mapped_column(primary_key=True)
    plan_id: Mapped[int] = mapped_column(
        ForeignKey("training_plans.id", ondelete="CASCADE"), nullable=False
    )
    week_number: Mapped[int] = mapped_column(Integer, nullable=False)
    day_of_week: Mapped[int | None] = mapped_column(Integer, nullable=True)
    focus: Mapped[str | None] = mapped_column(String(128), nullable=True)
    planned_distance_m: Mapped[float | None] = mapped_column(Float, nullable=True)
    planned_duration_s: Mapped[float | None] = mapped_column(Float, nullable=True)
    zones: Mapped[str | None] = mapped_column(String(64), nullable=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    completed_activity_id: Mapped[int | None] = mapped_column(
        ForeignKey("activities.id", ondelete="SET NULL"), nullable=True
    )
    # Garmin Workout Push — idempotent re-push / schedule tracking
    garmin_workout_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    garmin_scheduled_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    # The calendar entry, which must go when the session moves to another day.
    garmin_schedule_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    garmin_pushed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    garmin_push_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    plan = relationship("TrainingPlan", back_populates="sessions")
