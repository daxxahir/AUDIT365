from __future__ import annotations

from functools import lru_cache
from typing import List

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(".env", "../.env"),
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    app_name: str = "VERIDOX"
    app_env: str = "development"
    app_version: str = "0.1.0"
    api_v1_prefix: str = "/api/v1"
    log_level: str = "INFO"
    log_format: str = "json"

    backend_host: str = "0.0.0.0"
    backend_port: int = 8000
    cors_origins: List[str] = Field(
        default_factory=lambda: ["http://127.0.0.1:3000", "http://localhost:3000"]
    )
    trusted_proxy_ips: List[str] = Field(
        default_factory=lambda: ["127.0.0.1", "::1"]
    )

    database_url: str = "postgresql+psycopg://veridox:veridox_dev_password@127.0.0.1:5432/veridox"
    redis_url: str = "redis://127.0.0.1:6379/0"
    celery_broker_url: str = "redis://127.0.0.1:6379/0"
    celery_result_backend: str = "redis://127.0.0.1:6379/1"

    jwt_secret_key: str = "dev-only-change-in-production-32-bytes"
    connector_encryption_key: str | None = None
    access_token_expire_minutes: int = 15
    refresh_token_expire_days: int = 7

    s3_endpoint_url: str = "http://127.0.0.1:9000"
    s3_bucket_name: str = "veridox-evidence"
    s3_region: str = "us-east-1"


@lru_cache
def get_settings() -> Settings:
    return Settings()
