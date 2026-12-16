from __future__ import annotations

from typing import Any

from app.connectors.base import BaseConnector
from app.connectors.registry import connector_registry


class MariaDBConnector(BaseConnector):
    connector_type = "mariadb"

    async def connect(self) -> bool:
        return bool(self.config.get("host"))

    async def authenticate(self) -> bool:
        return bool(self.config.get("username"))

    async def test_connection(self) -> dict[str, Any]:
        return {"ok": bool(self.config.get("host") and self.config.get("username")), "engine": self.config.get("engine", "mariadb")}

    async def discover(self) -> dict[str, Any]:
        return {
            "engine": self.config.get("engine", "mariadb"),
            "version": self.config.get("version", "unknown"),
            "tables": self.config.get("tables", []),
            "users": self.config.get("users", []),
        }

    async def collect_events(self, checkpoint: dict[str, Any] | None = None) -> dict[str, Any]:
        return {"events": [], "checkpoint": checkpoint}

    async def collect_metadata(self) -> dict[str, Any]:
        return await self.discover()

    async def collect_snapshot(self) -> dict[str, Any]:
        return await self.discover()

    async def get_capabilities(self) -> list[dict[str, Any]]:
        audit_method = self.config.get("audit_method", "binlog_cdc")
        return [
            {"capability_key": "db.native_audit", "supported": audit_method == "native_audit"},
            {"capability_key": "db.binlog_cdc", "supported": audit_method == "binlog_cdc"},
            {"capability_key": "db.query_audit_log", "supported": audit_method == "query_audit_log", "limitation_note": "Query logs do not provide row-level before/after values"},
            {"capability_key": "db.controlled_triggers", "supported": False, "limitation_note": "Triggers are never auto-installed without explicit approval"},
        ]

    async def get_health(self) -> dict[str, Any]:
        return {"state": "configured", "audit_method": self.config.get("audit_method", "binlog_cdc")}

    async def disconnect(self) -> None:
        return None


connector_registry.register("mariadb", MariaDBConnector)
connector_registry.register("mysql", MariaDBConnector)
