from __future__ import annotations

from collections import defaultdict
from typing import Any

from fastapi import WebSocket


class ConnectionManager:
    """Channel-scoped WebSocket connection manager for live audit event/alert updates."""

    def __init__(self) -> None:
        self._channels: dict[str, set[WebSocket]] = defaultdict(set)

    async def connect(self, channel: str, websocket: WebSocket) -> None:
        await websocket.accept()
        self._channels[channel].add(websocket)

    def disconnect(self, channel: str, websocket: WebSocket) -> None:
        peers = self._channels.get(channel)
        if not peers:
            return
        peers.discard(websocket)
        if not peers:
            self._channels.pop(channel, None)

    async def broadcast(self, channel: str, payload: dict[str, Any]) -> None:
        peers = list(self._channels.get(channel, ()))
        for ws in peers:
            try:
                await ws.send_json(payload)
            except Exception:
                self.disconnect(channel, ws)


ws_manager = ConnectionManager()
