export interface SuspiciousEventLike {
  id: string;
  event_type: string;
  event_category: string;
  component_name?: string | null;
  field_name?: string | null;
  property_name?: string | null;
  new_value?: unknown;
  metadata?: Record<string, unknown>;
}

export type EventQuickFilter = "all" | "suspicious" | "failed_logins" | "sensitive_changes";

export function isFailedLoginEvent(ev: SuspiciousEventLike): boolean {
  const meta = ev.metadata || {};
  const status = String(meta.status ?? "").toLowerCase();
  const metaText = JSON.stringify(meta).toLowerCase();
  if (ev.event_type === "auth.login_failure") return true;
  if (ev.event_type === "frappe.login" && status && status !== "success") return true;
  if (
    (ev.event_category === "Authentication and Access" || ev.event_type.startsWith("auth.")) &&
    status !== "success" &&
    status !== "ok" &&
    status !== "true" &&
    (metaText.includes("fail") || metaText.includes("denied") || metaText.includes("invalid"))
  ) {
    return true;
  }
  return false;
}

export function isSensitiveChangeEvent(ev: SuspiciousEventLike): boolean {
  if (ev.event_category !== "Configuration Change" && ev.event_category !== "Database Activity") {
    return false;
  }
  const text = `${ev.event_type} ${ev.component_name || ""} ${ev.field_name || ""} ${ev.property_name || ""} ${String(ev.new_value ?? "")}`.toLowerCase();
  return ["delete", "drop", "revoke", "permission", "role", "password", "disable", "secret", "token"].some((kw) =>
    text.includes(kw),
  );
}

export function isSuspiciousEvent(ev: SuspiciousEventLike): boolean {
  return (
    ev.event_category === "Security Events" ||
    ev.event_type.startsWith("security.") ||
    isFailedLoginEvent(ev) ||
    isSensitiveChangeEvent(ev)
  );
}

export function matchesEventQuickFilter(ev: SuspiciousEventLike, filter: EventQuickFilter): boolean {
  switch (filter) {
    case "all":
      return true;
    case "suspicious":
      return isSuspiciousEvent(ev);
    case "failed_logins":
      return isFailedLoginEvent(ev);
    case "sensitive_changes":
      return isSensitiveChangeEvent(ev);
  }
}

export interface AnomalyItem {
  id: string;
  system_id: string;
  rule_code: string;
  score: number;
  risk_level: string;
  explanation: string;
  related_event_ids: string[];
  feedback_status: "unreviewed" | "confirmed_suspicious" | "false_positive" | "resolved";
  created_at: string;
}
