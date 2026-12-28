"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { RefreshCw, Search, Shield } from "lucide-react";
import { AlertBanner } from "@/components/AlertBanner";
import { EmptyState, LoadingState } from "@/components/EmptyState";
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

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiFetch<AccessLogItem[]>("/security/access-logs?limit=250");
      setLogs(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load access logs");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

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
    <div className="vx-page-stack">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="vx-page-title">Security Access Logs</h1>
          <p className="vx-page-subtitle">
            Immutable internal record of sign-in activity, role updates, and administrative access events.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="vx-card inline-flex items-center gap-2 px-3 h-8 text-xs text-slate-600 dark:text-slate-300">
            <Shield className="h-3.5 w-3.5 text-[#0F766E]" />
            <span className="tabular-nums font-medium">{filtered.length} entries</span>
          </div>
          <button type="button" onClick={() => void load()} disabled={loading} className="vx-btn-secondary">
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>
      </div>

      {error && (
        <AlertBanner variant="error">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{error}</span>
            <button type="button" onClick={() => void load()} className="vx-btn-secondary h-7 text-xs">
              Retry
            </button>
          </div>
        </AlertBanner>
      )}

      <div className="vx-card p-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          <div className="relative flex-1 sm:flex-none sm:w-72">
            <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-2.5" />
            <input
              type="text"
              aria-label="Search access logs"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(0);
              }}
              placeholder="Search actor, action, IP, request ID..."
              className="vx-input pl-8 text-xs"
            />
          </div>
          <select
            aria-label="Filter by outcome"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(0);
            }}
            className="vx-input w-full sm:w-40 text-xs"
          >
            <option value="all">All Outcomes</option>
            <option value="success">Success</option>
            <option value="failure">Failure</option>
            <option value="denied">Denied</option>
          </select>
        </div>
        {(search || statusFilter !== "all") && (
          <button
            type="button"
            onClick={() => {
              setSearch("");
              setStatusFilter("all");
              setPage(0);
            }}
            className="vx-btn-secondary text-xs"
          >
            Clear Filters
          </button>
        )}
      </div>

      {loading && logs.length === 0 ? (
        <LoadingState label="Loading security access logs..." />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<Shield className="h-8 w-8" />}
          title="No access log entries match"
          description="Try clearing your search or outcome filter."
        />
      ) : (
        <>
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
                {filtered.slice(page * pageSize, (page + 1) * pageSize).map((l) => (
                  <tr key={l.id} className="vx-tr">
                    <td className="px-4 py-2.5 whitespace-nowrap tabular-nums text-slate-600 dark:text-slate-400">
                      {new Date(l.created_at).toLocaleString()}
                    </td>
                    <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-slate-100">
                      {l.actor_email || "—"}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-slate-700 dark:text-slate-300">
                      {l.action}
                    </td>
                    <td className="px-4 py-2.5 text-slate-600 dark:text-slate-300">
                      {l.resource_type || "—"}
                      {l.resource_id ? (
                        <span className="font-mono text-[11px] text-slate-400">
                          {" "}
                          · {l.resource_id.slice(0, 8)}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-4 py-2.5">
                      <StatusBadge value={l.status} />
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                      {l.ip_address || "—"} {l.request_id ? `· ${l.request_id.slice(0, 8)}` : ""}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <PaginationBar
            total={filtered.length}
            page={page}
            pageSize={pageSize}
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
          />
        </>
      )}
    </div>
  );
}
