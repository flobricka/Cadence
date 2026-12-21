"""Personal records & best-efforts API."""

from fastapi import APIRouter

from app.deps import AppSettings, CurrentUser, DbSession
from app.schemas.prs import EffortOut, PRReportOut
from app.services.prs import compute_prs

router = APIRouter(tags=["prs"])


def _effort_out(record: object) -> EffortOut:
    return EffortOut.model_validate(record, from_attributes=True)


@router.get("/prs", response_model=PRReportOut)
async def get_prs(
    db: DbSession,
    settings: AppSettings,
    _user: CurrentUser,
) -> PRReportOut:
    report = await compute_prs(db, settings)
    return PRReportOut(
        efforts=[_effort_out(e) for e in report.efforts],
        longest_run=_effort_out(report.longest_run),
        biggest_climb=_effort_out(report.biggest_climb),
        targets={
            "5K": settings.target_5k_seconds,
            "10K": settings.target_10k_seconds,
            "Half Marathon": settings.target_hm_seconds,
        },
    )
