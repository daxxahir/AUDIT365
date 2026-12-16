from __future__ import annotations

import json
import time
import urllib.request
import uuid
from typing import Any


class Audit360Client:
    """Lightweight AUDIT360 Python SDK with offline buffering and retry."""

    def __init__(self, base_url: str, access_token: str, system_id: str, max_retries: int = 3) -> None:
        self.base_url = base_url.rstrip("/")
        self.access_token = access_token
        self.system_id = system_id
        self.max_retries = max_retries
        self.buffer: list[dict[str, Any]] = []

    def queue_event(self, event_type: str, event_category: str, event_source: str, **kwargs: Any) -> None:
        self.buffer.append({
            "event_type": event_type,
            "event_category": event_category,
            "event_source": event_source,
            "source_event_id": kwargs.pop("source_event_id", str(uuid.uuid4())),
            **kwargs,
        })

    def flush(self) -> dict[str, Any]:
        if not self.buffer:
            return {"accepted": 0, "duplicates": 0}
        payload = json.dumps({"system_id": self.system_id, "events": self.buffer}).encode("utf-8")
        req = urllib.request.Request(
            f"{self.base_url}/api/v1/events/ingest",
            data=payload,
            method="POST",
            headers={"Authorization": f"Bearer {self.access_token}", "Content-Type": "application/json"},
        )
        for attempt in range(self.max_retries):
            try:
                with urllib.request.urlopen(req, timeout=10) as resp:
                    result = json.loads(resp.read().decode("utf-8"))
                    self.buffer.clear()
                    return result
            except Exception:
                if attempt == self.max_retries - 1:
                    raise
                time.sleep(0.5 * (2**attempt))
        return {"accepted": 0, "duplicates": 0}
