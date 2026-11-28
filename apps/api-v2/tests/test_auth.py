import pytest

from app.core.config import settings


@pytest.mark.asyncio
async def test_register_creates_account_and_persistent_session(client):
    response = await client.post(
        "/api/v1/auth/register",
        json={
            "full_name": "Ray Test User",
            "age": 25,
            "email": "ray@example.com",
            "password": "A-Strong-Password-2026",
            "password_confirmation": "A-Strong-Password-2026",
            "country_of_origin": "cu",
            "accept_terms": True,
        },
    )
    assert response.status_code == 201
    assert response.json()["user"]["country_of_origin"] == "CU"
    assert response.json()["user"]["roles"] == ["free"]
    assert "music.stream" in response.json()["user"]["permissions"]
    assert response.json()["terms_status"] == "provisional"
    cookie = response.headers["set-cookie"].lower()
    assert "httponly" in cookie
    assert "kubanfy_session=" in cookie
    assert "max-age=" in cookie
    assert "password_hash" not in response.json()["user"]


@pytest.mark.asyncio
async def test_registration_requires_terms_and_matching_passwords(client):
    base = {
        "full_name": "Ray Test User",
        "age": 25,
        "email": "validation@example.com",
        "password": "A-Strong-Password-2026",
        "password_confirmation": "A-Different-Password-2026",
        "country_of_origin": "US",
        "accept_terms": True,
    }
    assert (await client.post("/api/v1/auth/register", json=base)).status_code == 422
    base["password_confirmation"] = base["password"]
    base["accept_terms"] = False
    assert (await client.post("/api/v1/auth/register", json=base)).status_code == 422


@pytest.mark.asyncio
async def test_login_me_and_logout_revoke_session(client):
    payload = {
        "full_name": "Ray Test User",
        "age": 25,
        "email": "login@example.com",
        "password": "A-Strong-Password-2026",
        "password_confirmation": "A-Strong-Password-2026",
        "country_of_origin": "CU",
        "accept_terms": True,
    }
    await client.post("/api/v1/auth/register", json=payload)
    client.cookies.clear()
    login = await client.post(
        "/api/v1/auth/login",
        json={"email": "LOGIN@example.com", "password": "A-Strong-Password-2026", "remember_me": True},
    )
    assert login.status_code == 200
    assert login.json()["user"]["roles"] == ["free"]
    assert "music.stream" in login.json()["user"]["permissions"]
    current = await client.get("/api/v1/auth/me")
    assert current.status_code == 200
    assert current.json()["user"]["roles"] == ["free"]
    assert "music.stream" in current.json()["user"]["permissions"]
    assert (await client.post("/api/v1/auth/logout")).status_code == 204
    assert (await client.get("/api/v1/auth/me")).status_code == 401


@pytest.mark.asyncio
async def test_invalid_credentials_are_rejected(client):
    response = await client.post(
        "/api/v1/auth/login",
        json={"email": "missing@example.com", "password": "not-the-password", "remember_me": False},
    )
    assert response.status_code == 401


@pytest.mark.asyncio
async def test_country_is_refreshed_from_trusted_cloudflare_context(client):
    previous = settings.trust_cloudflare_headers
    settings.trust_cloudflare_headers = True
    try:
        response = await client.post(
            "/api/v1/auth/register",
            headers={"CF-IPCountry": "US", "CF-Connecting-IP": "203.0.113.10"},
            json={
                "full_name": "Traveling User",
                "age": 28,
                "email": "traveler@example.com",
                "password": "A-Strong-Password-2026",
                "password_confirmation": "A-Strong-Password-2026",
                "country_of_origin": "CU",
                "accept_terms": True,
            },
        )
        assert response.status_code == 201
        current = await client.get(
            "/api/v1/auth/me",
            headers={"CF-IPCountry": "CU", "CF-Connecting-IP": "198.51.100.20"},
        )
        assert current.status_code == 200
        assert current.json()["session"]["detected_country"] == "CU"
        assert current.json()["session"]["content_country"] == "CU"
    finally:
        settings.trust_cloudflare_headers = previous

@pytest.mark.asyncio
async def test_password_forgot_is_generic_and_accepted_when_mail_provider_is_unconfigured(client):
    from app.core.config import settings

    settings.email_provider_api_key = ""
    settings.email_from = ""
    settings.auth_web_url = ""
    known = await client.post(
        "/api/v1/auth/password/forgot", json={"email": "no-account@example.com"}
    )
    unknown = await client.post(
        "/api/v1/auth/password/forgot", json={"email": "unknown@example.com"}
    )
    assert known.status_code == unknown.status_code == 202
    assert known.json() == unknown.json()
    assert "correo" in known.json()["message"].lower()


@pytest.mark.asyncio
async def test_password_reset_rejects_unknown_or_expired_token(client):
    response = await client.post(
        "/api/v1/auth/password/reset",
        json={
            "token": "a" * 48,
            "password": "Another-Strong-Password-2026",
            "password_confirmation": "Another-Strong-Password-2026",
        },
    )
    assert response.status_code == 400

@pytest.mark.asyncio
async def test_public_registration_can_be_closed_until_terms_are_approved(client):
    previous = settings.registration_enabled
    settings.registration_enabled = False
    try:
        response = await client.post(
            "/api/v1/auth/register",
            json={
                "full_name": "Closed Registration",
                "age": 22,
                "email": "closed@example.com",
                "password": "A-Strong-Password-2026",
                "password_confirmation": "A-Strong-Password-2026",
                "country_of_origin": "CU",
                "accept_terms": True,
            },
        )
        assert response.status_code == 403
    finally:
        settings.registration_enabled = previous

@pytest.mark.asyncio
async def test_admin_endpoint_is_denied_to_free_and_granted_by_database_role(client):
    from sqlalchemy import select
    from app.core.database import SessionFactory
    from app.models import User, Role, UserRole
    payload = {
        "full_name": "RBAC Test User", "age": 30, "email": "rbac@example.com",
        "password": "A-Strong-Password-2026", "password_confirmation": "A-Strong-Password-2026",
        "country_of_origin": "CU", "accept_terms": True,
    }
    created = await client.post("/api/v1/auth/register", json=payload)
    assert created.status_code == 201
    assert (await client.get("/api/v1/admin/access")).status_code == 403
    async with SessionFactory() as db:
        user = await db.scalar(select(User).where(User.email == "rbac@example.com"))
        admin = await db.scalar(select(Role).where(Role.name == "admin"))
        db.add(UserRole(user_id=user.id, role_id=admin.id))
        await db.commit()
    result = await client.get("/api/v1/admin/access")
    assert result.status_code == 200
    assert result.json()["admin"] is True
    assert "admin" in result.json()["roles"]
    assert "admin.dashboard.access" in result.json()["permissions"]


@pytest.mark.asyncio
async def test_login_rate_limit_blocks_repeated_bad_passwords(client):
    from app.core.config import settings

    previous_email_limit = settings.login_rate_limit_email_attempts
    settings.login_rate_limit_email_attempts = 3
    try:
        payload = {"email": "throttle@example.com", "password": "incorrect-password", "remember_me": False}
        for _ in range(3):
            response = await client.post("/api/v1/auth/login", json=payload)
            assert response.status_code == 401
        blocked = await client.post("/api/v1/auth/login", json=payload)
        assert blocked.status_code == 429
        assert blocked.headers["retry-after"]
    finally:
        settings.login_rate_limit_email_attempts = previous_email_limit


@pytest.mark.asyncio
async def test_device_limit_and_remote_device_revocation(client):
    payload = {
        "full_name": "Device Test User", "age": 25, "email": "devices@example.com",
        "password": "A-Strong-Password-2026", "password_confirmation": "A-Strong-Password-2026",
        "country_of_origin": "CU", "accept_terms": True,
    }
    assert (await client.post("/api/v1/auth/register", json=payload)).status_code == 201
    client.cookies.delete(settings.cookie_name)
    for _ in range(2):
        client.cookies.delete(settings.device_cookie_name)
        login = await client.post(
            "/api/v1/auth/login",
            json={"email": payload["email"], "password": payload["password"], "remember_me": True},
        )
        assert login.status_code == 200
    devices = await client.get("/api/v1/auth/devices")
    assert devices.status_code == 200
    assert len(devices.json()) == 3
    assert sum(1 for device in devices.json() if device["is_current"]) == 1

    client.cookies.delete(settings.device_cookie_name)
    blocked = await client.post(
        "/api/v1/auth/login",
        json={"email": payload["email"], "password": payload["password"], "remember_me": True},
    )
    assert blocked.status_code == 409

    first_device_id = devices.json()[0]["id"]
    revoked = await client.delete(f"/api/v1/auth/devices/{first_device_id}")
    assert revoked.status_code == 204
    allowed = await client.post(
        "/api/v1/auth/login",
        json={"email": payload["email"], "password": payload["password"], "remember_me": True},
    )
    assert allowed.status_code == 200


@pytest.mark.asyncio
async def test_sessions_can_be_listed_and_revoked_remotely(client):
    payload = {
        "full_name": "Session Test User", "age": 25, "email": "sessions@example.com",
        "password": "A-Strong-Password-2026", "password_confirmation": "A-Strong-Password-2026",
        "country_of_origin": "CU", "accept_terms": True,
    }
    assert (await client.post("/api/v1/auth/register", json=payload)).status_code == 201
    first_session = (await client.get("/api/v1/auth/sessions")).json()[0]
    second_login = await client.post(
        "/api/v1/auth/login",
        json={"email": payload["email"], "password": payload["password"], "remember_me": True},
    )
    assert second_login.status_code == 200
    sessions = await client.get("/api/v1/auth/sessions")
    assert sessions.status_code == 200
    assert len(sessions.json()) == 2
    assert sum(1 for session in sessions.json() if session["is_current"]) == 1
    revoked = await client.delete(f"/api/v1/auth/sessions/{first_session['id']}")
    assert revoked.status_code == 204
    remaining = await client.get("/api/v1/auth/sessions")
    assert remaining.status_code == 200
    assert len(remaining.json()) == 1
    assert (await client.get("/api/v1/auth/me")).status_code == 200
