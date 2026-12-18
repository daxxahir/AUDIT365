from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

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
    logger.info("VERIDOX backend starting (env=%s, version=%s)", settings.app_env, settings.app_version)
    yield
    logger.info("VERIDOX backend shutting down")


def create_app() -> FastAPI:
    app = FastAPI(
        title=settings.app_name,
        version=settings.app_version,
        openapi_url=f"{settings.api_v1_prefix}/openapi.json",
        docs_url=f"{settings.api_v1_prefix}/docs",
        redoc_url=f"{settings.api_v1_prefix}/redoc",
        lifespan=lifespan,
    )

    app.add_middleware(RequestIdMiddleware)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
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
