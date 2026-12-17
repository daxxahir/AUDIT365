app_name = "veridox_frappe"
app_title = "VERIDOX Connector"
app_publisher = "VERIDOX"
app_description = "Auditing connector for Frappe sites"
app_email = ""
app_license = "MIT"

doc_events = {
    "*": {
        "after_insert": "veridox_frappe.events.after_insert",
        "on_update": "veridox_frappe.events.on_update",
        "on_submit": "veridox_frappe.events.on_submit",
        "on_cancel": "veridox_frappe.events.on_cancel",
        "on_trash": "veridox_frappe.events.on_trash",
    }
}

scheduler_events = {"daily": ["veridox_frappe.inventory.schedule_scan"]}
