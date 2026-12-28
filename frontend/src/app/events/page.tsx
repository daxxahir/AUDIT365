"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  FileSearch,
  Pause,
  Play,
  RefreshCw,
  Search,
  ShieldAlert,
} from "lucide-react";
import { AlertBanner } from "@/components/AlertBanner";
import { Drawer } from "@/components/Drawer";
import { EmptyState, LoadingState } from "@/components/EmptyState";
import { PageHeader } from "@/components/PageHeader";
import { PaginationBar } from "@/components/PaginationBar";
import { SortableTh, useTableSort } from "@/components/SortableTable";
import { useClientWorkspace } from "@/contexts/ClientContext";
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
  if (key === "when") return new Date(ev.occurred_at || ev.observed_at).getTime();
  return ev.event_category;
}

export default function EventsPage() {
  const { activeClientId, workspaceVersion } = useClientWorkspace();
  const [events, setEvents] = useState<EventItem[]>([]);
  const [anomalies, setAnomalies] = useState<AnomalyItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [quickFilter, setQuickFilter] = useState<EventQuickFilter>("all");
  const [clientFilter, setClientFilter] = useState<string>(activeClientId);
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [livePaused, setLivePaused] = useState(false);
  const [pendingNewCount, setPendingNewCount] = useState(0);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [findingCreatedMsg, setFindingCreatedMsg] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(35);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const reqIdRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const eventsRef = useRef<EventItem[]>([]);
  eventsRef.current = events;

  const loadAll = useCallback(async (opts?: { q?: string; category?: string; clientId?: string; incremental?: boolean }) => {
    const reqId = ++reqIdRef.current;
    if (!opts?.incremental) {
      abortRef.current?.abort();
      abortRef.current = new AbortController();
      setLoading(true);
      setError(null);
    }
    try {
      const params = new URLSearchParams();
      if (opts?.q?.trim()) params.set("q", opts.q.trim());
      if (opts?.category && opts.category !== "all") params.set("event_category", opts.category);
      if (opts?.clientId && opts.clientId !== "all") params.set("client_id", opts.clientId);
      if (opts?.incremental && eventsRef.current.length > 0) {
        const maxSeq = Math.max(...eventsRef.current.map((e) => e.sequence_no || 0));
        if (maxSeq > 0) params.set("after_sequence", String(maxSeq));
      }

      const signal = abortRef.current?.signal;
      const [evs, anoms] = await Promise.all([
        apiFetch<EventItem[]>(`/events?${params.toString()}`, { signal }),
        opts?.incremental ? Promise.resolve(anomalies) : apiFetch<AnomalyItem[]>("/anomalies", { signal }).catch(() => [] as AnomalyItem[]),
      ]);
      if (reqId !== reqIdRef.current) return;
      const scopedEvents =
        opts?.clientId && opts.clientId !== "all"
          ? evs.filter((ev) => ev.client_id === opts.clientId)
          : evs;
      if (opts?.incremental && scopedEvents.length > 0) {
        setEvents((prev) => {
          const seen = new Set(prev.map((p) => p.id));
          const fresh = scopedEvents.filter((e) => !seen.has(e.id));
          return fresh.length > 0 ? [...fresh, ...prev] : prev;
        });
      } else if (!opts?.incremental) {
        setEvents(scopedEvents);
        setAnomalies(anoms);
      }
      setPendingNewCount(0);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      if (reqId !== reqIdRef.current) return;
      setError(err instanceof Error ? err.message : "Failed to load events");
    } finally {
      if (reqId === reqIdRef.current && !opts?.incremental) {
        setLoading(false);
      }
    }
  }, [anomalies]);

  useEffect(() => {
    setClientFilter(activeClientId);
    setPage(0);
  }, [activeClientId, workspaceVersion]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadAll({ q: search, category: categoryFilter, clientId: clientFilter });
    }, 220);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, categoryFilter, clientFilter]);

  useEffect(() => {
    function onLiveAlert() {
      if (livePaused) {
        setPendingNewCount((c) => c + 1);
      } else {
        void loadAll({ q: search, category: categoryFilter, clientId: clientFilter, incremental: true });
      }
    }
    window.addEventListener("veridox-auth-changed", onLiveAlert);
    return () => window.removeEventListener("veridox-auth-changed", onLiveAlert);
  }, [livePaused, loadAll, search, categoryFilter, clientFilter]);

  const categories = useMemo(
    () => Array.from(new Set(events.map((e) => e.event_category))).sort(),
    [events],
  );

  const filteredEvents = useMemo(() => {
    const q = search.trim().toLowerCase();
    return events.filter((ev) => {
      if (!matchesEventQuickFilter(ev, quickFilter)) return false;
      if (q) {
        const hay = `${ev.event_category} ${ev.event_type} ${ev.actor_name || ""} ${ev.actor_id || ""} ${ev.component_name || ""} ${ev.record_id || ""} ${ev.field_name || ""} ${JSON.stringify(ev.metadata || {})}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [events, quickFilter, search]);

  const { sort, toggleSort, sortedItems } = useTableSort(filteredEvents, getEventSortValue, {
    defaultSort: { key: "when", direction: "desc" },
    onSortChange: () => setPage(0),
  });

  const selectedIndex = useMemo(
    () => (selectedId ? sortedItems.findIndex((e) => e.id === selectedId) : -1),
    [sortedItems, selectedId],
  );
  const selectedEvent = selectedIndex >= 0 ? sortedItems[selectedIndex] : null;

  function copyValue(key: string, val: string) {
    void navigator.clipboard?.writeText(val);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1500);
  }

  async function createFindingFromEvent(ev: EventItem) {
    setFindingCreatedMsg(null);
    setError(null);
    try {
      await apiFetch("/findings", {
        method: "POST",
        body: JSON.stringify({
          system_id: ev.system_id,
          title: `Investigate ${ev.event_type} on ${ev.component_name || "system"}`,
          description: `Created from audit event #${ev.sequence_no} (${ev.id}). Actor: ${ev.actor_name || ev.actor_id || "unknown"}.`,
          category: "security",
          severity: isSuspiciousEvent(ev) ? "high" : "medium",
          related_event_ids: [ev.id],
        }),
      });
      setFindingCreatedMsg("Finding created from this audit event.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create finding");
    }
  }

  function exportCsv() {
    const header = ["Sequence", "Timestamp", "Category", "Type", "Actor", "Component", "Record", "Old", "New", "Hash"];
    const rows = sortedItems.slice(0, 500).map((e) => [
      e.sequence_no,
      e.occurred_at || e.observed_at,
      e.event_category,
      e.event_type,
      e.actor_name || e.actor_id || "",
      e.component_name || "",
      e.record_id || "",
      formatAuditValue(e.old_value),
      formatAuditValue(e.new_value),
      e.integrity_hash,
    ]);
    const csv = [header, ...rows]
      .map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(","))
      .join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `veridox-audit-events-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Audit Events Investigation"
        subtitle="Hash-chained immutable audit log explorer with contextual inspection, raw JSON payloads, and finding escalation."
        actions={
          <>
            {pendingNewCount > 0 && (
              <button
                type="button"
                onClick={() => void loadAll({ q: search, category: categoryFilter, clientId: clientFilter })}
                className="vx-btn-accent-outline"
              >
                {pendingNewCount} new event(s) — Load
              </button>
            )}
            <button
              type="button"
              onClick={() => setLivePaused((p) => !p)}
              className="vx-btn-secondary"
              title={livePaused ? "Resume live updates" : "Pause live updates while investigating"}
            >
              {livePaused ? <Play className="h-3.5 w-3.5 text-[#0F766E]" /> : <Pause className="h-3.5 w-3.5" />}
              <span>{livePaused ? "Resume Live" : "Pause Live"}</span>
            </button>
            <button
              type="button"
              onClick={() => void loadAll({ q: search, category: categoryFilter, clientId: clientFilter })}
              className="vx-btn-secondary"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Refresh</span>
            </button>
            <button type="button" onClick={exportCsv} className="vx-btn-secondary">
              <Download className="h-3.5 w-3.5" />
              <span>Export CSV</span>
            </button>
          </>
        }
      />

      {error && <AlertBanner variant="error">{error}</AlertBanner>}
      {findingCreatedMsg && <AlertBanner variant="success">{findingCreatedMsg}</AlertBanner>}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void loadAll({ q: search, category: categoryFilter, clientId: clientFilter });
        }}
        className="vx-card p-3 flex flex-wrap items-center gap-2"
      >
        <div className="relative flex-1 min-w-[220px]">
          <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-2.5" />
          <input
            type="text"
            placeholder="Search event type, actor, component, record ID, field..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="vx-input pl-8"
          />
        </div>
        <select value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)} className="vx-input w-auto min-w-[160px]">
          <option value="all">All Categories</option>
          {categories.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
        <select value={quickFilter} onChange={(e) => setQuickFilter(e.target.value as EventQuickFilter)} className="vx-input w-auto min-w-[150px]">
          <option value="all">All Events</option>
          <option value="suspicious">Suspicious Only</option>
          <option value="failed_logins">Failed Logins</option>
        </select>
        <button type="submit" className="vx-btn-primary h-9">Search</button>
        {(search || categoryFilter !== "all" || quickFilter !== "all" || clientFilter !== "all") && (
          <button
            type="button"
            onClick={() => {
              setSearch("");
              setCategoryFilter("all");
              setQuickFilter("all");
              setClientFilter("all");
              void loadAll({});
            }}
            className="vx-btn-secondary"
          >
            Reset
          </button>
        )}
      </form>

      {loading ? (
        <LoadingState label="Loading audit events..." />
      ) : sortedItems.length === 0 ? (
        <EmptyState
          icon={<FileSearch className="h-7 w-7" />}
          title="No audit events found"
          description="Try broadening your search filters or syncing a connected system."
        />
      ) : (
        <>
        <div className="vx-table-wrap">
          <table className="w-full text-[13px] text-left">
            <thead className="vx-thead">
              <tr>
                <th className="px-3 py-2">#</th>
                <SortableTh label="Category / Type" sortKey="event_category" sort={sort} onSort={toggleSort} />
                <th className="px-3 py-2">Actor</th>
                <th className="px-3 py-2">Component / Record</th>
                <th className="px-3 py-2">Change (Old → New)</th>
                <SortableTh label="When" sortKey="when" sort={sort} onSort={toggleSort} />
              </tr>
            </thead>
            <tbody>
              {sortedItems.slice(page * pageSize, (page + 1) * pageSize).map((ev) => {
                const suspicious = isSuspiciousEvent(ev);
                const failedLogin = isFailedLoginEvent(ev);
                const active = selectedId === ev.id;
                return (
                  <tr
                    key={ev.id}
                    onClick={() => setSelectedId(ev.id)}
                    className={`vx-tr cursor-pointer ${active ? "bg-[#F1F5F9]" : ""}`}
                  >
                    <td className="px-3 py-2 font-mono text-xs text-slate-500 tabular-nums">{ev.sequence_no}</td>
                    <td className="px-3 py-2">
                      <div className="flex items-center gap-1.5 font-medium text-slate-900">
                        {(suspicious || failedLogin) && <ShieldAlert className="h-3.5 w-3.5 text-amber-600 shrink-0" />}
                        <span>{ev.event_type}</span>
                      </div>
                      <div className="text-[11px] text-slate-500">{ev.event_category}</div>
                    </td>
                    <td className="px-3 py-2 text-xs text-slate-700 max-w-[160px] truncate">{ev.actor_name || ev.actor_id || "—"}</td>
                    <td className="px-3 py-2 max-w-[180px]">
                      <div className="text-xs text-slate-800 truncate">{ev.component_name || "—"}</div>
                      {ev.record_id && <div className="text-[11px] font-mono text-slate-500 truncate">{ev.record_id}</div>}
                    </td>
                    <td className="px-3 py-2 font-mono text-[11px] max-w-[220px] truncate">
                      <span className="text-slate-500">{formatAuditValue(ev.old_value)}</span>
                      <span className="mx-1 text-slate-400">→</span>
                      <span className="text-[#0F766E] font-medium">{formatAuditValue(ev.new_value)}</span>
                    </td>
                    <td className="px-3 py-2 text-xs text-slate-500 whitespace-nowrap tabular-nums">
                      {new Date(ev.occurred_at || ev.observed_at).toLocaleString()}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <PaginationBar total={sortedItems.length} page={page} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={setPageSize} />
        </>
      )}

      <Drawer
        open={Boolean(selectedEvent)}
        onClose={() => setSelectedId(null)}
        title={selectedEvent ? `Event #${selectedEvent.sequence_no} — ${selectedEvent.event_type}` : "Event Details"}
        subtitle={selectedEvent ? `${selectedEvent.event_category} · ${selectedEvent.event_source}` : undefined}
        widthClass="max-w-xl"
        footer={
          selectedEvent && (
            <div className="w-full flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={selectedIndex <= 0}
                  onClick={() => setSelectedId(sortedItems[selectedIndex - 1].id)}
                  className="vx-btn-secondary"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  <span>Prev</span>
                </button>
                <button
                  type="button"
                  disabled={selectedIndex >= sortedItems.length - 1}
                  onClick={() => setSelectedId(sortedItems[selectedIndex + 1].id)}
                  className="vx-btn-secondary"
                >
                  <span>Next</span>
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
              <button
                type="button"
                onClick={() => void createFindingFromEvent(selectedEvent)}
                className="vx-btn-primary h-8 text-xs"
              >
                Create Finding
              </button>
            </div>
          )
        }
      >
        {selectedEvent && (
          <div className="space-y-4 text-[13px]">
            <div className="grid grid-cols-2 gap-3 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs">
              <div>
                <div className="text-slate-500">Actor</div>
                <div className="font-medium text-slate-900 mt-0.5">{selectedEvent.actor_name || selectedEvent.actor_id || "Unknown"}</div>
              </div>
              <div>
                <div className="text-slate-500">Occurred At</div>
                <div className="font-medium text-slate-900 mt-0.5 tabular-nums">
                  {new Date(selectedEvent.occurred_at || selectedEvent.observed_at).toLocaleString()}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Component / Record</div>
                <div className="font-medium text-slate-900 mt-0.5">{selectedEvent.component_name || "—"} {selectedEvent.record_id ? `(${selectedEvent.record_id})` : ""}</div>
              </div>
              <div>
                <div className="text-slate-500">Field / Property</div>
                <div className="font-mono text-slate-900 mt-0.5">{selectedEvent.field_name || selectedEvent.property_name || "—"}</div>
              </div>
            </div>

            <div className="rounded-lg border border-[#E2E8F0] p-3 space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-700">
                <span>Integrity Hash (SHA-256)</span>
                <button
                  type="button"
                  onClick={() => copyValue("hash", selectedEvent.integrity_hash)}
                  className="inline-flex items-center gap-1 text-[#102B3F] hover:underline"
                >
                  <Copy className="h-3 w-3" />
                  <span>{copiedKey === "hash" ? "Copied" : "Copy"}</span>
                </button>
              </div>
              <div className="font-mono text-[11px] break-all text-slate-600">{selectedEvent.integrity_hash}</div>
            </div>

            <div className="rounded-lg border border-[#E2E8F0] p-3 space-y-1.5">
              <div className="text-xs font-semibold text-slate-700">Value Change</div>
              <div className="grid grid-cols-2 gap-2 text-xs font-mono">
                <div className="rounded bg-[#F8FAFC] p-2 border border-slate-200 break-all">
                  <div className="text-[10px] text-slate-400 uppercase mb-1">Old</div>
                  {formatAuditValue(selectedEvent.old_value)}
                </div>
                <div className="rounded bg-emerald-50/60 p-2 border border-emerald-200 break-all">
                  <div className="text-[10px] text-emerald-700 uppercase mb-1">New</div>
                  {formatAuditValue(selectedEvent.new_value)}
                </div>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-700">
                <span>Raw Metadata JSON</span>
                <button
                  type="button"
                  onClick={() => copyValue("json", JSON.stringify(selectedEvent.metadata || {}, null, 2))}
                  className="inline-flex items-center gap-1 text-[#102B3F] hover:underline"
                >
                  <Copy className="h-3 w-3" />
                  <span>{copiedKey === "json" ? "Copied" : "Copy JSON"}</span>
                </button>
              </div>
              <pre className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-[11px] font-mono text-slate-800 overflow-x-auto max-h-64">
                {JSON.stringify(selectedEvent.metadata || {}, null, 2)}
              </pre>
            </div>

            <div className="pt-1">
              <Link href={`/systems/${selectedEvent.system_id}`} className="inline-flex items-center gap-1 text-xs font-medium text-[#102B3F] hover:underline">
                <span>Open Connected System</span>
                <ExternalLink className="h-3 w-3" />
              </Link>
            </div>
          </div>
        )}
      </Drawer>
    </div>
  );
}
