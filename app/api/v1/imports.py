"""CSV and FIT import endpoints."""

from typing import Annotated

from fastapi import APIRouter, File, Form, UploadFile

from app.deps import CurrentUser, DbSession
from app.schemas.activity import ImportResultOut
from app.security.uploads import read_upload_capped
from app.services.csv_import import import_garmin_csv
from app.services.fit_import import import_fit_file

router = APIRouter(prefix="/imports", tags=["imports"])

UploadedFile = Annotated[UploadFile, File()]
OptionalGarminId = Annotated[str | None, Form()]


@router.post("/csv", response_model=ImportResultOut)
async def import_csv(
    db: DbSession,
    _user: CurrentUser,
    file: UploadedFile,
) -> ImportResultOut:
    content = await read_upload_capped(file)
    summary = await import_garmin_csv(db, content)
    return ImportResultOut(
        created=summary.created,
        updated=summary.updated,
        upgraded=summary.upgraded,
        skipped=summary.skipped,
        errors=summary.errors or [],
    )


@router.post("/fit", response_model=ImportResultOut)
async def import_fit(
    db: DbSession,
    _user: CurrentUser,
    file: UploadedFile,
    garmin_activity_id: OptionalGarminId = None,
) -> ImportResultOut:
    content = await read_upload_capped(file)
    summary, result = await import_fit_file(
        db,
        content,
        garmin_activity_id=garmin_activity_id,
    )
    return ImportResultOut(
        created=summary.created,
        updated=summary.updated,
        upgraded=summary.upgraded,
        skipped=summary.skipped,
        errors=summary.errors or [],
        activity_id=result.activity.id,
    )
