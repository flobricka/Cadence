"""Argon2id login / logout / me."""

from fastapi import APIRouter, HTTPException, Request, Response, status

from app.deps import AppSettings, CurrentUser, DbSession, session_cookie_params
from app.schemas.auth import LoginRequest, MessageOut, UserOut
from app.security.rate_limit import client_ip, enforce_rate_limit, login_rate_limiter
from app.services import auth as auth_service

router = APIRouter(prefix="/auth", tags=["auth"])


@router.post("/login", response_model=UserOut)
async def login(
    body: LoginRequest,
    request: Request,
    response: Response,
    db: DbSession,
    settings: AppSettings,
) -> UserOut:
    ip = client_ip(request)
    username_key = body.username.strip().lower()
    enforce_rate_limit(login_rate_limiter, f"login:{ip}:{username_key}")

    user = await auth_service.authenticate(
        db, username=body.username, password=body.password
    )
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid username or password",
        )
    _, token = await auth_service.create_session(
        db,
        user,
        user_agent=request.headers.get("user-agent"),
        ip_address=request.client.host if request.client else None,
        settings=settings,
    )
    params = session_cookie_params(settings)
    response.set_cookie(value=token, **params)  # type: ignore[arg-type]
    return UserOut.model_validate(user)


@router.post("/logout", response_model=MessageOut)
async def logout(
    request: Request,
    response: Response,
    db: DbSession,
    settings: AppSettings,
) -> MessageOut:
    token = request.cookies.get(settings.session_cookie_name)
    await auth_service.destroy_session(db, token)
    response.delete_cookie(
        key=settings.session_cookie_name,
        path="/",
        secure=settings.cookie_secure,
        httponly=True,
        samesite=settings.cookie_samesite,
    )
    return MessageOut(detail="Logged out")


@router.get("/me", response_model=UserOut)
async def me(user: CurrentUser) -> UserOut:
    return UserOut.model_validate(user)
