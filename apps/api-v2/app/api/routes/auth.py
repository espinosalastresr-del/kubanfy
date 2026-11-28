from datetime import UTC, datetime
from uuid import UUID

from fastapi import APIRouter, HTTPException, Request, Response, status
from sqlalchemy import func, select, update

from app.api.deps import CurrentIdentity, DbSession
from app.core.config import settings
from app.core.security import hash_session_token
from app.models import UserDevice, UserSession
from app.schemas.auth import (
    AuthResponse,
    DeviceRead,
    LoginRequest,
    ManagedSessionRead,
    MeResponse,
    PasswordForgotRequest,
    PasswordRecoveryAccepted,
    PasswordResetRequest,
    RegisterRequest,
    SessionRead,
    UserRead,
)
from app.services.auth import authenticate_user, register_user
from app.services.password_recovery import (
    RECOVERY_MESSAGE,
    request_password_reset,
    reset_user_password,
)

router = APIRouter(prefix="/auth", tags=["authentication"])


def attach_session_cookies(
    response: Response, token: str, expires_at: datetime, device_token: str
) -> None:
    max_age = max(0, int((expires_at - datetime.now(UTC)).total_seconds()))
    response.set_cookie(
        key=settings.cookie_name,
        value=token,
        max_age=max_age,
        httponly=True,
        secure=settings.cookie_secure,
        samesite=settings.cookie_samesite,,
        path="/",
    )
    response.set_cookie(
        key=settings.device_cookie_name,
        value=device_token,
        max_age=settings.device_cookie_days * 86400,
        httponly=True,
        secure=settings.cookie_secure,
        samesite=settings.cookie_samesite,,
        path="/",
    )


def clear_session_cookie(response: Response) -> None:
    response.delete_cookie(
        key=settings.cookie_name,
        path="/",
        secure=settings.cookie_secure,
        httponly=True,
        samesite=settings.cookie_samesite,,
    )


def clear_device_cookie(response: Response) -> None:
    response.delete_cookie(
        key=settings.device_cookie_name,
        path="/",
        secure=settings.cookie_secure,
        httponly=True,
        samesite=settings.cookie_samesite,,
    )


@router.post("/register", response_model=AuthResponse, status_code=status.HTTP_201_CREATED)
async def register(
    payload: RegisterRequest, request: Request, response: Response, db: DbSession
) -> AuthResponse:
    if not settings.registration_enabled:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="El registro público aún no está habilitado.",
        )
    user, session, token, device_token = await register_user(db, payload, request)
    attach_session_cookies(response, token, session.expires_at, device_token)
    return AuthResponse(
        message="Cuenta creada correctamente.",
        user=UserRead.from_user(user),
        terms_version=user.accepted_terms_version,
        terms_status="provisional",
    )


@router.post("/login", response_model=AuthResponse)
async def login(
    payload: LoginRequest, request: Request, response: Response, db: DbSession
) -> AuthResponse:
    user, session, token, device_token = await authenticate_user(db, payload, request)
    attach_session_cookies(response, token, session.expires_at, device_token)
    return AuthResponse(message="Sesión iniciada correctamente.", user=UserRead.from_user(user))


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
async def logout(request: Request, response: Response, db: DbSession) -> Response:
    token = request.cookies.get(settings.cookie_name)
    if token:
        session = await db.scalar(
            select(UserSession).where(
                UserSession.token_hash == hash_session_token(token),
                UserSession.revoked_at.is_(None),
            )
        )
        if session is not None:
            session.revoked_at = datetime.now(UTC)
            await db.commit()
    clear_session_cookie(response)
    response.status_code = status.HTTP_204_NO_CONTENT
    return response


@router.get("/me", response_model=MeResponse)
async def me(identity: CurrentIdentity) -> MeResponse:
    user, session = identity
    country = (
        user.preferred_content_country
        if user.content_country_mode == "manual" and user.preferred_content_country
        else session.last_country or user.country_of_origin
    )
    return MeResponse(
        user=UserRead.from_user(user),
        session=SessionRead(
            id=session.id,
            expires_at=session.expires_at,
            detected_country=session.last_country,
            content_country=country,
        ),
    )


@router.get("/devices", response_model=list[DeviceRead])
async def list_devices(identity: CurrentIdentity, db: DbSession) -> list[DeviceRead]:
    user, current_session = identity
    devices = (
        await db.scalars(
            select(UserDevice)
            .where(UserDevice.user_id == user.id, UserDevice.revoked_at.is_(None))
            .order_by(UserDevice.last_seen_at.desc())
        )
    ).all()
    result = []
    for device in devices:
        active_sessions = await db.scalar(
            select(func.count(UserSession.id)).where(
                UserSession.device_id == device.id,
                UserSession.revoked_at.is_(None),
                UserSession.expires_at > datetime.now(UTC),
            )
        )
        result.append(
            DeviceRead(
                id=device.id,
                name=device.name,
                created_at=device.created_at,
                last_seen_at=device.last_seen_at,
                last_ip=device.last_ip,
                last_country=device.last_country,
                user_agent=device.user_agent,
                is_current=device.id == current_session.device_id,
                active_sessions=active_sessions or 0,
            )
        )
    return result


@router.delete("/devices/{device_id}", status_code=status.HTTP_204_NO_CONTENT)
async def revoke_device(
    device_id: UUID, identity: CurrentIdentity, response: Response, db: DbSession
) -> Response:
    user, current_session = identity
    device = await db.scalar(
        select(UserDevice).where(UserDevice.id == device_id, UserDevice.user_id == user.id)
    )
    if device is None or device.revoked_at is not None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Dispositivo no encontrado.")
    now = datetime.now(UTC)
    device.revoked_at = now
    await db.execute(
        update(UserSession)
        .where(UserSession.device_id == device.id, UserSession.revoked_at.is_(None))
        .values(revoked_at=now)
    )
    await db.commit()
    if current_session.device_id == device.id:
        clear_session_cookie(response)
        clear_device_cookie(response)
    response.status_code = status.HTTP_204_NO_CONTENT
    return response


@router.get("/sessions", response_model=list[ManagedSessionRead])
async def list_sessions(identity: CurrentIdentity, db: DbSession) -> list[ManagedSessionRead]:
    user, current_session = identity
    sessions = (
        await db.scalars(
            select(UserSession)
            .where(
                UserSession.user_id == user.id,
                UserSession.revoked_at.is_(None),
                UserSession.expires_at > datetime.now(UTC),
            )
            .order_by(UserSession.last_seen_at.desc())
        )
    ).all()
    return [
        ManagedSessionRead(
            id=session.id,
            device_id=session.device_id,
            created_at=session.created_at,
            last_seen_at=session.last_seen_at,
            expires_at=session.expires_at,
            last_ip=session.last_ip,
            last_country=session.last_country,
            user_agent=session.user_agent,
            is_current=session.id == current_session.id,
        )
        for session in sessions
    ]


@router.delete("/sessions/{session_id}", status_code=status.HTTP_204_NO_CONTENT)
async def revoke_session(
    session_id: UUID, identity: CurrentIdentity, response: Response, db: DbSession
) -> Response:
    user, current_session = identity
    session = await db.scalar(
        select(UserSession).where(
            UserSession.id == session_id,
            UserSession.user_id == user.id,
            UserSession.revoked_at.is_(None),
        )
    )
    if session is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Sesión no encontrada.")
    session.revoked_at = datetime.now(UTC)
    await db.commit()
    if session.id == current_session.id:
        clear_session_cookie(response)
    response.status_code = status.HTTP_204_NO_CONTENT
    return response


@router.post("/password/forgot", response_model=PasswordRecoveryAccepted, status_code=status.HTTP_202_ACCEPTED)
async def forgot_password(
    payload: PasswordForgotRequest, db: DbSession
) -> PasswordRecoveryAccepted:
    await request_password_reset(db, str(payload.email))
    return PasswordRecoveryAccepted(message=RECOVERY_MESSAGE)


@router.post("/password/reset", response_model=PasswordRecoveryAccepted)
async def reset_password(
    payload: PasswordResetRequest, db: DbSession
) -> PasswordRecoveryAccepted:
    await reset_user_password(db, payload)
    return PasswordRecoveryAccepted(message="La contraseña se actualizó. Inicia sesión de nuevo.")
