from __future__ import annotations

import hashlib
import json
import logging
import time
from datetime import datetime, timezone
from typing import Any
from urllib.parse import urlparse

import httpx
from sqlalchemy.orm import Session

from app.connectors.base import BaseConnector
from app.connectors.frappe import validate_outbound_url
from app.connectors.registry import connector_registry
from app.core.security import decrypt_connector_secret, encrypt_connector_secret
from app.models.organization import Connector, ConnectorCredential

logger = logging.getLogger("veridox.connectors.zoho_bigin")

ZOHO_REGIONS: dict[str, tuple[str, str]] = {
    "com": ("https://accounts.zoho.com", "https://www.zohoapis.com"),
    "in": ("https://accounts.zoho.in", "https://www.zohoapis.in"),
    "eu": ("https://accounts.zoho.eu", "https://www.zohoapis.eu"),
    "com.au": ("https://accounts.zoho.com.au", "https://www.zohoapis.com.au"),
    "jp": ("https://accounts.zoho.jp", "https://www.zohoapis.jp"),
    "ca": ("https://accounts.zohocloud.ca", "https://www.zohoapis.ca"),
    "sa": ("https://accounts.zoho.sa", "https://www.zohoapis.sa"),
    "uk": ("https://accounts.zoho.uk", "https://www.zohoapis.uk"),
}

DEFAULT_BIGIN_MODULES: tuple[str, ...] = (
    "Contacts",
    "Accounts",
    "Deals",
    "Tasks",
    "Events",
    "Calls",
    "Notes",
)


def parse_zoho_secret(raw_secret: str | None) -> dict[str, str]:
    """Parse encrypted Zoho Bigin secret payload (JSON or colon-delimited)."""
    if not raw_secret:
        return {}
    stripped = raw_secret.strip()
    if stripped.startswith("{"):
        try:
            data = json.loads(stripped)
            if isinstance(data, dict):
                return {str(k): str(v).strip() for k, v in data.items() if v is not None and str(v).strip()}
        except json.JSONDecodeError:
            pass
    parts = [p.strip() for p in stripped.split(":")]
    if len(parts) >= 3:
        return {"client_id": parts[0], "client_secret": parts[1], "refresh_token": ":".join(parts[2:])}
    if len(parts) == 2:
        return {"client_id": parts[0], "client_secret": parts[1]}
    return {"refresh_token": stripped}


def resolve_zoho_urls(config: dict[str, Any] | None) -> tuple[str, str]:
    """Resolve Zoho Accounts and Bigin API base URLs from connector config."""
    cfg = config or {}
    region = str(cfg.get("region") or "").strip().lower()
    base_url = str(cfg.get("base_url") or "").strip()

    if not region and base_url:
        host = (urlparse(base_url).hostname or "").lower()
        for code in sorted(ZOHO_REGIONS.keys(), key=len, reverse=True):
            if host.endswith(f".{code}"):
                region = code
                break

    if region not in ZOHO_REGIONS:
        region = "com"

    default_accounts, default_api = ZOHO_REGIONS[region]
    accounts_url = str(cfg.get("accounts_url") or default_accounts).strip()
    api_url = base_url if (base_url and "zohoapis." in base_url) else default_api

    allow_private = bool(cfg.get("allow_private_network", False))
    return (
        validate_outbound_url(accounts_url, allow_private=allow_private),
        validate_outbound_url(api_url, allow_private=allow_private),
    )


def parse_zoho_dt(val: str | None) -> datetime | None:
    if not val:
        return None
    try:
        dt = datetime.fromisoformat(val)
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except Exception:
        return None


def _exchange_token(
    accounts_url: str,
    params: dict[str, str],
    timeout: float = 25.0,
) -> tuple[dict[str, Any] | None, str | None]:
    http_timeout = httpx.Timeout(connect=10.0, read=timeout, write=15.0, pool=10.0)
    resp: httpx.Response | None = None
    last_exc: Exception | None = None
    for attempt in range(2):
        try:
            with httpx.Client(timeout=http_timeout) as client:
                resp = client.post(f"{accounts_url}/oauth/v2/token", data=params)
            last_exc = None
            break
        except (httpx.TimeoutException, httpx.TransportError) as exc:
            last_exc = exc
            if attempt == 0:
                time.sleep(0.8)
        except Exception as exc:
            return None, f"Zoho OAuth request failed: {exc}"

    if last_exc is not None or resp is None:
        return None, f"Zoho OAuth request failed: {last_exc}"

    data = resp.json() if resp.content else {}

    if resp.status_code != 200 or "error" in data:
        err = data.get("error") or data.get("message") or f"HTTP {resp.status_code}"
        return None, f"Zoho OAuth error: {err}"

    if not data.get("access_token"):
        return None, "Zoho OAuth response missing access_token"
    return data, None


def obtain_zoho_access_token(
    db: Session | None,
    connector: Connector | None,
    cred: ConnectorCredential | None,
    raw_secret: str | None,
    accounts_url: str,
) -> tuple[str | None, str | None]:
    """Return a valid Zoho OAuth access_token, exchanging grant_code or refresh_token as needed."""
    creds = parse_zoho_secret(raw_secret)
    if creds.get("access_token") and not creds.get("refresh_token") and not creds.get("grant_code"):
        return creds["access_token"], None

    client_id = creds.get("client_id", "")
    client_secret = creds.get("client_secret", "")
    if not client_id or not client_secret:
        return None, "Zoho Bigin connector requires client_id and client_secret in credentials."

    refresh_token = creds.get("refresh_token", "")
    grant_code = creds.get("grant_code", "") or creds.get("code", "")

    if refresh_token:
        data, err = _exchange_token(
            accounts_url,
            {
                "grant_type": "refresh_token",
                "client_id": client_id,
                "client_secret": client_secret,
                "refresh_token": refresh_token,
            },
        )
        if err or not data:
            return None, err
        return str(data["access_token"]), None

    if grant_code:
        payload: dict[str, str] = {
            "grant_type": "authorization_code",
            "client_id": client_id,
            "client_secret": client_secret,
            "code": grant_code,
        }
        if creds.get("redirect_uri"):
            payload["redirect_uri"] = creds["redirect_uri"]
        data, err = _exchange_token(accounts_url, payload)
        if err or not data:
            return None, err

        new_refresh = data.get("refresh_token")
        if new_refresh and db is not None and cred is not None and connector is not None:
            updated = {
                "client_id": client_id,
                "client_secret": client_secret,
                "refresh_token": str(new_refresh),
            }
            if creds.get("redirect_uri"):
                updated["redirect_uri"] = creds["redirect_uri"]
            serialized = json.dumps(updated)
            cred.encrypted_secret = encrypt_connector_secret(serialized)
            cred.key_fingerprint = hashlib.sha256(serialized.encode("utf-8")).hexdigest()[:16]
            db.flush()
        return str(data["access_token"]), None

    return (
        None,
        "Zoho Bigin requires a refresh_token or a one-time Zoho Self-Client grant_code in addition to client_id and client_secret.",
    )


class ZohoBiginConnector(BaseConnector):
    connector_type = "zoho_bigin"
    limitations = [
        "Historical audit visibility is bounded by Zoho Bigin API retention and OAuth scopes (ZohoBigin.modules.READ, ZohoBigin.settings.READ, ZohoBigin.users.READ).",
    ]

    def __init__(self, connector_id: str, config: dict[str, Any], secret: str | None = None) -> None:
        super().__init__(connector_id, config, secret)
        self._client: httpx.AsyncClient | None = None
        self.accounts_url: str = ""
        self.api_base_url: str = ""
        self._access_token: str | None = None

    async def connect(self) -> bool:
        self.accounts_url, self.api_base_url = resolve_zoho_urls(self.config)
        token, err = obtain_zoho_access_token(None, None, None, self.secret, self.accounts_url)
        if err or not token:
            raise ValueError(err or "Failed to obtain Zoho access token")
        self._access_token = token
        self._client = httpx.AsyncClient(
            base_url=self.api_base_url,
            headers={"Authorization": f"Zoho-oauthtoken {token}", "Accept": "application/json"},
            timeout=httpx.Timeout(
                connect=10.0,
                read=float(self.config.get("timeout_seconds", 30.0)),
                write=15.0,
                pool=10.0,
            ),
        )
        return True

    async def authenticate(self) -> bool:
        if not self._client:
            await self.connect()
        assert self._client is not None
        resp = await self._client.get("/bigin/v2/users", params={"type": "CurrentUser"})
        return resp.status_code == 200

    async def test_connection(self) -> dict[str, Any]:
        if not self._client:
            await self.connect()
        assert self._client is not None
        resp = await self._client.get("/bigin/v2/users", params={"type": "CurrentUser"})
        return {"ok": resp.status_code == 200, "status_code": resp.status_code, "api_base_url": self.api_base_url}

    async def discover(self) -> dict[str, Any]:
        if not self._client:
            await self.connect()
        assert self._client is not None
        mod_resp = await self._client.get("/bigin/v2/settings/modules")
        modules = mod_resp.json().get("modules", []) if mod_resp.status_code == 200 else []
        usr_resp = await self._client.get("/bigin/v2/users", params={"type": "AllUsers"})
        users = usr_resp.json().get("users", []) if usr_resp.status_code == 200 else []
        return {
            "connector_type": self.connector_type,
            "api_base_url": self.api_base_url,
            "modules": modules,
            "users": users,
            "limitations": self.limitations,
        }

    async def collect_events(self, checkpoint: dict[str, Any] | None = None) -> dict[str, Any]:
        return {"events": [], "checkpoint": checkpoint}

    async def collect_metadata(self) -> dict[str, Any]:
        return await self.discover()

    async def collect_snapshot(self) -> dict[str, Any]:
        return await self.discover()

    async def get_capabilities(self) -> list[dict[str, Any]]:
        return [
            {"capability_key": "zoho_bigin.modules", "supported": True},
            {"capability_key": "zoho_bigin.users", "supported": True},
            {"capability_key": "zoho_bigin.records_incremental", "supported": True},
            {"capability_key": "zoho_bigin.oauth_refresh", "supported": True},
        ]

    async def get_health(self) -> dict[str, Any]:
        try:
            res = await self.test_connection()
            return {"state": "healthy" if res["ok"] else "degraded", "details": res}
        except Exception as exc:
            return {"state": "error", "error": str(exc)}

    async def disconnect(self) -> None:
        if self._client is not None:
            await self._client.aclose()
            self._client = None


def get_decrypted_zoho_secret(cred: ConnectorCredential | None) -> str | None:
    if not cred:
        return None
    return decrypt_connector_secret(cred.encrypted_secret)


connector_registry.register(ZohoBiginConnector.connector_type, ZohoBiginConnector)
