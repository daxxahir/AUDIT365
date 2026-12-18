"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Check, CheckCircle2, ExternalLink, RefreshCw, Search, ShieldAlert } from "lucide-react";
import { AlertBanner } from "@/components/AlertBanner";
import { EmptyState, LoadingState } from "@/components/EmptyState";
import { MetricCard } from "@/components/MetricCard";
import { PageHeader } from "@/components/PageHeader";
import { StatusBadge } from "@/components/StatusBadge";
import { apiFetch, fetchCurrentUser, updateAlertStatus, type UserProfile } from "@/services/api";

interface AlertItem {
  id: string;
  client_id: string;
  system_id: string;
  rule_code: string;
  severity: string;
  title: string;
  status: string;
  related_event_ids: string[];
  acknowledged_at: string | null;
  created_at: string;
}

interface ClientOption {
  id: string;
  company_name: string;
}

interface SystemOption {
  id: string;
  name: string;
}

export default function AlertsPage() {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [clients, setClients] = useState<ClientOption[]>([]);
  const [systems, setSystems] = useState<SystemOption[]>([]);
  const [statusFilter, setStatusFilter] = useState("all");
  const [severityFilter, setSeverityFilter] = useState("all");
  const [clientFilter, setClientFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [me, al, cl, sy] = await Promise.all([
        fetchCurrentUser().catch(() => null),
        apiFetch<AlertItem[]>("/alerts"),
        apiFetch<ClientOption[]>("/clients").catch(() => [] as ClientOption[]),
        apiFetch<SystemOption[]>("/systems").catch(() => [] as SystemOption[]),
      ]);
      setUser(me);
      setAlerts(al);
      setClients(cl);
      setSystems(sy);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load alerts");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const clientMap = useMemo(() => new Map(clients.map((c) => [c.id, c.company_name])), [clients]);
  const systemMap = useMemo(() => new Map(systems.map((s) => [s.id, s.name])), [systems]);
  const canUpdate = Boolean(user?.permissions.includes("findings.update"));

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return alerts.filter((a) => {
      if (statusFilter !== "all" && a.status !== statusFilter) return false;
      if (severityFilter !== "all" && a.severity !== severityFilter) return false;
      if (clientFilter !== "all" && a.client_id !== clientFilter) return false;
      if (q && !a.title.toLowerCase().includes(q) && !a.rule_code.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [alerts, statusFilter, severityFilter, clientFilter, search]);

  const counts = useMemo(() => {
    let open = 0;
    let ack = 0;
    let resolved = 0;
    let critical = 0;
    for (const a of alerts) {
      if (a.status === "open") open++;
      else if (a.status === "acknowledged") ack++;
      else if (a.status === "resolved") resolved++;
      if (a.severity === "critical" && a.status !== "resolved") critical++;
    }
    return { total: alerts.length, open, ack, resolved, critical };
  }, [alerts]);

  async function handleStatus(id: string, nextStatus: "acknowledged" | "resolved") {
    setError(null);
    setMessage(null);
    try {
      await updateAlertStatus(id, nextStatus);
      setAlerts((prev) => prev.map((a) => (a.id === id ? { ...a, status: nextStatus } : a)));
      setMessage(`Alert marked as ${nextStatus}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update alert");
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Security Alerts"
        subtitle="Real-time suspicious activity triage, deduplicated rule alerts, and resolution tracking."
        actions={
          <button type="button" onClick={() => void load()} className="vx-btn-secondary">
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Refresh</span>
          </button>
        }
      />

      {error && <AlertBanner variant="error">{error}</AlertBanner>}
      {message && <AlertBanner variant="success">{message}</AlertBanner>}

      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
        <MetricCard label="Open Alerts" value={counts.open} tone={counts.open > 0 ? "amber" : "default"} />
        <MetricCard label="Critical (Active)" value={counts.critical} tone={counts.critical > 0 ? "red" : "default"} />
        <MetricCard label="Acknowledged" value={counts.ack} />
        <MetricCard label="Resolved" value={counts.resolved} tone="teal" />
      </div>

      <div className="vx-card p-3 flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-2.5" />
          <input
            type="text"
            placeholder="Search alert title or rule code..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="vx-input pl-8"
          />
        </div>
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="vx-input w-auto min-w-[130px]">
          <option value="all">All Statuses</option>
          <option value="open">Open</option>
          <option value="acknowledged">Acknowledged</option>
          <option value="resolved">Resolved</option>
        </select>
        <select value={severityFilter} onChange={(e) => setSeverityFilter(e.target.value)} className="vx-input w-auto min-w-[130px]">
          <option value="all">All Severities</option>
          <option value="critical">Critical</option>
          <option value="high">High</option>
          <option value="medium">Medium</option>
          <option value="low">Low</option>
        </select>
        <select value={clientFilter} onChange={(e) => setClientFilter(e.target.value)} className="vx-input w-auto min-w-[160px]">
          <option value="all">All Clients</option>
          {clients.map((c) => (
            <option key={c.id} value={c.id}>{c.company_name}</option>
          ))}
        </select>
      </div>

      {loading ? (
        <LoadingState label="Loading alerts..." />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<ShieldAlert className="h-7 w-7" />}
          title="No alerts match your filters"
          description="Suspicious activity alerts from connected systems and access logs appear here automatically."
        />
      ) : (
        <div className="vx-table-wrap">
          <table className="w-full text-[13px] text-left">
            <thead className="vx-thead">
              <tr>
                <th className="px-3.5 py-2.5">Severity</th>
                <th className="px-3.5 py-2.5">Alert</th>
                <th className="px-3.5 py-2.5">Client / System</th>
                <th className="px-3.5 py-2.5">Status</th>
                <th className="px-3.5 py-2.5">Created</th>
                <th className="px-3.5 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((a) => (
                <tr key={a.id} className="vx-tr">
                  <td className="px-3.5 py-2.5 whitespace-nowrap">
                    <StatusBadge value={a.severity} />
                  </td>
                  <td className="px-3.5 py-2.5">
                    <div className="font-medium text-slate-900">{a.title}</div>
                    <div className="text-[11px] font-mono text-slate-500">
                      {a.rule_code} · {a.related_event_ids.length} event(s)
                    </div>
                  </td>
                  <td className="px-3.5 py-2.5">
                    <div className="text-xs font-medium text-slate-800">{clientMap.get(a.client_id) || "Client"}</div>
                    <Link href={`/systems/${a.system_id}`} className="inline-flex items-center gap-1 text-[11px] text-[#102B3F] hover:underline">
                      <span>{systemMap.get(a.system_id) || "System"}</span>
                      <ExternalLink className="h-3 w-3" />
                    </Link>
                  </td>
                  <td className="px-3.5 py-2.5 whitespace-nowrap">
                    <StatusBadge value={a.status} />
                  </td>
                  <td className="px-3.5 py-2.5 text-xs text-slate-500 whitespace-nowrap tabular-nums">
                    {new Date(a.created_at).toLocaleString()}
                  </td>
                  <td className="px-3.5 py-2.5 text-right whitespace-nowrap space-x-1.5">
                    {canUpdate && a.status === "open" && (
                      <button type="button" onClick={() => void handleStatus(a.id, "acknowledged")} className="vx-btn-secondary">
                        <Check className="h-3 w-3" />
                        <span>Acknowledge</span>
                      </button>
                    )}
                    {canUpdate && a.status !== "resolved" && (
                      <button type="button" onClick={() => void handleStatus(a.id, "resolved")} className="vx-btn-success-solid">
                        <CheckCircle2 className="h-3 w-3" />
                        <span>Resolve</span>
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
