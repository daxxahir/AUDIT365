from __future__ import annotations

from abc import ABC, abstractmethod
from typing import Any


class BaseConnector(ABC):
    """Contract that all AUDIT360 monitoring connectors must implement."""

    connector_type: str = "base"

    def __init__(self, connector_id: str, config: dict[str, Any], secret: str | None = None) -> None:
        self.connector_id = connector_id
        self.config = config
        self.secret = secret

    @abstractmethod
    async def connect(self) -> bool:
        ...

    @abstractmethod
    async def authenticate(self) -> bool:
        ...

    @abstractmethod
    async def test_connection(self) -> dict[str, Any]:
        ...

    @abstractmethod
    async def discover(self) -> dict[str, Any]:
        ...

    @abstractmethod
    async def collect_events(self, checkpoint: dict[str, Any] | None = None) -> dict[str, Any]:
        ...

    @abstractmethod
    async def collect_metadata(self) -> dict[str, Any]:
        ...

    @abstractmethod
    async def collect_snapshot(self) -> dict[str, Any]:
        ...

    @abstractmethod
    async def get_capabilities(self) -> list[dict[str, Any]]:
        ...

    @abstractmethod
    async def get_health(self) -> dict[str, Any]:
        ...

    @abstractmethod
    async def disconnect(self) -> None:
        ...
