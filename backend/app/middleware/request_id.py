from __future__ import annotations

import logging
import re
import threading
import time
import uuid
from collections import defaultdict
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import Response

from app.config.settings import get_settings
from app.core.logging import request_id_ctx

logger = logging.getLogger("veridox.http")

_UUID_SEGMENT_RE = re.compile(r"/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}")
_LATENCY_BUCKETS = (0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1.0, 2.5, 5.0, 10.0)


class MetricsCollector:
    """Thread-safe in-process Prometheus metrics collector (Golden Signals)."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self.in_flight = 0
        self.request_counts: dict[tuple[str, str, int], int] = defaultdict(int)
        self.duration_sum: dict[tuple[str, str], float] = defaultdict(float)
        self.duration_count: dict[tuple[str, str], int] = defaultdict(int)
        self.bucket_counts: dict[tuple[str, str, float], int] = defaultdict(int)

    @staticmethod
    def _normalize_path(path: str) -> str:
        return _UUID_SEGMENT_RE.sub("/{id}", path)

    def observe(self, method: str, path: str, status_code: int, duration_sec: float) -> None:
        norm_path = self._normalize_path(path)
        with self._lock:
            self.request_counts[(method, norm_path, status_code)] += 1
            self.duration_sum[(method, norm_path)] += duration_sec
            self.duration_count[(method, norm_path)] += 1
            for b in _LATENCY_BUCKETS:
                if duration_sec <= b:
                    self.bucket_counts[(method, norm_path, b)] += 1

    def render_prometheus(self) -> str:
        lines: list[str] = [
            "# HELP veridox_http_requests_in_flight Current number of in-flight HTTP requests",
            "# TYPE veridox_http_requests_in_flight gauge",
            f"veridox_http_requests_in_flight {self.in_flight}",
            "# HELP veridox_http_requests_total Total HTTP requests handled",
            "# TYPE veridox_http_requests_total counter",
        ]
        with self._lock:
            for (method, path, status_code), count in sorted(self.request_counts.items()):
                lines.append(
                    f'veridox_http_requests_total{{method="{method}",path="{path}",status="{status_code}"}} {count}'
                )
            lines.append("# HELP veridox_http_request_duration_seconds HTTP request latency histogram")
            lines.append("# TYPE veridox_http_request_duration_seconds histogram")
            for (method, path), total_count in sorted(self.duration_count.items()):
                for b in _LATENCY_BUCKETS:
                    c = self.bucket_counts.get((method, path, b), 0)
                    lines.append(
                        f'veridox_http_request_duration_seconds_bucket{{method="{method}",path="{path}",le="{b}"}} {c}'
                    )
                lines.append(
                    f'veridox_http_request_duration_seconds_bucket{{method="{method}",path="{path}",le="+Inf"}} {total_count}'
                )
                lines.append(
                    f'veridox_http_request_duration_seconds_sum{{method="{method}",path="{path}"}} {self.duration_sum[(method, path)]:.6f}'
                )
                lines.append(
                    f'veridox_http_request_duration_seconds_count{{method="{method}",path="{path}"}} {total_count}'
                )
        return "\n".join(lines) + "\n"


metrics_collector = MetricsCollector()


def get_client_ip(request: Request) -> str:
    """Resolve client IP safely, trusting X-Forwarded-For/X-Real-IP only from configured trusted proxies."""
    peer_ip = request.client.host if request.client else "unknown"
    trusted = set(get_settings().trusted_proxy_ips)
    if peer_ip in trusted:
        xff = request.headers.get("x-forwarded-for")
        if xff:
            parts = [p.strip() for p in xff.split(",") if p.strip()]
            for candidate in parts:
                if candidate not in trusted:
                    return candidate
            if parts:
                return parts[0]
        x_real = request.headers.get("x-real-ip")
        if x_real and x_real.strip():
            return x_real.strip()
    return peer_ip


class RequestIdMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next) -> Response:
        req_id = request.headers.get("X-Request-ID") or str(uuid.uuid4())
        traceparent = request.headers.get("traceparent")
        if not traceparent:
            trace_id = uuid.uuid4().hex
            span_id = uuid.uuid4().hex[:16]
            traceparent = f"00-{trace_id}-{span_id}-01"

        token = request_id_ctx.set(req_id)
        start = time.perf_counter()
        metrics_collector.in_flight += 1
        status_code = 500
        try:
            response = await call_next(request)
            status_code = response.status_code
            duration_sec = time.perf_counter() - start
            response.headers["X-Request-ID"] = req_id
            response.headers["traceparent"] = traceparent
            response.headers["X-Response-Time-Ms"] = f"{duration_sec * 1000:.2f}"
            response.headers["X-Content-Type-Options"] = "nosniff"
            response.headers["X-Frame-Options"] = "DENY"
            response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
            response.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
            if request.url.path.startswith("/api/"):
                response.headers.setdefault("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
            if get_settings().app_env.lower() == "production":
                response.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
            if request.url.path.startswith("/api/v1/auth"):
                response.headers["Cache-Control"] = "no-store"
                response.headers["Pragma"] = "no-cache"
            return response
        finally:
            metrics_collector.in_flight = max(0, metrics_collector.in_flight - 1)
            if request.url.path != "/metrics":
                metrics_collector.observe(request.method, request.url.path, status_code, time.perf_counter() - start)
            request_id_ctx.reset(token)
