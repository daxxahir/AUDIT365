"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ShieldAlert } from "lucide-react";
import { PaginationBar } from "@/components/PaginationBar";
import { SortableTh, useTableSort } from "@/components/SortableTable";
import { apiFetch } from "@/services/api";
import { formatAuditValue } from "@/utils/format";
import {
  isFailedLoginEvent,
  isSuspiciousEvent,
  matchesEventQuickFilter,
  type AnomalyItem,
  type EventQuickFilter,
} from "@/utils/suspicious";

interface EventItem {
  id: string;
  client_id: string;
  system_id: string;
  event_type: string;
  event_category: string;
  event_source: string;
  actor_id: string | null;
  actor_name: string | null;
  component_name: string | null;
  record_id: string | null;
  field_name: string | null;
  property_name: string | null;
  old_value: unknown;
  new_value: unknown;
  occurred_at: string | null;
  observed_at: string;
  sequence_no: number;
  integrity_hash: string;
  metadata: Record<string, unknown>;
}

function getEventSortValue(ev: EventItem, key: "when" | "event_category") {
  if (key === "when") {
    return new Date(ev.occurred_at || ev.observed_at).getTime();
  }
  return ev.event_category;
}

export default function EventsPage() {
  const [events, setEvents] = useState<EventItem[]>([]);
  const [anomalies, setAnomalies] = useState<AnomalyItem[]>([]);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [quickFilter, setQuickFilter] = useState<EventQuickFilter>("all");
  const [clientFilter, setClientFilter] = useState<string>("all");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(35);
  const [error, setError] = useState<string | null>(null);

  const categories = useMemo(
    () => Array.from(new Set(events.map((e) => e.event_category))).sort(),
    [events],
  );

  const filteredEvents = useMemo(() => {
    const q = search.trim().toLowerCase();
    return events.filter((ev) => {
      if (clientFilter !== "all" && ev.client_id !== clientFilter) return false;
      if (!matchesEventQuickFilter(ev, quickFilter)) return false;
      if (categoryFilter !== "all" && ev.event_category !== categoryFilter) return false;
      if (q) {
        const hay = `${ev.event_category} ${ev.event_type} ${ev.actor_name || ""} ${ev.actor_id || ""} ${ev.component_name || ""} ${ev.record_id || ""} ${ev.field_name || ""} ${JSON.stringify(ev.metadata || {})}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [events, clientFilter, quickFilter, categoryFilter, search]);

  const { sort, toggleSort, sortedItems } = useTableSort(filteredEvents, getEventSortValue, {
    defaultSort: { key: "when", direction: "desc" },
    onSortChange: () => setPage(0),
  });

  async function loadAll() {
    setError(null);
    try {
      const [evs, anoms] = await Promise.all([
        apiFetch<EventItem[]>("/events"),
        apiFetch<AnomalyItem[]>("/anomalies").catch(() => [] as AnomalyItem[]),
      ]);
      setEvents(evs);
      setAnomalies(anoms);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load events");
    }
  }

  useEffect(() => {
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const cid = params.get("client_id");
      const cat = params.get("category");
      const fld = params.get("field");
      if (cid) setClientFilter(cid);
      if (cat) setCategoryFilter(cat);
      if (fld) setSearch(fld);
    }
    void loadAll();
  }, []);

  async function reviewAnomaly(id: string, feedback_status: AnomalyItem["feedback_status"]) {
    try {
      const updated = await apiFetch<AnomalyItem>(`/anomalies/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ feedback_status }),
      });
      setAnomalies((prev) =>
        feedback_status === "resolved"
          ? prev.filter((a) => a.id !== id)
          : prev.map((a) => (a.id === id ? updated : a)),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update anomaly status");
    }
  }

  const unreviewedAnomalies = anomalies.filter((a) => a.feedback_status === "unreviewed");
  const suspiciousCount = useMemo(() => events.filter(isSuspiciousEvent).length, [events]);

  return (
    <div className="space-y-6 max-w-6xl">
      <div>
        <h1 className="text-2xl font-bold">All Detailed Audit Logs</h1>
        <p className="text-xs text-slate-500 mt-1">
          Individual audit events are immutable to preserve SHA-256 hash-chain integrity. To remove test events, delete the connected system under Connected Systems.
        </p>
      </div>
      {error && <div className="rounded-lg border border-red-300 bg-red-50 dark:bg-red-950/40 p-3 text-sm text-red-700 dark:text-red-300">{error}</div>}

      {unreviewedAnomalies.length > 0 && (
        <div className="rounded-xl border border-amber-300 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-500/10 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-semibold text-sm text-amber-800 dark:text-amber-300">
              <ShieldAlert className="h-4 w-4" />
              <span>{unreviewedAnomalies.length} Unreviewed Suspicious Activity Alert(s)</span>
            </div>
          </div>
          <div className="space-y-2">
            {unreviewedAnomalies.map((a) => (
              <div key={a.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 dark:border-amber-500/20 bg-white dark:bg-slate-900/80 px-3 py-2 text-xs">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-red-100 dark:bg-red-500/20 text-red-700 dark:text-red-300 px-1.5 py-0.5 uppercase font-mono text-[10px] font-semibold">
                      {a.risk_level}
                    </span>
                    <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">{a.rule_code}</span>
                    <Link href={`/systems/${a.system_id}`} className="text-indigo-600 dark:text-indigo-400 hover:underline font-medium">
                      Open System
                    </Link>
                  </div>
                  <div className="text-slate-600 dark:text-slate-300">{a.explanation}</div>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void reviewAnomaly(a.id, "confirmed_suspicious")}
                    className="rounded border border-red-300 dark:border-red-500/40 bg-red-50 dark:bg-transparent px-2 py-1 text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-500/10 font-medium"
                  >
                    Confirm Suspicious
                  </button>
                  <button
                    type="button"
                    onClick={() => void reviewAnomaly(a.id, "false_positive")}
                    className="rounded border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-transparent px-2 py-1 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium"
                  >
                    False Positive
                  </button>
                  <button
                    type="button"
                    onClick={() => void reviewAnomaly(a.id, "resolved")}
                    className="rounded border border-emerald-300 dark:border-emerald-500/40 bg-emerald-50 dark:bg-transparent px-2 py-1 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-500/10 font-medium"
                  >
                    Resolve
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="vx-card flex flex-wrap items-center justify-between gap-3 p-3">
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {(
            [
              ["all", `All (${events.length})`],
              ["suspicious", `Suspicious / Security (${suspiciousCount})`],
              ["failed_logins", `Failed Logins (${events.filter((e) => isFailedLoginEvent(e)).length})`],
              ["sensitive_changes", `Sensitive Config / DB (${events.filter((e) => matchesEventQuickFilter(e, "sensitive_changes")).length})`],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => {
                setQuickFilter(key);
                setPage(0);
              }}
              className={`rounded-lg px-2.5 py-1.5 font-medium transition-colors ${
                quickFilter === key
                  ? key === "suspicious" || key === "failed_logins"
                    ? "bg-red-600 text-white shadow-sm"
                    : "bg-indigo-600 text-white shadow-sm"
                  : "border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {clientFilter !== "all" && (
            <button
              type="button"
              onClick={() => {
                setClientFilter("all");
                setPage(0);
              }}
              className="rounded-lg border border-indigo-500/40 bg-indigo-500/10 px-2.5 py-1.5 text-xs text-indigo-400 hover:bg-indigo-500/20"
            >
              Client filtered · Clear
            </button>
          )}
          <select
            value={categoryFilter}
            onChange={(e) => {
              setCategoryFilter(e.target.value);
              setPage(0);
            }}
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs"
          >
            <option value="all">All Categories</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(0);
            }}
            placeholder="Search actor, record, field..."
            className="w-56 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs"
          />
        </div>
      </div>

      <PaginationBar total={sortedItems.length} page={page} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={setPageSize} />
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
        <table className="w-full text-sm text-left">
          <thead className="border-b border-slate-200 dark:border-slate-800 text-xs uppercase text-slate-500">
            <tr>
              <SortableTh label="When" sortKey="when" sort={sort} onSort={toggleSort} />
              <SortableTh label="Category" sortKey="event_category" sort={sort} onSort={toggleSort} />
              <th className="px-4 py-3">Who</th>
              <th className="px-4 py-3">Document / Record</th>
              <th className="px-4 py-3">Field</th>
              <th className="px-4 py-3">Old → New</th>
              <th className="px-4 py-3">Details</th>
            </tr>
          </thead>
          <tbody>
            {sortedItems.slice(page * pageSize, (page + 1) * pageSize).map((ev) => {
              const suspicious = isSuspiciousEvent(ev);
              const failedLogin = isFailedLoginEvent(ev);
              return (
              <React.Fragment key={ev.id}>
                <tr className={`border-b border-slate-100 dark:border-slate-800/60 text-xs ${suspicious ? "bg-red-500/5" : ""}`}>
                  <td className="px-4 py-3 text-slate-500 whitespace-nowrap tabular-nums">{new Date(ev.occurred_at || ev.observed_at).toLocaleString()}</td>
                  <td className="px-4 py-3 font-medium">
                    <div className="flex items-center gap-1.5">
                      <span>{ev.event_category}</span>
                      {suspicious && (
                        <span className="inline-flex items-center gap-0.5 rounded bg-red-100 dark:bg-red-500/15 text-red-700 dark:text-red-400 px-1.5 py-0.5 text-[10px] font-medium">
                          <AlertTriangle className="h-2.5 w-2.5" />
                          {failedLogin ? "Failed Login" : "Review"}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3 max-w-[160px] truncate" title={ev.actor_name || ev.actor_id || "Unknown"}>{ev.actor_name || ev.actor_id || "Unknown"}</td>
                  <td className="px-4 py-3 max-w-[180px] truncate" title={`${ev.component_name || "—"}${ev.record_id ? ` / ${ev.record_id}` : ""}`}>
                    {ev.component_name || "—"}
                    {ev.record_id ? ` / ${ev.record_id}` : ""}
                  </td>
                  <td className="px-4 py-3 font-mono max-w-[140px] truncate" title={ev.field_name || ev.property_name || "—"}>{ev.field_name || ev.property_name || "—"}</td>
                  <td className="px-4 py-3 font-mono max-w-[220px] truncate" title={`${formatAuditValue(ev.old_value, 120)} → ${formatAuditValue(ev.new_value, 120)}`}>
                    {ev.old_value !== null || ev.new_value !== null ? (
                      <>
                        <span className="text-slate-500">{formatAuditValue(ev.old_value, 32)}</span>
                        <span className="mx-1 text-slate-400">→</span>
                        <span className="text-emerald-700 dark:text-emerald-400">{formatAuditValue(ev.new_value, 32)}</span>
                      </>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <button
                      type="button"
                      onClick={() => setExpandedId((prev) => (prev === ev.id ? null : ev.id))}
                      className="rounded border border-slate-300 dark:border-slate-700 px-2 py-0.5 text-xs hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      {expandedId === ev.id ? "Hide" : "View"}
                    </button>
                  </td>
                </tr>
                {expandedId === ev.id && (
                  <tr className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800">
                    <td colSpan={7} className="px-4 py-3 text-xs font-mono space-y-1">
                      <div>Event ID: {ev.id} | Source: {ev.event_source} | Seq: #{ev.sequence_no}</div>
                      <div>Integrity Hash: {ev.integrity_hash}</div>
                      <pre className="whitespace-pre-wrap text-slate-400">{JSON.stringify(ev.metadata, null, 2)}</pre>
                    </td>
                  </tr>
                )}
              </React.Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
