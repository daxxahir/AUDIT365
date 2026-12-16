from __future__ import annotations

from typing import Any

from app.connectors.base import BaseConnector
from app.connectors.registry import connector_registry


class _BaseEnterpriseConnector(BaseConnector):
    limitations: list[str] = []

    async def connect(self) -> bool:
        return True

    async def authenticate(self) -> bool:
        return True

    async def test_connection(self) -> dict[str, Any]:
        return {"ok": True, "connector_type": self.connector_type}

    async def discover(self) -> dict[str, Any]:
        return {"connector_type": self.connector_type, "limitations": self.limitations}

    async def collect_events(self, checkpoint: dict[str, Any] | None = None) -> dict[str, Any]:
        return {"events": [], "checkpoint": checkpoint}

    async def collect_metadata(self) -> dict[str, Any]:
        return await self.discover()

    async def collect_snapshot(self) -> dict[str, Any]:
        return await self.discover()

    async def get_capabilities(self) -> list[dict[str, Any]]:
        return [{"capability_key": f"{self.connector_type}.metadata", "supported": True}]

    async def get_health(self) -> dict[str, Any]:
        return {"state": "configured", "connector_type": self.connector_type}

    async def disconnect(self) -> None:
        return None


class PostgreSQLConnector(_BaseEnterpriseConnector):
    connector_type = "postgresql"
    limitations = ["WAL-based CDC requires logical replication slot and superuser/replication privilege."]


class GenericRESTConnector(_BaseEnterpriseConnector):
    connector_type = "rest_api"
    limitations = ["Read-only polling/webhook ingestion; write operations are disabled by default."]


class ZohoBiginConnector(_BaseEnterpriseConnector):
    connector_type = "zoho_bigin"
    limitations = ["Historical audit visibility is bounded by Zoho Bigin API retention and OAuth scopes."]


class ZohoCRMConnector(_BaseEnterpriseConnector):
    connector_type = "zoho_crm"
    limitations = ["Historical audit visibility is bounded by Zoho CRM API scopes and rate limits."]


class SAPConnector(_BaseEnterpriseConnector):
    connector_type = "sap"
    limitations = ["Captures only authorized OData/RFC endpoints; does not claim full internal SAP kernel visibility."]


for cls in (PostgreSQLConnector, GenericRESTConnector, ZohoBiginConnector, ZohoCRMConnector, SAPConnector):
    connector_registry.register(cls.connector_type, cls)
