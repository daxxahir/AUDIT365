from __future__ import annotations

from functools import lru_cache

import redis

from app.config.settings import get_settings


@lru_cache
def _get_redis_pool(redis_url: str) -> redis.ConnectionPool:
    return redis.ConnectionPool.from_url(
        redis_url,
        socket_connect_timeout=1,
        socket_timeout=1,
        max_connections=20,
    )


def get_redis_client() -> redis.Redis:
    """Return a Redis client backed by a shared connection pool."""
    settings = get_settings()
    return redis.Redis(connection_pool=_get_redis_pool(settings.redis_url))
