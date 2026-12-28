"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { AlertTriangle, Compass, RefreshCw, ShieldAlert, ShieldCheck } from "lucide-react";
import { AlertBanner } from "@/components/AlertBanner";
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

interface SystemDetail {
  id: string;
  client_id?: string;
  name: string;
  system_type: string;
  hosting_model: string;
  status: string;
}

interface SnapshotItem {
  id: string;
  snapshot_type: string;
  completeness: string;
  component_count: number;
  property_count: number;
  created_at: string;
}

interface EventItem {
  id: string;
  event_type: string;
  event_category: string;
  event_source: string;
  actor_id: string | null;
  actor_name: string | null;
  component_type: string | null;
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

interface IntegrityResult {
  valid: boolean;
  checked: number;
}

interface InventorySummary {
  job_id?: string;
  discovered_at?: string;
  limitations: string[];
  forms_count?: number;
  fields_count?: number;
  files_count?: number;
  forms: Array<Record<string, unknown>>;
  fields: Array<Record<string, unknown>>;
  files: Array<Record<string, unknown>>;
}

function getFormSortValue(
  f: Record<string, unknown>,
  key: "name" | "module" | "added_by" | "changed_by" | "modified",
) {
  if (key === "module") return String(f.module || f.action || "");
  return f[key] ? String(f[key]) : "";
}

function getFieldSortValue(
  f: Record<string, unknown>,
  key: "name" | "form_name" | "field_type" | "added_by" | "changed_by" | "modified",
) {
  return f[key] ? String(f[key]) : "";
}

function getFileSortValue(
  f: Record<string, unknown>,
  key: "name" | "attached_to" | "size" | "added_by" | "changed_by" | "modified",
) {
  if (key === "attached_to") return String(f.attached_to || f.file_type || "");
  if (key === "size") return f.size !== undefined && f.size !== null ? Number(f.size) : null;
  return f[key] ? String(f[key]) : "";
}

function getSystemEventSortValue(
  ev: EventItem,
  key: "when" | "event_category",
) {
  if (key === "when") {
    return new Date(ev.occurred_at || ev.observed_at).getTime();
  }
  return ev.event_category;
}

export default function SystemAuditWorkbenchPage() {
  const { id: systemId } = useParams<{ id: string }>();
  const router = useRouter();
  const { activeClientId, isAllClients, loading: workspaceLoading } = useClientWorkspace();
  const [system, setSystem] = useState<SystemDetail | null>(null);
  const [snapshots, setSnapshots] = useState<SnapshotItem[]>([]);
  const [events, setEvents] = useState<EventItem[]>([]);
  const [totalEventCount, setTotalEventCount] = useState<number>(0);
  const [integrity, setIntegrity] = useState<IntegrityResult | null>(null);
  const [anomalies, setAnomalies] = useState<AnomalyItem[]>([]);
  const [logQuickFilter, setLogQuickFilter] = useState<EventQuickFilter>("all");
  const [relatedEventIdsFilter, setRelatedEventIdsFilter] = useState<string[] | null>(null);
  const [inventory, setInventory] = useState<InventorySummary>({ limitations: [], forms: [], fields: [], files: [] });
  const [loadingTabInventory, setLoadingTabInventory] = useState(false);
  const [activeTab, setActiveTab] = useState<"logs" | "forms" | "fields" | "files">("logs");
  const [invSearch, setInvSearch] = useState("");
  const [invPage, setInvPage] = useState(0);
  const [pageSize, setPageSize] = useState(35);
  const [logPage, setLogPage] = useState(0);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [discovering, setDiscovering] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const { sort: formSort, toggleSort: toggleFormSort, sortedItems: sortedForms } = useTableSort(
    inventory.forms,
    getFormSortValue,
    { onSortChange: () => setInvPage(0) },
  );
  const { sort: fieldSort, toggleSort: toggleFieldSort, sortedItems: sortedFields } = useTableSort(
    inventory.fields,
    getFieldSortValue,
    { onSortChange: () => setInvPage(0) },
  );
  const { sort: fileSort, toggleSort: toggleFileSort, sortedItems: sortedFiles } = useTableSort(
    inventory.files,
    getFileSortValue,
    { onSortChange: () => setInvPage(0) },
  );
  const filteredEvents = useMemo(() => {
    return events.filter((ev) => {
      if (relatedEventIdsFilter && !relatedEventIdsFilter.includes(ev.id)) return false;
      return matchesEventQuickFilter(ev, logQuickFilter);
    });
  }, [events, relatedEventIdsFilter, logQuickFilter]);

  const { sort: logSort, toggleSort: toggleLogSort, sortedItems: sortedEvents } = useTableSort(
    filteredEvents,
    getSystemEventSortValue,
    {
      defaultSort: { key: "when", direction: "desc" },
      onSortChange: () => setLogPage(0),
    },
  );

  // Advanced snapshot compare
  const [fromSnap, setFromSnap] = useState("");
  const [toSnap, setToSnap] = useState("");
  const abortRef = React.useRef<AbortController | null>(null);
  const eventsRef = React.useRef<EventItem[]>([]);
  eventsRef.current = events;

  const load = useCallback(async (silent = false) => {
    if (!silent) {
      setError(null);
      abortRef.current?.abort();
      abortRef.current = new AbortController();
    }
    const signal = abortRef.current?.signal;
    try {
      if (silent && eventsRef.current.length > 0) {
        const maxSeq = Math.max(...eventsRef.current.map((e) => e.sequence_no || 0));
        const [sumData, freshEvs, anoms] = await Promise.all([
          apiFetch<{ total_ingested: number }>(`/events/dashboard-summary?system_id=${systemId}&hours=0`, { signal }),
          maxSeq > 0
            ? apiFetch<EventItem[]>(`/events?system_id=${systemId}&after_sequence=${maxSeq}`, { signal })
            : Promise.resolve([] as EventItem[]),
          apiFetch<AnomalyItem[]>(`/anomalies?system_id=${systemId}`, { signal }).catch(() => [] as AnomalyItem[]),
        ]);
        setTotalEventCount(sumData.total_ingested);
        if (freshEvs.length > 0) {
          setEvents((prev) => {
            const seen = new Set(prev.map((p) => p.id));
            const added = freshEvs.filter((e) => !seen.has(e.id));
            return added.length > 0 ? [...added, ...prev] : prev;
          });
        }
        setAnomalies(anoms);
        return;
      }

      const [sys, snaps, sumData, initialEvs, invCounts, anoms] = await Promise.all([
        apiFetch<SystemDetail>(`/systems/${systemId}`, { signal }),
        apiFetch<SnapshotItem[]>(`/snapshots/${systemId}`, { signal }),
        apiFetch<{ total_ingested: number }>(`/events/dashboard-summary?system_id=${systemId}&hours=0`, { signal }),
        apiFetch<EventItem[]>(`/events?system_id=${systemId}&limit=200`, { signal }),
        apiFetch<InventorySummary>(`/systems/${systemId}/inventory-summary?counts_only=true`, { signal }),
        apiFetch<AnomalyItem[]>(`/anomalies?system_id=${systemId}`, { signal }).catch(() => [] as AnomalyItem[]),
      ]);
      setSystem(sys);
      setSnapshots(snaps);
      setTotalEventCount(sumData.total_ingested);
      setEvents(initialEvs);
      setInventory((prev) => ({
        ...invCounts,
        forms: prev.job_id === invCounts.job_id && prev.forms.length ? prev.forms : invCounts.forms,
        fields: prev.job_id === invCounts.job_id && prev.fields.length ? prev.fields : invCounts.fields,
        files: prev.job_id === invCounts.job_id && prev.files.length ? prev.files : invCounts.files,
      }));
      setAnomalies(anoms);
      if (snaps.length >= 2) {
        setToSnap((prev) => prev || snaps[0].id);
        setFromSnap((prev) => prev || snaps[1].id);
      }

      if (sumData.total_ingested > initialEvs.length && initialEvs.length >= 200) {
        void apiFetch<EventItem[]>(`/events?system_id=${systemId}&offset=${initialEvs.length}`, { signal })
          .then((rest) => {
            if (!rest.length) return;
            setEvents((prev) => {
              const seen = new Set(prev.map((p) => p.id));
              const extra = rest.filter((e) => !seen.has(e.id));
              return extra.length > 0 ? [...prev, ...extra] : prev;
            });
          })
          .catch(() => undefined);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      setError(err instanceof Error ? err.message : "Could not load system audit page");
    }
  }, [systemId]);

  const loadTabInventory = useCallback(
    async (tab: "forms" | "fields" | "files") => {
      const objectType = tab === "forms" ? "form" : tab === "fields" ? "field" : "file";
      const existing = tab === "forms" ? inventory.forms : tab === "fields" ? inventory.fields : inventory.files;
      const expectedCount =
        tab === "forms"
          ? inventory.forms_count ?? 0
          : tab === "fields"
            ? inventory.fields_count ?? 0
            : inventory.files_count ?? 0;
      if (existing.length > 0 || expectedCount === 0) return;
      setLoadingTabInventory(true);
      try {
        const res = await apiFetch<InventorySummary>(
          `/systems/${systemId}/inventory-summary?object_type=${objectType}`,
        );
        setInventory((prev) => ({
          ...prev,
          [tab]: res[tab],
        }));
      } catch (err) {
        setError(err instanceof Error ? err.message : `Failed to load ${tab}`);
      } finally {
        setLoadingTabInventory(false);
      }
    },
    [systemId, inventory.forms, inventory.fields, inventory.files, inventory.forms_count, inventory.fields_count, inventory.files_count],
  );

  const isClientMismatch = Boolean(
    !workspaceLoading && !isAllClients && system?.client_id && system.client_id !== activeClientId,
  );

  useEffect(() => {
    if (isClientMismatch) {
      router.replace("/systems");
    }
  }, [isClientMismatch, router]);

  useEffect(() => {
    if (isClientMismatch) return;
    void load(false);
    const timer = window.setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      void load(true);
    }, 15000);
    return () => {
      window.clearInterval(timer);
      abortRef.current?.abort();
    };
  }, [load, isClientMismatch]);

  async function syncLiveLogs() {
    setError(null);
    setMessage(null);
    setSyncing(true);
    try {
      const res = await apiFetch<{ synced: number; duplicates: number; warnings?: string[]; message?: string }>(
        `/systems/${systemId}/sync`,
        { method: "POST" }
      );
      const warnText = res.warnings && res.warnings.length > 0 ? ` (${res.warnings.join("; ")})` : "";
      setMessage(res.message || `Synced ${res.synced} new log(s), ${res.duplicates} already recorded.${warnText}`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Live sync failed");
    } finally {
      setSyncing(false);
    }
  }

  async function discoverInventory() {
    setError(null);
    setMessage(null);
    setDiscovering(true);
    try {
      const startRes = await apiFetch<{ job_id: string; status: string }>(
        `/systems/${systemId}/discover-inventory?background=true`,
        { method: "POST" }
      );
      const jobId = startRes.job_id;
      const deadline = Date.now() + 180_000;
      while (Date.now() < deadline) {
        const job = await apiFetch<{
          status: string;
          forms_count: number;
          fields_count: number;
          files_count: number;
          limitations?: string[];
        }>(`/discovery/systems/${systemId}/jobs/${jobId}`);
        if (job.status === "failed") {
          throw new Error(job.limitations?.[0] || "Inventory discovery failed");
        }
        if (job.status !== "running") {
          setMessage(`Discovered ${job.forms_count} form(s), ${job.fields_count} field(s), and ${job.files_count} file(s).`);
          await load(false);
          return;
        }
        await new Promise((resolve) => window.setTimeout(resolve, 2000));
      }
      throw new Error("Inventory discovery is taking longer than expected. Refresh in a moment to view results.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Inventory discovery failed");
    } finally {
      setDiscovering(false);
    }
  }

  async function verifyLogs() {
    setError(null);
    setMessage(null);
    try {
      const res = await apiFetch<IntegrityResult>(`/integrity/verify/${systemId}`);
      setIntegrity(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Verification failed");
    }
  }

  async function checkSuspicious() {
    setError(null);
    setMessage(null);
    try {
      const res = await apiFetch<{ anomalies_detected: number }>(`/anomalies/scan/${systemId}`, { method: "POST" });
      setMessage(
        res.anomalies_detected === 0
          ? "No suspicious patterns found in the current logs."
          : `Found ${res.anomalies_detected} suspicious pattern(s) that need review.`
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Scan failed");
    }
  }

  async function reviewAnomaly(id: string, feedback_status: AnomalyItem["feedback_status"]) {
    setError(null);
    try {
      const updated = await apiFetch<AnomalyItem>(`/anomalies/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ feedback_status }),
      });
      if (feedback_status === "resolved") {
        setAnomalies((prev) => prev.filter((a) => a.id !== id));
        setRelatedEventIdsFilter(null);
      } else {
        setAnomalies((prev) => prev.map((a) => (a.id === id ? updated : a)));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update anomaly status");
    }
  }

  async function compareSnapshots(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const res = await apiFetch<{ diff_count: number }>("/comparisons", {
        method: "POST",
        body: JSON.stringify({ system_id: systemId, from_snapshot_id: fromSnap, to_snapshot_id: toSnap }),
      });
      setMessage(`Compared snapshots: ${res.diff_count} change(s) added to the audit log.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Comparison failed");
    }
  }

  return (
    <div className="vx-page-stack">
      <div>
        <Link href="/systems" className="text-xs font-medium text-[#102B3F] hover:underline">
          &larr; Back to Connected Systems
        </Link>
      </div>
      <PageHeader
        title={system ? `${system.name} — Audit Logs` : "System Audit Logs"}
        subtitle={system ? `${system.system_type.toUpperCase()} · ${system.hosting_model.replace(/_/g, " ")} · Status: ${system.status}` : undefined}
        actions={
          <>
            <button
              type="button"
              disabled={syncing}
              onClick={() => void syncLiveLogs()}
              className="vx-btn-primary h-8 text-xs"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} />
              <span>{syncing ? "Syncing..." : "Sync Live Logs"}</span>
            </button>
            <button
              type="button"
              disabled={discovering}
              onClick={() => void discoverInventory()}
              className="vx-btn-secondary"
            >
              <Compass className="h-3.5 w-3.5 text-[#0F766E]" />
              <span>{discovering ? "Discovering..." : "Discover Forms, Fields & Files"}</span>
            </button>
            <button type="button" onClick={() => void verifyLogs()} className="vx-btn-secondary">
              <ShieldCheck className="h-3.5 w-3.5 text-[#0F766E]" />
              <span>Verify Log Integrity</span>
            </button>
            <button type="button" onClick={() => void checkSuspicious()} className="vx-btn-secondary">
              <ShieldAlert className="h-3.5 w-3.5 text-amber-600" />
              <span>Check Suspicious Activity</span>
            </button>
          </>
        }
      />

      {error && <AlertBanner variant="error">{error}</AlertBanner>}
      {message && <AlertBanner variant="success">{message}</AlertBanner>}
      {integrity && (
        <AlertBanner variant={integrity.valid ? "success" : "error"}>
          {integrity.valid
            ? `All ${integrity.checked} audit log(s) are verified and untampered.`
            : `Warning: Tampering detected after checking ${integrity.checked} log(s).`}
        </AlertBanner>
      )}

      {anomalies.length > 0 && (
        <div className="rounded-xl border border-amber-300 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-500/10 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-semibold text-sm text-amber-800 dark:text-amber-300">
              <ShieldAlert className="h-4 w-4" />
              <span>Suspicious Activity Review ({anomalies.length})</span>
            </div>
            {relatedEventIdsFilter && (
              <button
                type="button"
                onClick={() => {
                  setRelatedEventIdsFilter(null);
                  setLogPage(0);
                }}
                className="rounded border border-amber-400 dark:border-amber-400/40 bg-white dark:bg-transparent px-2.5 py-1 text-xs text-amber-800 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-500/20 font-medium"
              >
                Clear Related Events Filter
              </button>
            )}
          </div>
          <div className="space-y-2">
            {anomalies.map((a) => (
              <div key={a.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 dark:border-amber-500/20 bg-white dark:bg-slate-900/80 px-3 py-2.5 text-xs">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded bg-red-100 dark:bg-red-500/20 text-red-700 dark:text-red-300 px-1.5 py-0.5 uppercase font-mono text-[10px] font-semibold">
                      {a.risk_level}
                    </span>
                    <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">{a.rule_code}</span>
                    <span className="rounded border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 capitalize text-[10px] text-slate-700 dark:text-slate-300">
                      {a.feedback_status.replace("_", " ")}
                    </span>
                    <span className="text-slate-500 dark:text-slate-400">
                      {a.related_event_ids.length} event(s)
                    </span>
                  </div>
                  <div className="text-slate-600 dark:text-slate-300">{a.explanation}</div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {a.related_event_ids.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setRelatedEventIdsFilter(a.related_event_ids);
                        setActiveTab("logs");
                        setLogPage(0);
                      }}
                      className="rounded border border-indigo-300 dark:border-indigo-500/40 bg-indigo-50 dark:bg-transparent px-2 py-1 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-500/10 font-medium"
                    >
                      Filter Related Events
                    </button>
                  )}
                  {a.feedback_status !== "confirmed_suspicious" && (
                    <button
                      type="button"
                      onClick={() => void reviewAnomaly(a.id, "confirmed_suspicious")}
                      className="rounded border border-red-300 dark:border-red-500/40 bg-red-50 dark:bg-transparent px-2 py-1 text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-500/10 font-medium"
                    >
                      Confirm Suspicious
                    </button>
                  )}
                  {a.feedback_status !== "false_positive" && (
                    <button
                      type="button"
                      onClick={() => void reviewAnomaly(a.id, "false_positive")}
                      className="rounded border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-transparent px-2 py-1 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium"
                    >
                      False Positive
                    </button>
                  )}
                  {a.feedback_status !== "resolved" && (
                    <button
                      type="button"
                      onClick={() => void reviewAnomaly(a.id, "resolved")}
                      className="rounded border border-emerald-300 dark:border-emerald-500/40 bg-emerald-50 dark:bg-transparent px-2 py-1 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-500/10 font-medium"
                    >
                      Resolve
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Inventory Summary Cards + Tabs */}
      <div className="grid gap-3 grid-cols-2 sm:grid-cols-4">
        <button
          type="button"
          aria-pressed={activeTab === "logs"}
          onClick={() => { setActiveTab("logs"); setInvPage(0); }}
          className={`vx-card text-left p-4 transition-all cursor-pointer ${activeTab === "logs" ? "ring-2 ring-[#102B3F] dark:ring-[#0F766E] border-[#102B3F] dark:border-[#0F766E]" : "hover:border-slate-300 dark:hover:border-slate-700"}`}
        >
          <div className="text-xs font-medium uppercase tracking-wider text-slate-600 dark:text-slate-400">Audit Logs</div>
          <div className="text-2xl font-bold tabular-nums mt-1">{Math.max(totalEventCount, events.length).toLocaleString()}</div>
        </button>
        <button
          type="button"
          aria-pressed={activeTab === "forms"}
          onClick={() => { setActiveTab("forms"); setInvPage(0); void loadTabInventory("forms"); }}
          className={`vx-card text-left p-4 transition-all cursor-pointer ${activeTab === "forms" ? "ring-2 ring-[#102B3F] dark:ring-[#0F766E] border-[#102B3F] dark:border-[#0F766E]" : "hover:border-slate-300 dark:hover:border-slate-700"}`}
        >
          <div className="text-xs font-medium uppercase tracking-wider text-slate-600 dark:text-slate-400">Forms</div>
          <div className="text-2xl font-bold tabular-nums mt-1">{(inventory.forms_count ?? inventory.forms.length).toLocaleString()}</div>
        </button>
        <button
          type="button"
          aria-pressed={activeTab === "fields"}
          onClick={() => { setActiveTab("fields"); setInvPage(0); void loadTabInventory("fields"); }}
          className={`vx-card text-left p-4 transition-all cursor-pointer ${activeTab === "fields" ? "ring-2 ring-[#102B3F] dark:ring-[#0F766E] border-[#102B3F] dark:border-[#0F766E]" : "hover:border-slate-300 dark:hover:border-slate-700"}`}
        >
          <div className="text-xs font-medium uppercase tracking-wider text-slate-600 dark:text-slate-400">Fields</div>
          <div className="text-2xl font-bold tabular-nums mt-1">{(inventory.fields_count ?? inventory.fields.length).toLocaleString()}</div>
        </button>
        <button
          type="button"
          aria-pressed={activeTab === "files"}
          onClick={() => { setActiveTab("files"); setInvPage(0); void loadTabInventory("files"); }}
          className={`vx-card text-left p-4 transition-all cursor-pointer ${activeTab === "files" ? "ring-2 ring-[#102B3F] dark:ring-[#0F766E] border-[#102B3F] dark:border-[#0F766E]" : "hover:border-slate-300 dark:hover:border-slate-700"}`}
        >
          <div className="text-xs font-medium uppercase tracking-wider text-slate-600 dark:text-slate-400">Files</div>
          <div className="text-2xl font-bold tabular-nums mt-1">{(inventory.files_count ?? inventory.files.length).toLocaleString()}</div>
        </button>
      </div>
      {loadingTabInventory && activeTab !== "logs" && (
        <div className="vx-card p-6 text-center text-xs text-slate-500">
          Loading {activeTab} inventory...
        </div>
      )}

      {activeTab !== "logs" && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <input
            value={invSearch}
            onChange={(e) => { setInvSearch(e.target.value); setInvPage(0); }}
            placeholder="Search by form, field, file, or user..."
            className="w-full sm:w-80 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-sm"
          />
          <PaginationBar
            total={
              (activeTab === "forms" ? inventory.forms : activeTab === "fields" ? inventory.fields : inventory.files)
                .filter((r) => !invSearch.trim() || JSON.stringify(r).toLowerCase().includes(invSearch.trim().toLowerCase()))
                .length
            }
            page={invPage}
            pageSize={pageSize}
            onPageChange={setInvPage}
            onPageSizeChange={setPageSize}
          />
        </div>
      )}

      {activeTab === "forms" && (() => {
        const q = invSearch.trim().toLowerCase();
        const filtered = q ? sortedForms.filter((f) => JSON.stringify(f).toLowerCase().includes(q)) : sortedForms;
        const pageRows = filtered.slice(invPage * pageSize, (invPage + 1) * pageSize);
        return (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 font-semibold text-sm">
            Discovered Forms ({filtered.length})
          </div>
          <table className="w-full text-xs text-left">
            <thead className="border-b border-slate-200 dark:border-slate-800 uppercase text-slate-500">
              <tr>
                <SortableTh className="px-4 py-2.5" label="Form Name" sortKey="name" sort={formSort} onSort={toggleFormSort} />
                <SortableTh className="px-4 py-2.5" label="Module / Action" sortKey="module" sort={formSort} onSort={toggleFormSort} />
                <SortableTh className="px-4 py-2.5" label="Added By" sortKey="added_by" sort={formSort} onSort={toggleFormSort} />
                <SortableTh className="px-4 py-2.5" label="Changed By" sortKey="changed_by" sort={formSort} onSort={toggleFormSort} />
                <SortableTh className="px-4 py-2.5" label="Modified" sortKey="modified" sort={formSort} onSort={toggleFormSort} />
              </tr>
            </thead>
            <tbody>
              {pageRows.map((f, idx) => (
                <tr key={idx} className="border-b border-slate-100 dark:border-slate-800/60">
                  <td className="px-4 py-2.5 font-medium">{String(f.name || "-")}</td>
                  <td className="px-4 py-2.5">{String(f.module || f.action || "-")}</td>
                  <td className="px-4 py-2.5">{String(f.added_by || "Unknown")}</td>
                  <td className="px-4 py-2.5">{String(f.changed_by || "Unknown")}</td>
                  <td className="px-4 py-2.5 text-slate-500">{String(f.modified || "-")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        );
      })()}

      {activeTab === "fields" && (() => {
        const q = invSearch.trim().toLowerCase();
        const filtered = q ? sortedFields.filter((f) => JSON.stringify(f).toLowerCase().includes(q)) : sortedFields;
        const pageRows = filtered.slice(invPage * pageSize, (invPage + 1) * pageSize);
        return (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 font-semibold text-sm">
            Discovered Fields ({filtered.length})
          </div>
          <table className="w-full text-xs text-left">
            <thead className="border-b border-slate-200 dark:border-slate-800 uppercase text-slate-500">
              <tr>
                <SortableTh className="px-4 py-2.5" label="Field Name" sortKey="name" sort={fieldSort} onSort={toggleFieldSort} />
                <SortableTh className="px-4 py-2.5" label="From Form" sortKey="form_name" sort={fieldSort} onSort={toggleFieldSort} />
                <SortableTh className="px-4 py-2.5" label="Type" sortKey="field_type" sort={fieldSort} onSort={toggleFieldSort} />
                <SortableTh className="px-4 py-2.5" label="Added By" sortKey="added_by" sort={fieldSort} onSort={toggleFieldSort} />
                <SortableTh className="px-4 py-2.5" label="Changed By" sortKey="changed_by" sort={fieldSort} onSort={toggleFieldSort} />
                <SortableTh className="px-4 py-2.5" label="Modified" sortKey="modified" sort={fieldSort} onSort={toggleFieldSort} />
              </tr>
            </thead>
            <tbody>
              {pageRows.map((fld, idx) => (
                <tr key={idx} className="border-b border-slate-100 dark:border-slate-800/60">
                  <td className="px-4 py-2.5 font-mono">{String(fld.name || "-")}</td>
                  <td className="px-4 py-2.5 font-medium">{String(fld.form_name || "-")}</td>
                  <td className="px-4 py-2.5">{String(fld.field_type || "-")}</td>
                  <td className="px-4 py-2.5">{String(fld.added_by || "Unknown")}</td>
                  <td className="px-4 py-2.5">{String(fld.changed_by || "Unknown")}</td>
                  <td className="px-4 py-2.5 text-slate-500">{String(fld.modified || "-")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        );
      })()}

      {activeTab === "files" && (() => {
        const q = invSearch.trim().toLowerCase();
        const filtered = q ? sortedFiles.filter((f) => JSON.stringify(f).toLowerCase().includes(q)) : sortedFiles;
        const pageRows = filtered.slice(invPage * pageSize, (invPage + 1) * pageSize);
        return (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 font-semibold text-sm">
            Discovered Files ({filtered.length})
          </div>
          <table className="w-full text-xs text-left">
            <thead className="border-b border-slate-200 dark:border-slate-800 uppercase text-slate-500">
              <tr>
                <SortableTh className="px-4 py-2.5" label="File Name" sortKey="name" sort={fileSort} onSort={toggleFileSort} />
                <SortableTh className="px-4 py-2.5" label="Attached To / Type" sortKey="attached_to" sort={fileSort} onSort={toggleFileSort} />
                <SortableTh className="px-4 py-2.5" label="Size" sortKey="size" sort={fileSort} onSort={toggleFileSort} />
                <SortableTh className="px-4 py-2.5" label="Added By" sortKey="added_by" sort={fileSort} onSort={toggleFileSort} />
                <SortableTh className="px-4 py-2.5" label="Changed By" sortKey="changed_by" sort={fileSort} onSort={toggleFileSort} />
                <SortableTh className="px-4 py-2.5" label="Modified" sortKey="modified" sort={fileSort} onSort={toggleFileSort} />
              </tr>
            </thead>
            <tbody>
              {pageRows.map((fl, idx) => (
                <tr key={idx} className="border-b border-slate-100 dark:border-slate-800/60">
                  <td className="px-4 py-2.5 font-medium">{String(fl.name || "-")}</td>
                  <td className="px-4 py-2.5">{String(fl.attached_to || fl.file_type || "-")}</td>
                  <td className="px-4 py-2.5">{fl.size ? `${fl.size} B` : "-"}</td>
                  <td className="px-4 py-2.5">{String(fl.added_by || "Unknown")}</td>
                  <td className="px-4 py-2.5">{String(fl.changed_by || "Unknown")}</td>
                  <td className="px-4 py-2.5 text-slate-500">{String(fl.modified || "-")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        );
      })()}

      {/* Audit Log Timeline */}
      <div className="vx-table-wrap">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-sm">Audit Log History ({sortedEvents.length})</span>
            <div className="flex flex-wrap items-center gap-1 text-xs">
              {(
                [
                  ["all", "All"],
                  ["suspicious", "Suspicious / Security"],
                  ["failed_logins", "Failed Logins"],
                  ["sensitive_changes", "Sensitive Config / DB"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setLogQuickFilter(key);
                    setLogPage(0);
                  }}
                  className={`rounded px-2 py-0.5 font-medium transition-colors ${
                    logQuickFilter === key
                      ? key === "suspicious" || key === "failed_logins"
                        ? "bg-red-600 text-white"
                        : "bg-indigo-600 text-white"
                      : "border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>
        {sortedEvents.length === 0 ? (
          <div className="vx-card-pad text-sm text-slate-500">
            {events.length === 0
              ? "No audit logs recorded for this system yet. Use the form above to record your first log."
              : "No audit logs match the current suspicious activity filter."}
          </div>
        ) : (
          <table className="w-full text-sm text-left">
            <thead className="border-b border-slate-200 dark:border-slate-800 text-xs uppercase text-slate-500">
              <tr>
                <SortableTh className="px-4 py-2.5" label="When" sortKey="when" sort={logSort} onSort={toggleLogSort} />
                <SortableTh className="px-4 py-2.5" label="Category" sortKey="event_category" sort={logSort} onSort={toggleLogSort} />
                <th className="px-4 py-2.5">Who</th>
                <th className="px-4 py-2.5">Document / Record</th>
                <th className="px-4 py-2.5">Field</th>
                <th className="px-4 py-2.5">Old → New</th>
                <th className="px-4 py-2.5">Details</th>
              </tr>
            </thead>
            <tbody>
              {sortedEvents.slice(logPage * pageSize, (logPage + 1) * pageSize).map((ev) => {
                const suspicious = isSuspiciousEvent(ev);
                const failedLogin = isFailedLoginEvent(ev);
                return (
                <React.Fragment key={ev.id}>
                  <tr className={`border-b border-slate-100 dark:border-slate-800/60 text-xs ${suspicious ? "bg-red-500/5" : ""}`}>
                    <td className="px-4 py-2.5 text-slate-500 whitespace-nowrap tabular-nums">{new Date(ev.occurred_at || ev.observed_at).toLocaleString()}</td>
                    <td className="px-4 py-2.5 font-medium">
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
                    <td className="px-4 py-2.5 max-w-[160px] truncate" title={ev.actor_name || ev.actor_id || "Unknown"}>{ev.actor_name || ev.actor_id || "Unknown"}</td>
                    <td className="px-4 py-2.5 max-w-[180px] truncate" title={`${ev.component_name || "—"}${ev.record_id ? ` / ${ev.record_id}` : ""}`}>
                      {ev.component_name || "—"}
                      {ev.record_id ? ` / ${ev.record_id}` : ""}
                    </td>
                    <td className="px-4 py-2.5 font-mono max-w-[140px] truncate" title={ev.field_name || ev.property_name || "—"}>{ev.field_name || ev.property_name || "—"}</td>
                    <td className="px-4 py-2.5 font-mono max-w-[220px] truncate" title={`${formatAuditValue(ev.old_value, 120)} → ${formatAuditValue(ev.new_value, 120)}`}>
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
                    <td className="px-4 py-2.5">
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
                        <pre className="whitespace-pre-wrap text-slate-700 dark:text-slate-300">{JSON.stringify(ev.metadata, null, 2)}</pre>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
                );
              })}
            </tbody>
          </table>
        )}
        {sortedEvents.length > 0 && (
          <div className="p-3 border-t border-slate-200 dark:border-slate-800">
            <PaginationBar total={sortedEvents.length} page={logPage} pageSize={pageSize} onPageChange={setLogPage} onPageSizeChange={setPageSize} />
          </div>
        )}
      </div>

      {/* Collapsible Advanced Section */}
      {snapshots.length >= 2 && (
        <details className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <summary className="cursor-pointer text-sm font-semibold">Advanced: Compare Configuration Snapshots ({snapshots.length})</summary>
          <form onSubmit={compareSnapshots} className="mt-3 flex flex-wrap gap-2">
            <select value={fromSnap} onChange={(e) => setFromSnap(e.target.value)} className="vx-input h-8 w-auto min-w-[200px] text-xs">
              {snapshots.map((s) => (
                <option key={s.id} value={s.id}>From: {new Date(s.created_at).toLocaleString()}</option>
              ))}
            </select>
            <select value={toSnap} onChange={(e) => setToSnap(e.target.value)} className="vx-input h-8 w-auto min-w-[200px] text-xs">
              {snapshots.map((s) => (
                <option key={s.id} value={s.id}>To: {new Date(s.created_at).toLocaleString()}</option>
              ))}
            </select>
            <button type="submit" className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs text-white hover:bg-indigo-500">
              Compare
            </button>
          </form>
        </details>
      )}
    </div>
  );
}
