from __future__ import annotations

from datetime import datetime, timezone

import redis
from fastapi import APIRouter, status
from fastapi.responses import JSONResponse, PlainTextResponse

from app.config.settings import get_settings
from app.core.redis_client import get_redis_client
from app.database.session import check_database_health
from app.middleware.request_id import metrics_collector

router = APIRouter(tags=["health"])


def _check_redis(_: str) -> bool:
    client = get_redis_client()
    return bool(client.ping())


def _health_payload() -> tuple[int, dict]:
    settings = get_settings()
    checks: dict[str, str] = {"database": "error", "redis": "error"}
    try:
        if check_database_health():
            checks["database"] = "ok"
    except Exception as exc:
        checks["database"] = f"error: {type(exc).__name__}"

    try:
        if _check_redis(settings.redis_url):
            checks["redis"] = "ok"
    except Exception as exc:
        checks["redis"] = f"error: {type(exc).__name__}"

    all_ok = checks["database"] == "ok" and checks["redis"] == "ok"
    http_status = status.HTTP_200_OK if all_ok else status.HTTP_503_SERVICE_UNAVAILABLE
    return http_status, {
        "status": "ok" if all_ok else "degraded",
        "service": settings.app_name,
        "version": settings.app_version,
        "environment": settings.app_env,
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "checks": checks,
    }


@router.get("/health")
def health() -> JSONResponse:
    code, payload = _health_payload()
    return JSONResponse(status_code=code, content=payload)


@router.get("/health/live")
@router.get("/healthz")
def health_live() -> dict[str, str]:
    return {"status": "alive"}


@router.get("/health/ready")
@router.get("/readyz")
def health_ready() -> JSONResponse:
    code, payload = _health_payload()
    return JSONResponse(status_code=code, content=payload)


@router.get("/api/v1/health")
def api_v1_health() -> JSONResponse:
    code, payload = _health_payload()
    return JSONResponse(status_code=code, content=payload)


@router.get("/metrics", response_class=PlainTextResponse)
def prometheus_metrics() -> PlainTextResponse:
    return PlainTextResponse(
        content=metrics_collector.render_prometheus(),
        media_type="text/plain; version=0.0.4; charset=utf-8",
    )
