from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware

from app.api.v1.agents import router as agents_router
from app.api.v1.audit_management import router as audit_management_router
from app.api.v1.auth import router as auth_router
from app.api.v1.clients import router as clients_router
from app.api.v1.configuration import router as configuration_router
from app.api.v1.database_audit import router as database_audit_router
from app.api.v1.discovery import router as discovery_router
from app.api.v1.engagements import router as engagements_router
from app.api.v1.events import router as events_router
from app.api.v1.governance import router as governance_router
from app.api.v1.health import router as health_router
from app.api.v1.monitoring_engines import router as monitoring_engines_router
from app.api.v1.notifications import router as notifications_router
from app.api.v1.reports import router as reports_router
from app.api.v1.systems import router as systems_router
from app.api.v1.users import router as users_router
from app.config.settings import get_settings
from app.core.exceptions import register_exception_handlers
from app.core.logging import configure_logging
from app.middleware.request_id import RequestIdMiddleware

settings = get_settings()
configure_logging(level=settings.log_level, fmt=settings.log_format)
logger = logging.getLogger("veridox.app")


@asynccontextmanager
async def lifespan(_: FastAPI):
    if settings.app_env.lower() == "production":
        if settings.jwt_secret_key == "dev-only-change-in-production-32-bytes" or len(settings.jwt_secret_key) < 32:
            raise RuntimeError("Production startup blocked: JWT_SECRET_KEY must be set to a strong 32+ char secret.")
        if not settings.connector_encryption_key or settings.connector_encryption_key == settings.jwt_secret_key:
            raise RuntimeError("Production startup blocked: CONNECTOR_ENCRYPTION_KEY must be set and distinct from JWT_SECRET_KEY.")
        if "veridox_dev_password" in settings.database_url:
            raise RuntimeError("Production startup blocked: default dev database password cannot be used in production.")
    logger.info("VERIDOX backend starting (env=%s, version=%s)", settings.app_env, settings.app_version)
    yield
    logger.info("VERIDOX backend shutting down")


def create_app() -> FastAPI:
    is_prod = settings.app_env.lower() == "production"
    app = FastAPI(
        title=settings.app_name,
        version=settings.app_version,
        openapi_url=None if is_prod else f"{settings.api_v1_prefix}/openapi.json",
        docs_url=None if is_prod else f"{settings.api_v1_prefix}/docs",
        redoc_url=None if is_prod else f"{settings.api_v1_prefix}/redoc",
        lifespan=lifespan,
    )

    app.add_middleware(GZipMiddleware, minimum_size=1024)
    app.add_middleware(RequestIdMiddleware)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_origin_regex=r"^https?://(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)(:\d+)?$",
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    register_exception_handlers(app)
    app.include_router(health_router)
    app.include_router(auth_router)
    app.include_router(users_router)
    app.include_router(clients_router)
    app.include_router(engagements_router)
    app.include_router(systems_router)
    app.include_router(events_router)
    app.include_router(discovery_router)
    app.include_router(configuration_router)
    app.include_router(database_audit_router)
    app.include_router(monitoring_engines_router)
    app.include_router(audit_management_router)
    app.include_router(governance_router)
    app.include_router(agents_router)
    app.include_router(notifications_router)
    app.include_router(reports_router)
    return app


app = create_app()
