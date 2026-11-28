from typing import Literal
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    app_name: str = "KubanFy 2 Auth API"
    environment: str = "development"
    database_url: str = "postgresql+asyncpg://kubanfy:change-me@localhost:5432/kubanfy_auth_v2"
    database_url_sync: str = "postgresql+psycopg://kubanfy:change-me@localhost:5432/kubanfy_auth_v2"
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"
    cookie_secure: bool = True
    cookie_samesite: Literal["lax", "strict", "none"] = "lax"
    cookie_name: str = "kubanfy_session"
    device_cookie_name: str = "kubanfy_device"
    device_cookie_days: int = 365
    max_devices_per_user: int = 3
    session_remember_days: int = 30
    session_short_hours: int = 12
    login_rate_limit_window_minutes: int = 15
    login_rate_limit_email_attempts: int = 5
    login_rate_limit_ip_attempts: int = 20
    trust_cloudflare_headers: bool = False
    terms_version: str = "draft-pending-v1"
    registration_enabled: bool = False
    email_provider: str = "disabled"
    email_provider_api_key: str = ""
    email_from: str = ""
    auth_web_url: str = ""
    password_reset_minutes: int = 30

    @property
    def cors_origin_list(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]


def normalize_async_database_url(url: str) -> str:
    if url.startswith("postgres://"):
        url = "postgresql+asyncpg://" + url.removeprefix("postgres://")
    elif url.startswith("postgresql://"):
        url = "postgresql+asyncpg://" + url.removeprefix("postgresql://")
    elif url.startswith("postgresql+psycopg://"):
        url = "postgresql+asyncpg://" + url.removeprefix("postgresql+psycopg://")

    parsed = urlsplit(url)
    query = []
    for key, value in parse_qsl(parsed.query, keep_blank_values=True):
        if key == "channel_binding":
            continue
        query.append(("ssl" if key == "sslmode" else key, value))
    return urlunsplit((parsed.scheme, parsed.netloc, parsed.path, urlencode(query), parsed.fragment))


def normalize_sync_database_url(url: str) -> str:
    if url.startswith("postgres://"):
        return "postgresql+psycopg://" + url.removeprefix("postgres://")
    if url.startswith("postgresql://"):
        return "postgresql+psycopg://" + url.removeprefix("postgresql://")
    if url.startswith("postgresql+asyncpg://"):
        return "postgresql+psycopg://" + url.removeprefix("postgresql+asyncpg://")
    return url


settings = Settings()
