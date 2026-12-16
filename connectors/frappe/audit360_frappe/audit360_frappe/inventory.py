"""Best-effort metadata inventory, with explicit per-category coverage."""
import hashlib
import json
import uuid

import frappe


def _safe(value):
    if isinstance(value, dict):
        return {k: "[REDACTED]" if any(s in k.lower() for s in ("password", "secret", "token", "private_key")) else _safe(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_safe(v) for v in value]
    return value


def collect_inventory():
    components = []
    doctypes = frappe.get_all("DocType", fields=["name", "module", "custom", "issingle", "istable", "is_virtual", "is_submittable", "autoname"])
    for dt in doctypes:
        try:
            meta = frappe.get_meta(dt.name)
            fields = []
            for df in meta.fields:
                fields.append({"name": df.fieldname, "label": df.label, "type": df.fieldtype,
                  "required": bool(df.reqd), "read_only": bool(df.read_only), "hidden": bool(df.hidden),
                  "default": _safe(df.default), "options": _safe(df.options), "fetch_from": df.fetch_from,
                  "depends_on": df.depends_on, "permlevel": df.permlevel, "idx": df.idx})
            key = "doctype:" + dt.name
            components.append({"key": key, "type": "doctype", "name": dt.name, "enabled": True,
              "metadata": {"module": dt.module, "custom": dt.custom, "single": dt.issingle,
                "child_table": dt.istable, "virtual": getattr(dt, "is_virtual", False),
                "submittable": dt.is_submittable, "autoname": dt.autoname,
                "permissions": [p.as_dict() for p in meta.permissions], "fields": fields}})
        except Exception:
            frappe.log_error(title=f"AUDIT360 inventory: unable to inspect DocType {dt.name}")
    coverage = {"doctype_metadata": "complete_for_accessible_doctypes", "doctype_count": len(doctypes),
      "docfield_definitions": "complete_for_accessible_doctypes", "scripts_workflows_reports": "not_yet_scanned",
      "application_code": "not_scanned", "database_schema": "not_observed_by_frappe_connector",
      "runtime_function_execution": "partial_document_hooks_only", "browser_activity": "not_observed"}
    return components, coverage


def schedule_scan():
    settings = frappe.get_single("AUDIT360 Connector Settings")
    if not settings.enabled or not settings.connected_system_id:
        return
    frappe.enqueue("audit360_frappe.inventory.run_scan", queue="long", enqueue_after_commit=True)


def run_scan():
    from audit360_frappe.delivery import send_health, send_snapshot
    settings = frappe.get_single("AUDIT360 Connector Settings")
    if not settings.enabled or not settings.connected_system_id:
        return
    components, coverage = collect_inventory()
    send_snapshot(settings.connected_system_id, str(uuid.uuid4()), components, coverage)
    send_health(settings.connected_system_id, coverage)
