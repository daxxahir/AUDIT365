"""Document lifecycle hooks. Delivery is queued so central downtime doesn't slow writes."""
from __future__ import annotations

import json
import uuid

import frappe

IGNORED = {"AUDIT360 Connector Settings"}
SENSITIVE = ("password", "secret", "token", "api_key", "access_key", "private_key")


def _redact(fieldname, value):
    if any(word in (fieldname or "").lower() for word in SENSITIVE):
        return "[REDACTED]"
    if isinstance(value, (dict, list, tuple)):
        return json.loads(json.dumps(value, default=str))
    return value


def _get_changes(doc, before):
    changes = []
    meta = doc.meta
    for df in meta.fields:
        name = df.fieldname
        if not name or df.fieldtype in ("Section Break", "Column Break", "Tab Break", "HTML", "Button"):
            continue
        old = before.get(name) if before else None
        new = doc.get(name)
        if old != new:
            changes.append({"field_name": name, "field_label": df.label, "field_type": df.fieldtype,
                            "old_value": _redact(name, old), "new_value": _redact(name, new)})
        if df.fieldtype == "Table":
            old_rows = {r.name: r for r in (old or []) if getattr(r, "name", None)}
            new_rows = {r.name: r for r in (new or []) if getattr(r, "name", None)}
            for key in old_rows.keys() | new_rows.keys():
                a, b = old_rows.get(key), new_rows.get(key)
                if a is None or b is None:
                    changes.append({"field_name": name, "field_label": df.label, "field_type": "TableRow",
                                    "row_key": key, "old_value": _redact(name, a.as_dict() if a else None),
                                    "new_value": _redact(name, b.as_dict() if b else None)})
                else:
                    for child_df in frappe.get_meta(df.options).fields:
                        child_name = child_df.fieldname
                        if child_name and child_df.fieldtype not in ("Section Break", "Column Break") and a.get(child_name) != b.get(child_name):
                            changes.append({"field_name": f"{name}.{child_name}", "field_label": child_df.label,
                                "field_type": child_df.fieldtype, "row_key": key,
                                "old_value": _redact(child_name, a.get(child_name)),
                                "new_value": _redact(child_name, b.get(child_name))})
            old_order = [r.name for r in (old or []) if getattr(r, "name", None)]
            new_order = [r.name for r in (new or []) if getattr(r, "name", None)]
            if old_order != new_order:
                changes.append({"field_name": name, "field_label": df.label, "field_type": "TableOrder",
                                "old_value": old_order, "new_value": new_order})
    return changes


def _emit(doc, action, before=None):
    if doc.doctype in IGNORED or getattr(frappe.flags, "in_install", False):
        return
    try:
        before = before or (doc.get_doc_before_save() if hasattr(doc, "get_doc_before_save") else None)
        event = {"event_id": str(uuid.uuid4()), "timestamp": frappe.utils.now_datetime().isoformat(),
                 "category": "document", "action": action, "user_id": frappe.session.user,
                 "document_type": doc.doctype, "document_id": doc.name,
                 "transaction_id": getattr(frappe.local, "request_id", None),
                 "field_changes": _get_changes(doc, before),
                 "metadata": {"docstatus": doc.docstatus, "is_new": doc.is_new(), "doctype_module": doc.module}}
        frappe.enqueue("audit360_frappe.delivery.send_events", queue="short", enqueue_after_commit=True,
                       system_id=_system_id(), events=[event])
    except Exception:
        frappe.log_error(title="AUDIT360: unable to queue document event")


def _system_id():
    return frappe.db.get_single_value("AUDIT360 Connector Settings", "connected_system_id")


def after_insert(doc, method=None): _emit(doc, "create")
def on_update(doc, method=None): _emit(doc, "update")
def on_submit(doc, method=None): _emit(doc, "submit")
def on_cancel(doc, method=None): _emit(doc, "cancel")
def on_trash(doc, method=None): _emit(doc, "delete")
