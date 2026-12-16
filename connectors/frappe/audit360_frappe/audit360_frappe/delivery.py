"""Central delivery with retry support through the Frappe job queue."""
import requests
import frappe


def _settings():
    settings = frappe.get_single("AUDIT360 Connector Settings")
    return settings, settings.get_password("api_token")


def _post(url, token, body):
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    response = requests.post(url, json=body, headers=headers, timeout=(3, 15))
    response.raise_for_status()
    return response.json() if response.content else {}


def send_events(system_id, events):
    settings, token = _settings()
    if not settings.enabled or not settings.endpoint_url or not system_id:
        return
    try:
        _post(settings.endpoint_url.rstrip("/") + "/api/v1/ingest/events", token,
              {"system_id": system_id, "events": events})
    except Exception:
        frappe.log_error(title="AUDIT360: event delivery failed")
        raise


def send_snapshot(system_id, scan_id, components, coverage):
    settings, token = _settings()
    if not settings.enabled or not settings.endpoint_url or not system_id:
        return
    try:
        _post(f"{settings.endpoint_url.rstrip('/')}/api/v1/ingest/systems/{system_id}/snapshots",
              token, {"scan_id": scan_id, "components": components, "coverage": coverage})
    except Exception:
        frappe.log_error(title="AUDIT360: inventory delivery failed")
        raise


def send_health(system_id, coverage):
    settings, token = _settings()
    if not settings.enabled or not settings.endpoint_url or not system_id:
        return
    _post(f"{settings.endpoint_url.rstrip('/')}/api/v1/ingest/systems/{system_id}/health",
          token, {"state": "healthy", "coverage": coverage})
