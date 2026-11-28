import hashlib
import hmac
import secrets
from datetime import UTC, datetime, timedelta

from fastapi import HTTPException, Request, status
from sqlalchemy import delete, func, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.config import settings
from app.core.security import hash_password, hash_session_token, new_session_token, verify_password
from app.models import LoginAttempt, Role, RolePermission, User, UserDevice, UserRole, UserSession
from app.schemas.auth import LoginRequest, RegisterRequest
from app.utils.request_context import client_ip, detected_country


USER_AUTHORIZATION_LOAD_OPTIONS = (
    selectinload(User.role_assignments)
    .selectinload(UserRole.role)
    .selectinload(Role.permissions)
    .selectinload(RolePermission.permission),
)
_DUMMY_PASSWORD_HASH = hash_password(secrets.token_urlsafe(32))


def _digest(value: str) -> str:
    return hmac.new(settings.database_url.encode("utf-8"), value.encode("utf-8"), hashlib.sha256).hexdigest()


def _login_keys(email: str, request: Request) -> tuple[str, str | None]:
    ip = client_ip(request)
    return _digest(email), _digest(ip) if ip else None


async def _check_login_rate_limit(
    db: AsyncSession, email_hash: str, ip_hash: str | None
) -> None:
    now = datetime.now(UTC)
    window_start = now - timedelta(minutes=settings.login_rate_limit_window_minutes)
    # Bound table growth without requiring a separate scheduled cleanup worker.
    await db.execute(delete(LoginAttempt).where(LoginAttempt.attempted_at < now - timedelta(hours=24)))
    await db.commit()

    # Transaction-scoped advisory locks serialize concurrent failures for the
    # same account/IP, preventing parallel requests from racing past the limits.
    lock_keys = {int(email_hash[:16], 16)}
    if ip_hash:
        lock_keys.add(int(ip_hash[:16], 16))
    for unsigned_key in sorted(lock_keys):
        signed_key = unsigned_key if unsigned_key < 2**63 else unsigned_key - 2**64
        await db.execute(text("SELECT pg_advisory_xact_lock(:lock_key)"), {"lock_key": signed_key})

    email_count = await db.scalar(
        select(func.count(LoginAttempt.id)).where(
            LoginAttempt.email_hash == email_hash,
            LoginAttempt.attempted_at >= window_start,
        )
    )
    ip_count: int | None = 0
    if ip_hash:
        ip_count = await db.scalar(
            select(func.count(LoginAttempt.id)).where(
                LoginAttempt.ip_hash == ip_hash,
                LoginAttempt.attempted_at >= window_start,
            )
        )
    if (
        (email_count or 0) >= settings.login_rate_limit_email_attempts
        or (ip_hash and (ip_count or 0) >= settings.login_rate_limit_ip_attempts)
    ):
        retry_after = settings.login_rate_limit_window_minutes * 60
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Demasiados intentos de inicio de sesión. Inténtalo más tarde.",
            headers={"Retry-After": str(retry_after)},
        )


async def _record_failed_login(
    db: AsyncSession, email_hash: str, ip_hash: str | None
) -> None:
    db.add(LoginAttempt(email_hash=email_hash, ip_hash=ip_hash))
    await db.commit()


async def register_user(
    db: AsyncSession, payload: RegisterRequest, request: Request
) -> tuple[User, UserSession, str, str]:
    free_role = await db.scalar(select(Role).where(Role.name == "free"))
    if free_role is None:
        raise RuntimeError("RBAC seed is missing: free role must exist before registration.")

    user = User(
        full_name=payload.full_name,
        age=payload.age,
        email=str(payload.email).strip().lower(),
        password_hash=hash_password(payload.password),
        country_of_origin=payload.country_of_origin,
        accepted_terms_version=settings.terms_version,
        accepted_terms_at=datetime.now(UTC),
        role_assignments=[UserRole(role=free_role)],
    )
    db.add(user)
    try:
        await db.flush()
    except IntegrityError as exc:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Ya existe una cuenta con ese correo electrónico.",
        ) from exc
    return await create_session(db, user, request, remember_me=True)


async def authenticate_user(
    db: AsyncSession, payload: LoginRequest, request: Request
) -> tuple[User, UserSession, str, str]:
    email = str(payload.email).strip().lower()
    email_hash, ip_hash = _login_keys(email, request)
    await _check_login_rate_limit(db, email_hash, ip_hash)

    user = await db.scalar(select(User).where(User.email == email))
    password_hash = user.password_hash if user is not None else _DUMMY_PASSWORD_HASH
    password_valid = verify_password(payload.password, password_hash)
    if user is None or not password_valid:
        await _record_failed_login(db, email_hash, ip_hash)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Correo electrónico o contraseña incorrectos.",
        )
    if not user.is_active:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="La cuenta está desactivada.")
    if not user.role_assignments:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="La cuenta no tiene un rol asignado. Contacta con soporte.",
        )

    await db.execute(delete(LoginAttempt).where(LoginAttempt.email_hash == email_hash))
    await db.commit()
    return await create_session(db, user, request, remember_me=payload.remember_me)


async def _get_or_create_device(
    db: AsyncSession, user: User, request: Request
) -> tuple[UserDevice, str]:
    # Serialize device admission per account to prevent concurrent logins from
    # bypassing the three-device cap.
    await db.scalar(select(User.id).where(User.id == user.id).with_for_update())
    raw_token = request.cookies.get(settings.device_cookie_name)
    if raw_token and len(raw_token) <= 256:
        device = await db.scalar(
            select(UserDevice).where(
                UserDevice.user_id == user.id,
                UserDevice.token_hash == hash_session_token(raw_token),
                UserDevice.revoked_at.is_(None),
            )
        )
        if device is not None:
            device.last_seen_at = datetime.now(UTC)
            device.last_ip = client_ip(request)
            device.last_country = detected_country(request)
            device.user_agent = request.headers.get("user-agent", "")[:512] or None
            return device, raw_token

    active_devices = await db.scalar(
        select(func.count(UserDevice.id)).where(
            UserDevice.user_id == user.id,
            UserDevice.revoked_at.is_(None),
        )
    )
    if (active_devices or 0) >= settings.max_devices_per_user:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Has alcanzado el límite de dispositivos. Revoca uno desde la gestión de dispositivos para continuar.",
        )

    raw_token = secrets.token_urlsafe(48)
    user_agent = request.headers.get("user-agent", "")[:512] or None
    device = UserDevice(
        user_id=user.id,
        token_hash=hash_session_token(raw_token),
        name=(user_agent or "Dispositivo sin identificar")[:120],
        last_ip=client_ip(request),
        last_country=detected_country(request),
        user_agent=user_agent,
    )
    db.add(device)
    await db.flush()
    return device, raw_token


async def create_session(
    db: AsyncSession, user: User, request: Request, remember_me: bool
) -> tuple[User, UserSession, str, str]:
    now = datetime.now(UTC)
    duration = timedelta(days=settings.session_remember_days) if remember_me else timedelta(hours=settings.session_short_hours)
    device, device_token = await _get_or_create_device(db, user, request)
    token = new_session_token()
    session = UserSession(
        user_id=user.id,
        device_id=device.id,
        token_hash=hash_session_token(token),
        expires_at=now + duration,
        last_seen_at=now,
        last_ip=client_ip(request),
        last_country=detected_country(request),
        user_agent=request.headers.get("user-agent", "")[:512] or None,
    )
    db.add(session)
    user_id = user.id
    await db.commit()
    await db.refresh(session)

    result = await db.execute(
        select(User)
        .where(User.id == user_id)
        .options(*USER_AUTHORIZATION_LOAD_OPTIONS)
        .execution_options(populate_existing=True)
    )
    user = result.scalar_one()
    return user, session, token, device_token


async def find_active_session(db: AsyncSession, token: str) -> tuple[User, UserSession] | None:
    now = datetime.now(UTC)
    result = await db.execute(
        select(User, UserSession)
        .options(*USER_AUTHORIZATION_LOAD_OPTIONS)
        .join(UserSession, UserSession.user_id == User.id)
        .where(
            UserSession.token_hash == hash_session_token(token),
            UserSession.revoked_at.is_(None),
            UserSession.expires_at > now,
            User.is_active.is_(True),
        )
    )
    row = result.first()
    if row is None:
        return None
    user, session = row
    if not user.role_assignments:
        return None
    if now - session.last_seen_at > timedelta(minutes=5):
        session.last_seen_at = now
        await db.commit()
    return user, session


def user_authorization(user: User) -> tuple[list[str], list[str]]:
    roles = sorted({assignment.role.name for assignment in user.role_assignments})
    permissions = sorted({
        rp.permission.code
        for assignment in user.role_assignments
        for rp in assignment.role.permissions
    })
    return roles, permissions
