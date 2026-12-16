from __future__ import annotations

import ipaddress
import socket
from typing import Any
from urllib.parse import urlparse

import httpx

from app.connectors.base import BaseConnector
from app.connectors.registry import connector_registry


def validate_outbound_url(url: str, allow_private: bool = False) -> str:
    parsed = urlparse(url)
    if parsed.scheme not in ("https", "http") or not parsed.hostname:
        raise ValueError("Invalid connector URL")
    if parsed.scheme == "http" and not allow_private:
        raise ValueError("HTTPS is required for external Frappe connections")
    if not allow_private:
        try:
            ip = ipaddress.ip_address(socket.gethostbyname(parsed.hostname))
            if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved:
                raise ValueError("Private/loopback network targets are blocked by SSRF policy")
        except socket.gaierror as exc:
            raise ValueError(f"DNS resolution failed for {parsed.hostname}") from exc
    return url.rstrip("/")


class FrappeConnector(BaseConnector):
    connector_type = "frappe"

    def __init__(self, connector_id: str, config: dict[str, Any], secret: str | None = None) -> None:
        super().__init__(connector_id, config, secret)
        self._client: httpx.AsyncClient | None = None
        self.base_url: str = ""

    def _headers(self) -> dict[str, str]:
        api_key = self.config.get("api_key", "")
        api_secret = self.secret or ""
        return {"Authorization": f"token {api_key}:{api_secret}", "Accept": "application/json"}

    async def connect(self) -> bool:
        allow_private = bool(self.config.get("allow_private_network", False))
        self.base_url = validate_outbound_url(self.config["base_url"], allow_private=allow_private)
        self._client = httpx.AsyncClient(
            base_url=self.base_url,
            headers=self._headers(),
            timeout=float(self.config.get("timeout_seconds", 15.0)),
            verify=bool(self.config.get("verify_tls", True)),
        )
        return True

    async def authenticate(self) -> bool:
        if not self._client:
            await self.connect()
        assert self._client is not None
        resp = await self._client.get("/api/method/frappe.auth.get_logged_user")
        return resp.status_code == 200

    async def test_connection(self) -> dict[str, Any]:
        if not self._client:
            await self.connect()
        assert self._client is not None
        resp = await self._client.get("/api/method/frappe.auth.get_logged_user")
        return {"ok": resp.status_code == 200, "status_code": resp.status_code}

    async def discover(self) -> dict[str, Any]:
        if not self._client:
            await self.connect()
        assert self._client is not None
        apps_resp = await self._client.get("/api/method/frappe.utils.change_log.get_versions")
        apps = apps_resp.json().get("message", {}) if apps_resp.status_code == 200 else {}
        dt_resp = await self._client.get(
            "/api/resource/DocType",
            params={"fields": '["name","module","issingle","istable","is_submittable","is_virtual","modified"]', "limit_page_length": 500},
        )
        doctypes = dt_resp.json().get("data", []) if dt_resp.status_code == 200 else []
        cf_resp = await self._client.get(
            "/api/resource/Custom Field",
            params={"fields": '["name","dt","fieldname","label","fieldtype","reqd","read_only","hidden","modified"]', "limit_page_length": 500},
        )
        custom_fields = cf_resp.json().get("data", []) if cf_resp.status_code == 200 else []
        ps_resp = await self._client.get(
            "/api/resource/Property Setter",
            params={"fields": '["name","doc_type","field_name","property","value","modified"]', "limit_page_length": 500},
        )
        property_setters = ps_resp.json().get("data", []) if ps_resp.status_code == 200 else []
        return {
            "apps": apps,
            "doctypes": doctypes,
            "custom_fields": custom_fields,
            "property_setters": property_setters,
            "limitations": [
                "REST API discovery does not capture direct SQL modifications, OS-level file edits, or unlogged framework internals."
            ],
        }

    async def collect_events(self, checkpoint: dict[str, Any] | None = None) -> dict[str, Any]:
        return {"events": [], "checkpoint": checkpoint}

    async def collect_metadata(self) -> dict[str, Any]:
        return await self.discover()

    async def collect_snapshot(self) -> dict[str, Any]:
        return await self.discover()

    async def get_capabilities(self) -> list[dict[str, Any]]:
        return [
            {"capability_key": "frappe.apps", "supported": True},
            {"capability_key": "frappe.doctypes", "supported": True},
            {"capability_key": "frappe.custom_fields", "supported": True},
            {"capability_key": "frappe.property_setters", "supported": True},
            {"capability_key": "frappe.workflows", "supported": True},
            {"capability_key": "frappe.direct_sql", "supported": False, "limitation_note": "Requires Stage 7 MariaDB/MySQL audit engine"},
        ]

    async def get_health(self) -> dict[str, Any]:
        res = await self.test_connection()
        return {"state": "healthy" if res["ok"] else "degraded", "details": res}

    async def disconnect(self) -> None:
        if self._client:
            await self._client.aclose()
            self._client = None


connector_registry.register("frappe", FrappeConnector)
