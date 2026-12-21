"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ExternalLink, Loader2, Plus, Search, ShieldAlert, ShieldCheck } from "lucide-react";
import { AlertBanner } from "@/components/AlertBanner";
import { Drawer } from "@/components/Drawer";
import { StandardTabs } from "@/components/StandardTabs";
import { StatusBadge } from "@/components/StatusBadge";
import { useClientWorkspace } from "@/contexts/ClientContext";
import { apiFetch, fetchCurrentUser, updateAlertStatus, type UserProfile } from "@/services/api";

interface AlertItem {
  id: string;
  client_id: string;
  engagement_id: string;
  system_id: string;
  rule_code: string;
  severity: string;
  title: string;
  status: string;
  related_event_ids: string[];
  acknowledged_at: string | null;
  created_at: string;
}

interface FindingItem {
  id: string;
  client_id: string;
  engagement_id: string;
  system_id: string;
  title: string;
  description: string;
  category: string;
  severity: string;
  status: string;
  root_cause: string | null;
  recommendation: string | null;
  related_event_ids: string[];
  created_at: string;
}

interface InvestigationItem {
  id: string;
  system_id: string;
  finding_id: string | null;
  title: string;
  status: string;
  notes: string | null;
  created_at: string;
}

interface SystemOption {
  id: string;
  name: string;
  system_type: string;
}

const FINDING_STATUSES = [
  "open",
  "under_investigation",
  "awaiting_client_response",
  "remediation_in_progress",
  "resolved",
  "verified",
  "closed",
  "reopened",
  "accepted_risk",
];

export default function FindingsAndAlertsPage() {
  const { activeClientId, isAllClients, workspaceVersion } = useClientWorkspace();
  const [tab, setTab] = useState<"alerts" | "findings" | "investigations">("alerts");

  useEffect(() => {
    const syncFromUrl = () => {
      if (typeof window === "undefined") return;
      const q = new URLSearchParams(window.location.search).get("tab");
      if (q === "alerts" || q === "findings" || q === "investigations") {
        setTab(q);
      } else {
        setTab("alerts");
      }
    };
    syncFromUrl();
    window.addEventListener("popstate", syncFromUrl);
    window.addEventListener("veridox-location-changed", syncFromUrl);
    return () => {
      window.removeEventListener("popstate", syncFromUrl);
      window.removeEventListener("veridox-location-changed", syncFromUrl);
    };
  }, []);

  function changeTab(next: "alerts" | "findings" | "investigations") {
    setTab(next);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      if (next === "alerts") url.searchParams.delete("tab");
      else url.searchParams.set("tab", next);
      window.history.replaceState({}, "", url.toString());
      window.dispatchEvent(new Event("veridox-location-changed"));
    }
  }
  const [user, setUser] = useState<UserProfile | null>(null);
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [findings, setFindings] = useState<FindingItem[]>([]);
  const [investigations, setInvestigations] = useState<InvestigationItem[]>([]);
  const [invTitle, setInvTitle] = useState("");
  const [invNotes, setInvNotes] = useState("");
  const [systems, setSystems] = useState<SystemOption[]>([]);
  const [alertStatusFilter, setAlertStatusFilter] = useState<string>("all");
  const [findingStatusFilter, setFindingStatusFilter] = useState<string>("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  // Finding creation form
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [systemId, setSystemId] = useState("");
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState("security");
  const [severity, setSeverity] = useState<"critical" | "high" | "medium" | "low" | "informational">("high");
  const [description, setDescription] = useState("");
  const [rootCause, setRootCause] = useState("");
  const [recommendation, setRecommendation] = useState("");
  const [relatedEventIds, setRelatedEventIds] = useState<string[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [me, al, fn, invs, syss] = await Promise.all([
        fetchCurrentUser().catch(() => null),
        apiFetch<AlertItem[]>("/alerts").catch(() => [] as AlertItem[]),
        apiFetch<FindingItem[]>("/findings").catch(() => [] as FindingItem[]),
        apiFetch<InvestigationItem[]>("/investigations").catch(() => [] as InvestigationItem[]),
        apiFetch<SystemOption[]>("/systems").catch(() => [] as SystemOption[]),
      ]);
      setUser(me);
      const scopedSystems = isAllClients ? syss : syss.filter((s) => (s as SystemOption & { client_id?: string }).client_id === activeClientId);
      const allowedSysIds = new Set(scopedSystems.map((s) => s.id));
      setAlerts(isAllClients ? al : al.filter((a) => a.client_id === activeClientId));
      setFindings(isAllClients ? fn : fn.filter((f) => f.client_id === activeClientId));
      setInvestigations(isAllClients ? invs : invs.filter((inv) => allowedSysIds.has(inv.system_id)));
      setSystems(scopedSystems);
      if (scopedSystems.length > 0 && !allowedSysIds.has(systemId)) {
        setSystemId(scopedSystems[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load alerts and findings");
    } finally {
      setLoading(false);
    }
  }, [systemId, activeClientId, isAllClients]);

  useEffect(() => {
    void load();
  }, [load, workspaceVersion]);

  const systemMap = useMemo(() => new Map(systems.map((s) => [s.id, s.name])), [systems]);
  const canCreateFinding = Boolean(user?.permissions.includes("findings.create"));
  const canUpdateFinding = Boolean(user?.permissions.includes("findings.update"));

  const visibleAlerts = useMemo(
    () => (alertStatusFilter === "all" ? alerts : alerts.filter((a) => a.status === alertStatusFilter)),
    [alerts, alertStatusFilter],
  );
  const visibleFindings = useMemo(
    () => (findingStatusFilter === "all" ? findings : findings.filter((f) => f.status === findingStatusFilter)),
    [findings, findingStatusFilter],
  );

  async function handleAlertTransition(id: string, status: "acknowledged" | "resolved") {
    setError(null);
    setMessage(null);
    try {
      await updateAlertStatus(id, status);
      setMessage(`Alert marked as ${status}.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update alert status");
    }
  }

  function escalateAlertToFinding(a: AlertItem) {
    setTab("findings");
    setShowCreateForm(true);
    setSystemId(a.system_id);
    setTitle(a.title);
    setSeverity((["critical", "high", "medium", "low"].includes(a.severity) ? a.severity : "high") as typeof severity);
    setCategory("security");
    setDescription(`Escalated from security alert ${a.rule_code} (${a.related_event_ids.length} related events).`);
    setRelatedEventIds(a.related_event_ids);
  }

  async function handleCreateFinding(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    try {
      await apiFetch("/findings", {
        method: "POST",
        body: JSON.stringify({
          system_id: systemId,
          title,
          description,
          category,
          severity,
          root_cause: rootCause || null,
          recommendation: recommendation || null,
          related_event_ids: relatedEventIds,
        }),
      });
      setTitle("");
      setDescription("");
      setRootCause("");
      setRecommendation("");
      setRelatedEventIds([]);
      setShowCreateForm(false);
      setMessage("Audit finding created.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create finding");
    }
  }

  async function handleFindingStatusChange(id: string, status: string) {
    setError(null);
    setMessage(null);
    try {
      await apiFetch(`/findings/${id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      });
      setMessage(`Finding status updated to ${status.replace(/_/g, " ")}.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update finding status");
    }
  }

  async function handleCreateInvestigation(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    try {
      await apiFetch("/investigations", {
        method: "POST",
        body: JSON.stringify({ system_id: systemId, title: invTitle, notes: invNotes || null }),
      });
      setInvTitle("");
      setInvNotes("");
      setMessage("Investigation opened.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to open investigation");
    }
  }

  async function handleCloseInvestigation(id: string) {
    setError(null);
    setMessage(null);
    try {
      await apiFetch(`/investigations/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ status: "closed" }),
      });
      setMessage("Investigation closed.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to close investigation");
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="vx-page-title">Alerts &amp; Audit Findings</h1>
          <p className="vx-page-subtitle">
            Triage real-time suspicious activity alerts, escalate to formal audit findings, and track remediation.
          </p>
        </div>
        {canCreateFinding && (
          <button
            type="button"
            onClick={() => {
              setTab("findings");
              setShowCreateForm((prev) => !prev);
            }}
            className="vx-btn-primary text-xs"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>New Finding</span>
          </button>
        )}
      </div>

      {error && <AlertBanner variant="error">{error}</AlertBanner>}
      {message && <AlertBanner variant="success">{message}</AlertBanner>}

      <div className="flex flex-wrap items-end justify-between gap-3">
        <StandardTabs
          className="flex-1 min-w-0"
          ariaLabel="Security management sections"
          activeTab={tab}
          onTabChange={changeTab}
          tabs={[
            { id: "alerts", label: "Security Alerts", count: alerts.length, icon: AlertTriangle },
            { id: "findings", label: "Audit Findings", count: findings.length, icon: ShieldCheck },
            { id: "investigations", label: "Investigations", count: investigations.length, icon: Search },
          ]}
        />

        {tab === "alerts" ? (
          <select
            aria-label="Filter alerts by status"
            value={alertStatusFilter}
            onChange={(e) => setAlertStatusFilter(e.target.value)}
            className="vx-input h-8 w-auto min-w-[160px] text-xs"
          >
            <option value="all">All Alert Statuses</option>
            <option value="open">Open</option>
            <option value="acknowledged">Acknowledged</option>
            <option value="resolved">Resolved</option>
          </select>
        ) : (
          <select
            aria-label="Filter findings by status"
            value={findingStatusFilter}
            onChange={(e) => setFindingStatusFilter(e.target.value)}
            className="vx-input h-8 w-auto min-w-[175px] text-xs"
          >
            <option value="all">All Finding Statuses</option>
            {FINDING_STATUSES.map((st) => (
              <option key={st} value={st}>
                {st.replace(/_/g, " ")}
              </option>
            ))}
          </select>
        )}
      </div>

      {loading ? (
        <div className="vx-card flex items-center gap-2.5 p-6 text-sm text-slate-600 dark:text-slate-300">
          <Loader2 className="h-4 w-4 animate-spin text-indigo-600" />
          <span>Loading alerts and findings...</span>
        </div>
      ) : tab === "alerts" ? (
        <div className="vx-table-wrap">
          <table className="w-full text-xs text-left">
            <thead className="vx-thead">
              <tr>
                <th className="px-4 py-3">Severity</th>
                <th className="px-4 py-3">Rule &amp; Title</th>
                <th className="px-4 py-3">System</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Created</th>
                <th className="px-4 py-3">Actions</th>
              </tr>
            </thead>
            <tbody>
              {visibleAlerts.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-sm text-slate-500 dark:text-slate-400">
                    No security alerts match the selected filter.
                  </td>
                </tr>
              ) : (
                visibleAlerts.map((a) => (
                  <tr key={a.id} className="vx-tr">
                    <td className="px-4 py-3"><StatusBadge value={a.severity} /></td>
                    <td className="px-4 py-3">
                      <div className="font-medium text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                        <ShieldAlert className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                        <span>{a.title}</span>
                      </div>
                      <div className="font-mono text-[11px] text-slate-500 mt-0.5">
                        {a.rule_code} · {a.related_event_ids.length} related event(s)
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <Link href={`/systems/${a.system_id}`} className="inline-flex items-center gap-1 text-indigo-600 dark:text-indigo-400 hover:underline font-medium">
                        <span>{systemMap.get(a.system_id) || a.system_id.slice(0, 8)}</span>
                        <ExternalLink className="h-3 w-3" />
                      </Link>
                    </td>
                    <td className="px-4 py-3"><StatusBadge value={a.status} /></td>
                    <td className="px-4 py-3 whitespace-nowrap tabular-nums text-slate-500">
                      {new Date(a.created_at).toLocaleString()}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {canUpdateFinding && a.status === "open" && (
                          <button type="button" onClick={() => void handleAlertTransition(a.id, "acknowledged")} className="vx-btn-secondary py-1">
                            Acknowledge
                          </button>
                        )}
                        {canUpdateFinding && a.status !== "resolved" && (
                          <button type="button" onClick={() => void handleAlertTransition(a.id, "resolved")} className="vx-btn-success-solid">
                            Resolve
                          </button>
                        )}
                        {canCreateFinding && (
                          <button type="button" onClick={() => escalateAlertToFinding(a)} className="vx-btn-accent-outline">
                            Escalate
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      ) : tab === "investigations" ? (
        <div className="space-y-4">
          {canCreateFinding && (
            <form onSubmit={handleCreateInvestigation} className="vx-card grid gap-3 sm:grid-cols-4 p-4 items-end">
              <div>
                <label htmlFor="inv-sys" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">System</label>
                <select id="inv-sys" required value={systemId} onChange={(e) => setSystemId(e.target.value)} className="vx-input">
                  {systems.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="inv-title" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Investigation Title</label>
                <input id="inv-title" required value={invTitle} onChange={(e) => setInvTitle(e.target.value)} className="vx-input" placeholder="e.g. Root cause review" />
              </div>
              <div>
                <label htmlFor="inv-notes" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Initial Notes</label>
                <input id="inv-notes" value={invNotes} onChange={(e) => setInvNotes(e.target.value)} className="vx-input" placeholder="Optional scope notes" />
              </div>
              <button type="submit" className="vx-btn-primary h-[38px]">Open Investigation</button>
            </form>
          )}
          <div className="vx-table-wrap">
            <table className="w-full text-xs text-left">
              <thead className="vx-thead">
                <tr>
                  <th className="px-4 py-3">Title</th>
                  <th className="px-4 py-3">System</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Created</th>
                  <th className="px-4 py-3">Action</th>
                </tr>
              </thead>
              <tbody>
                {investigations.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-sm text-slate-500 dark:text-slate-400">
                      No investigations opened yet.
                    </td>
                  </tr>
                ) : (
                  investigations.map((inv) => (
                    <tr key={inv.id} className="vx-tr">
                      <td className="px-4 py-3 font-medium">
                        <div>{inv.title}</div>
                        {inv.notes && <div className="text-[11px] text-slate-500">{inv.notes}</div>}
                      </td>
                      <td className="px-4 py-3">{systemMap.get(inv.system_id) || inv.system_id.slice(0, 8)}</td>
                      <td className="px-4 py-3"><StatusBadge value={inv.status} /></td>
                      <td className="px-4 py-3 whitespace-nowrap tabular-nums text-slate-500">
                        {new Date(inv.created_at).toLocaleString()}
                      </td>
                      <td className="px-4 py-3">
                        {canUpdateFinding && inv.status !== "closed" && (
                          <button type="button" onClick={() => void handleCloseInvestigation(inv.id)} className="vx-btn-secondary py-1">
                            Close
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <Drawer
            open={showCreateForm && canCreateFinding}
            onClose={() => setShowCreateForm(false)}
            title="Create Audit Finding"
            subtitle="Record an observation, root cause, and recommended remediation."
            footer={
              <>
                <button type="button" onClick={() => setShowCreateForm(false)} className="vx-btn-secondary">Cancel</button>
                <button type="submit" form="create-finding-form" className="vx-btn-primary">Save Finding</button>
              </>
            }
          >
            <form id="create-finding-form" onSubmit={handleCreateFinding} className="space-y-4">
              <div>
                <label htmlFor="f-sys" className="block text-xs font-medium text-slate-700 mb-1">System *</label>
                <select id="f-sys" required value={systemId} onChange={(e) => setSystemId(e.target.value)} className="vx-input">
                  {systems.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="f-sev" className="block text-xs font-medium text-slate-700 mb-1">Severity</label>
                  <select id="f-sev" value={severity} onChange={(e) => setSeverity(e.target.value as typeof severity)} className="vx-input">
                    <option value="critical">Critical</option>
                    <option value="high">High</option>
                    <option value="medium">Medium</option>
                    <option value="low">Low</option>
                    <option value="informational">Informational</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="f-cat" className="block text-xs font-medium text-slate-700 mb-1">Category *</label>
                  <input id="f-cat" required value={category} onChange={(e) => setCategory(e.target.value)} className="vx-input" placeholder="e.g. security" />
                </div>
              </div>
              <div>
                <label htmlFor="f-title" className="block text-xs font-medium text-slate-700 mb-1">Finding Title *</label>
                <input id="f-title" required value={title} onChange={(e) => setTitle(e.target.value)} className="vx-input" placeholder="Concise finding title" />
              </div>
              <div>
                <label htmlFor="f-desc" className="block text-xs font-medium text-slate-700 mb-1">Observation / Description *</label>
                <textarea id="f-desc" required rows={3} value={description} onChange={(e) => setDescription(e.target.value)} className="vx-input h-auto" placeholder="Observed issue and scope..." />
              </div>
              <div>
                <label htmlFor="f-rc" className="block text-xs font-medium text-slate-700 mb-1">Root Cause</label>
                <textarea id="f-rc" rows={2} value={rootCause} onChange={(e) => setRootCause(e.target.value)} className="vx-input h-auto" placeholder="Optional root cause..." />
              </div>
              <div>
                <label htmlFor="f-rec" className="block text-xs font-medium text-slate-700 mb-1">Recommended Remediation</label>
                <textarea id="f-rec" rows={2} value={recommendation} onChange={(e) => setRecommendation(e.target.value)} className="vx-input h-auto" placeholder="Corrective action..." />
              </div>
            </form>
          </Drawer>

          <div className="vx-table-wrap">
            <table className="w-full text-xs text-left">
              <thead className="vx-thead">
                <tr>
                  <th className="px-4 py-3">Severity</th>
                  <th className="px-4 py-3">Finding</th>
                  <th className="px-4 py-3">System</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Update Lifecycle</th>
                </tr>
              </thead>
              <tbody>
                {visibleFindings.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-sm text-slate-500 dark:text-slate-400">
                      No audit findings recorded yet.
                    </td>
                  </tr>
                ) : (
                  visibleFindings.map((f) => (
                    <tr key={f.id} className="vx-tr align-top">
                      <td className="px-4 py-3"><StatusBadge value={f.severity} /></td>
                      <td className="px-4 py-3 max-w-md">
                        <div className="font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                          <AlertTriangle className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                          <span>{f.title}</span>
                        </div>
                        <p className="text-slate-600 dark:text-slate-400 mt-0.5 line-clamp-2">{f.description}</p>
                        {f.recommendation && (
                          <p className="text-[11px] text-slate-500 mt-1">Remediation: {f.recommendation}</p>
                        )}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <Link href={`/systems/${f.system_id}`} className="text-indigo-600 dark:text-indigo-400 hover:underline font-medium">
                          {systemMap.get(f.system_id) || f.system_id.slice(0, 8)}
                        </Link>
                      </td>
                      <td className="px-4 py-3"><StatusBadge value={f.status} /></td>
                      <td className="px-4 py-3">
                        {canUpdateFinding ? (
                          <select
                            aria-label={`Update status for ${f.title}`}
                            value={f.status}
                            onChange={(e) => void handleFindingStatusChange(f.id, e.target.value)}
                            className="vx-input h-8 text-xs w-48"
                          >
                            {FINDING_STATUSES.map((st) => (
                              <option key={st} value={st}>
                                {st.replace(/_/g, " ")}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className="text-slate-500">Read-only</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
