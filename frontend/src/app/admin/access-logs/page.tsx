"use client";

import React, { useEffect, useMemo, useState } from "react";
import { Loader2, Shield } from "lucide-react";
import { AlertBanner } from "@/components/AlertBanner";
import { PaginationBar } from "@/components/PaginationBar";
import { StatusBadge } from "@/components/StatusBadge";
import { apiFetch } from "@/services/api";

interface AccessLogItem {
  id: string;
  user_id: string | null;
  actor_email: string | null;
  action: string;
  resource_type: string | null;
  resource_id: string | null;
  status: string;
  ip_address: string | null;
  request_id: string | null;
  details: Record<string, unknown>;
  created_at: string;
}

export default function AccessLogsPage() {
  const [logs, setLogs] = useState<AccessLogItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(35);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    setError(null);
    apiFetch<AccessLogItem[]>("/security/access-logs?limit=250")
      .then(setLogs)
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load access logs"))
      .finally(() => setLoading(false));
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return logs.filter((l) => {
      if (statusFilter !== "all" && l.status !== statusFilter) return false;
      if (q) {
        const hay = `${l.actor_email || ""} ${l.action} ${l.resource_type || ""} ${l.ip_address || ""} ${l.request_id || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [logs, search, statusFilter]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="vx-page-title">Security Access Logs</h1>
          <p className="vx-page-subtitle">
            Immutable record of authentication events, RBAC updates, and sensitive administrative operations.
          </p>
        </div>
        <div className="vx-card inline-flex items-center gap-2 px-3 py-1.5 text-xs text-slate-600 dark:text-slate-300">
          <Shield className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
          <span className="tabular-nums font-medium">{filtered.length} entries</span>
        </div>
      </div>

      {error && <AlertBanner variant="error">{error}</AlertBanner>}

      <div className="vx-card p-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter by outcome"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(0);
            }}
            className="vx-input w-full sm:w-auto py-1.5 text-xs"
          >
            <option value="all">All Outcomes</option>
            <option value="success">Success</option>
            <option value="failed">Failed</option>
            <option value="denied">Denied</option>
          </select>
          <input
            type="text"
            aria-label="Search access logs"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(0);
            }}
            placeholder="Search actor, action, IP, request ID..."
            className="vx-input w-full sm:w-72 py-1.5 text-xs"
          />
        </div>
      </div>

      <PaginationBar total={filtered.length} page={page} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={setPageSize} />

      {loading ? (
        <div className="vx-card flex items-center gap-2.5 p-6 text-sm text-slate-600 dark:text-slate-300">
          <Loader2 className="h-4 w-4 animate-spin text-indigo-600" />
          <span>Loading security access logs...</span>
        </div>
      ) : (
        <div className="vx-table-wrap">
          <table className="w-full text-xs text-left">
            <thead className="vx-thead">
              <tr>
                <th className="px-4 py-3">Timestamp</th>
                <th className="px-4 py-3">Actor</th>
                <th className="px-4 py-3">Action</th>
                <th className="px-4 py-3">Resource</th>
                <th className="px-4 py-3">Outcome</th>
                <th className="px-4 py-3">IP / Request ID</th>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-sm text-slate-500 dark:text-slate-400">
                    No access log entries match your filter.
                  </td>
                </tr>
              ) : (
                filtered.slice(page * pageSize, (page + 1) * pageSize).map((l) => (
                  <tr key={l.id} className="vx-tr">
                    <td className="px-4 py-2.5 whitespace-nowrap tabular-nums text-slate-600 dark:text-slate-400">
                      {new Date(l.created_at).toLocaleString()}
                    </td>
                    <td className="px-4 py-2.5 font-medium">{l.actor_email || "—"}</td>
                    <td className="px-4 py-2.5 font-mono">{l.action}</td>
                    <td className="px-4 py-2.5 text-slate-600 dark:text-slate-300">
                      {l.resource_type || "—"}
                      {l.resource_id ? <span className="font-mono text-[11px] text-slate-500"> · {l.resource_id.slice(0, 8)}</span> : null}
                    </td>
                    <td className="px-4 py-2.5"><StatusBadge value={l.status} /></td>
                    <td className="px-4 py-2.5 font-mono text-[11px] text-slate-500">
                      {l.ip_address || "—"} {l.request_id ? `· ${l.request_id.slice(0, 8)}` : ""}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
