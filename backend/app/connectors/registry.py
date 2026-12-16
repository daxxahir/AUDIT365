from __future__ import annotations

from typing import Type

from app.connectors.base import BaseConnector


class ConnectorRegistry:
    """Controlled registry of built-in verified connector classes."""

    def __init__(self) -> None:
        self._registry: dict[str, Type[BaseConnector]] = {}

    def register(self, connector_type: str, cls: Type[BaseConnector]) -> None:
        if not issubclass(cls, BaseConnector):
            raise TypeError(f"{cls} must inherit from BaseConnector")
        self._registry[connector_type] = cls

    def get(self, connector_type: str) -> Type[BaseConnector] | None:
        return self._registry.get(connector_type)

    def list_types(self) -> list[str]:
        return sorted(self._registry.keys())


connector_registry = ConnectorRegistry()
