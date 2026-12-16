app_name = "audit360_frappe"
app_title = "AUDIT360 Connector"
app_publisher = "AUDIT360"
app_description = "Auditing connector for Frappe sites"
app_email = ""
app_license = "MIT"

doc_events = {
    "*": {
        "after_insert": "audit360_frappe.events.after_insert",
        "on_update": "audit360_frappe.events.on_update",
        "on_submit": "audit360_frappe.events.on_submit",
        "on_cancel": "audit360_frappe.events.on_cancel",
        "on_trash": "audit360_frappe.events.on_trash",
    }
}

scheduler_events = {"daily": ["audit360_frappe.inventory.schedule_scan"]}
