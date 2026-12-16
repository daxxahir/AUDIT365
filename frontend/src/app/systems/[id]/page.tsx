"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { AlertTriangle, ShieldAlert } from "lucide-react";
import { PaginationBar } from "@/components/PaginationBar";
import { SortableTh, useTableSort } from "@/components/SortableTable";
import { apiFetch } from "@/services/api";
import {
  isFailedLoginEvent,
  isSuspiciousEvent,
  matchesEventQuickFilter,
  type AnomalyItem,
  type EventQuickFilter,
} from "@/utils/suspicious";

interface SystemDetail {
  id: string;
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
  forms: Array<Record<string, unknown>>;
  fields: Array<Record<string, unknown>>;
  files: Array<Record<string, unknown>>;
}

const EVENT_PRESETS = [
  { label: "Setting / Configuration Changed", category: "Configuration Change", type: "config.changed" },
  { label: "Data / Document Updated", category: "Application Activity", type: "document.updated" },
  { label: "User Login / Access", category: "Authentication and Access", type: "auth.access" },
  { label: "Database Change", category: "Database Activity", type: "db.changed" },
  { label: "API / Integration Event", category: "API and Integration", type: "api.event" },
  { label: "Security Alert", category: "Security Events", type: "security.alert" },
];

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
  const [system, setSystem] = useState<SystemDetail | null>(null);
  const [snapshots, setSnapshots] = useState<SnapshotItem[]>([]);
  const [events, setEvents] = useState<EventItem[]>([]);
  const [integrity, setIntegrity] = useState<IntegrityResult | null>(null);
  const [anomalies, setAnomalies] = useState<AnomalyItem[]>([]);
  const [logQuickFilter, setLogQuickFilter] = useState<EventQuickFilter>("all");
  const [relatedEventIdsFilter, setRelatedEventIdsFilter] = useState<string[] | null>(null);
  const [inventory, setInventory] = useState<InventorySummary>({ limitations: [], forms: [], fields: [], files: [] });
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

  // Simple Log Form
  const [presetIdx, setPresetIdx] = useState(0);
  const [who, setWho] = useState("");
  const [whatAffected, setWhatAffected] = useState("");
  const [fieldChanged, setFieldChanged] = useState("");
  const [beforeVal, setBeforeVal] = useState("");
  const [afterVal, setAfterVal] = useState("");

  // Advanced snapshot compare
  const [fromSnap, setFromSnap] = useState("");
  const [toSnap, setToSnap] = useState("");

  const load = useCallback(async () => {
    setError(null);
    try {
      const [sys, snaps, evs, inv, anoms] = await Promise.all([
        apiFetch<SystemDetail>(`/systems/${systemId}`),
        apiFetch<SnapshotItem[]>(`/snapshots/${systemId}`),
        apiFetch<EventItem[]>(`/events?system_id=${systemId}`),
        apiFetch<InventorySummary>(`/systems/${systemId}/inventory-summary`),
        apiFetch<AnomalyItem[]>(`/anomalies?system_id=${systemId}`).catch(() => [] as AnomalyItem[]),
      ]);
      setSystem(sys);
      setSnapshots(snaps);
      setEvents(evs);
      setInventory(inv);
      setAnomalies(anoms);
      if (snaps.length >= 2 && !fromSnap && !toSnap) {
        setToSnap(snaps[0].id);
        setFromSnap(snaps[1].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load system audit page");
    }
  }, [systemId, fromSnap, toSnap]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => {
      void load();
    }, 15000);
    return () => window.clearInterval(timer);
  }, [load]);

  async function recordSimpleLog(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    const preset = EVENT_PRESETS[presetIdx];
    try {
      await apiFetch("/events/ingest", {
        method: "POST",
        body: JSON.stringify({
          system_id: systemId,
          events: [
            {
              event_type: preset.type,
              event_category: preset.category,
              event_source: "auditor_entry",
              actor_id: who.trim() || null,
              actor_name: who.trim() || null,
              component_name: whatAffected.trim(),
              property_name: fieldChanged.trim() || null,
              old_value: beforeVal.trim() || null,
              new_value: afterVal.trim() || null,
            },
          ],
        }),
      });
      setWho("");
      setWhatAffected("");
      setFieldChanged("");
      setBeforeVal("");
      setAfterVal("");
      setMessage("Audit log saved.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save audit log");
    }
  }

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
      const res = await apiFetch<{ forms_count: number; fields_count: number; files_count: number }>(
        `/systems/${systemId}/discover-inventory`,
        { method: "POST" }
      );
      setMessage(`Discovered ${res.forms_count} form(s), ${res.fields_count} field(s), and ${res.files_count} file(s).`);
      await load();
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
    <div className="space-y-6 max-w-5xl">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <Link href="/systems" className="text-xs text-indigo-400 hover:underline">
            &larr; Back to Connected Systems
          </Link>
          <h1 className="text-2xl font-bold mt-1">{system ? `${system.name} — Audit Logs` : "System Audit Logs"}</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={syncing}
            onClick={() => void syncLiveLogs()}
            className="rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
          >
            {syncing ? "Syncing..." : "Sync Live Logs"}
          </button>
          <button
            type="button"
            disabled={discovering}
            onClick={() => void discoverInventory()}
            className="rounded-lg bg-violet-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-violet-500 disabled:opacity-50"
          >
            {discovering ? "Discovering..." : "Discover Forms, Fields & Files"}
          </button>
          <button type="button" onClick={() => void verifyLogs()} className="rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-emerald-500">
            Verify Log Integrity
          </button>
          <button type="button" onClick={() => void checkSuspicious()} className="rounded-lg bg-amber-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-amber-500">
            Check Suspicious Activity
          </button>
        </div>
      </div>

      {error && <div className="rounded-lg border border-red-300 bg-red-50 dark:bg-red-950/40 p-3 text-sm text-red-700 dark:text-red-300">{error}</div>}
      {message && <div className="rounded-lg border border-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 p-3 text-sm text-emerald-700 dark:text-emerald-300">{message}</div>}
      {integrity && (
        <div className={`rounded-lg border p-3 text-sm ${integrity.valid ? "border-emerald-400/50 bg-emerald-500/10 text-emerald-300" : "border-red-400/50 bg-red-500/10 text-red-300"}`}>
          {integrity.valid
            ? `All ${integrity.checked} audit log(s) are verified and untampered.`
            : `Warning: Tampering detected after checking ${integrity.checked} log(s).`}
        </div>
      )}

      {anomalies.length > 0 && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-semibold text-sm text-amber-300">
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
                className="rounded border border-amber-400/40 px-2.5 py-1 text-xs text-amber-200 hover:bg-amber-500/20"
              >
                Clear Related Events Filter
              </button>
            )}
          </div>
          <div className="space-y-2">
            {anomalies.map((a) => (
              <div key={a.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/20 bg-slate-950/50 px-3 py-2.5 text-xs">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded bg-red-500/20 text-red-300 px-1.5 py-0.5 uppercase font-mono text-[10px]">
                      {a.risk_level}
                    </span>
                    <span className="font-mono font-semibold">{a.rule_code}</span>
                    <span className="rounded border border-slate-700 px-1.5 py-0.5 capitalize text-[10px] text-slate-300">
                      {a.feedback_status.replace("_", " ")}
                    </span>
                    <span className="text-slate-400">
                      {a.related_event_ids.length} event(s)
                    </span>
                  </div>
                  <div className="text-slate-300">{a.explanation}</div>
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
                      className="rounded border border-indigo-500/40 px-2 py-1 text-indigo-300 hover:bg-indigo-500/10"
                    >
                      Filter Related Events
                    </button>
                  )}
                  {a.feedback_status !== "confirmed_suspicious" && (
                    <button
                      type="button"
                      onClick={() => void reviewAnomaly(a.id, "confirmed_suspicious")}
                      className="rounded border border-red-500/40 px-2 py-1 text-red-300 hover:bg-red-500/10"
                    >
                      Confirm Suspicious
                    </button>
                  )}
                  {a.feedback_status !== "false_positive" && (
                    <button
                      type="button"
                      onClick={() => void reviewAnomaly(a.id, "false_positive")}
                      className="rounded border border-slate-600 px-2 py-1 text-slate-300 hover:bg-slate-800"
                    >
                      False Positive
                    </button>
                  )}
                  {a.feedback_status !== "resolved" && (
                    <button
                      type="button"
                      onClick={() => void reviewAnomaly(a.id, "resolved")}
                      className="rounded border border-emerald-500/40 px-2 py-1 text-emerald-300 hover:bg-emerald-500/10"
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
      <div className="grid gap-3 sm:grid-cols-4">
        <button type="button" onClick={() => { setActiveTab("logs"); setInvPage(0); }} className={`text-left rounded-xl border p-4 ${activeTab === "logs" ? "border-indigo-500 bg-indigo-500/10" : "border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"}`}>
          <div className="text-xs uppercase text-slate-500">Audit Logs</div>
          <div className="text-2xl font-bold mt-1">{events.length}</div>
        </button>
        <button type="button" onClick={() => { setActiveTab("forms"); setInvPage(0); }} className={`text-left rounded-xl border p-4 ${activeTab === "forms" ? "border-indigo-500 bg-indigo-500/10" : "border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"}`}>
          <div className="text-xs uppercase text-slate-500">Forms</div>
          <div className="text-2xl font-bold mt-1">{inventory.forms.length}</div>
        </button>
        <button type="button" onClick={() => { setActiveTab("fields"); setInvPage(0); }} className={`text-left rounded-xl border p-4 ${activeTab === "fields" ? "border-indigo-500 bg-indigo-500/10" : "border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"}`}>
          <div className="text-xs uppercase text-slate-500">Fields</div>
          <div className="text-2xl font-bold mt-1">{inventory.fields.length}</div>
        </button>
        <button type="button" onClick={() => { setActiveTab("files"); setInvPage(0); }} className={`text-left rounded-xl border p-4 ${activeTab === "files" ? "border-indigo-500 bg-indigo-500/10" : "border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"}`}>
          <div className="text-xs uppercase text-slate-500">Files</div>
          <div className="text-2xl font-bold mt-1">{inventory.files.length}</div>
        </button>
      </div>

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

      {/* Simple Plain-English Log Entry */}
      <form onSubmit={recordSimpleLog} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div>
          <h2 className="font-semibold">Record an Audit Log</h2>
          <p className="text-xs text-slate-500">Log any change, login, or activity observed on this client system.</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <label className="block text-xs text-slate-500 mb-1">What happened?</label>
            <select
              value={presetIdx}
              onChange={(e) => setPresetIdx(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm"
            >
              {EVENT_PRESETS.map((p, idx) => (
                <option key={p.label} value={idx}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">Who did it? (optional)</label>
            <input
              value={who}
              onChange={(e) => setWho(e.target.value)}
              placeholder="e.g. rahul@soleos.com"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">What was affected?</label>
            <input
              required
              value={whatAffected}
              onChange={(e) => setWhatAffected(e.target.value)}
              placeholder="e.g. Sales Invoice, User Role"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm"
            />
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <label className="block text-xs text-slate-500 mb-1">Field / Setting (optional)</label>
            <input
              value={fieldChanged}
              onChange={(e) => setFieldChanged(e.target.value)}
              placeholder="e.g. Discount Limit"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">Old Value (optional)</label>
            <input
              value={beforeVal}
              onChange={(e) => setBeforeVal(e.target.value)}
              placeholder="e.g. 10%"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">New Value (optional)</label>
            <input
              value={afterVal}
              onChange={(e) => setAfterVal(e.target.value)}
              placeholder="e.g. 25%"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm"
            />
          </div>
        </div>
        <button type="submit" className="rounded-lg bg-indigo-600 px-5 py-2 text-sm font-medium text-white hover:bg-indigo-500">
          Save Audit Log
        </button>
      </form>

      {/* Audit Log Timeline */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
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
                      : "border border-slate-300 dark:border-slate-700 text-slate-500 hover:text-slate-200"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <PaginationBar total={sortedEvents.length} page={logPage} pageSize={pageSize} onPageChange={setLogPage} onPageSizeChange={setPageSize} />
        </div>
        {sortedEvents.length === 0 ? (
          <div className="p-6 text-sm text-slate-500">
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
                    <td className="px-4 py-2.5 text-slate-500">{new Date(ev.occurred_at || ev.observed_at).toLocaleString()}</td>
                    <td className="px-4 py-2.5 font-medium">
                      <div className="flex items-center gap-1.5">
                        <span>{ev.event_category}</span>
                        {suspicious && (
                          <span className="inline-flex items-center gap-0.5 rounded bg-red-500/15 text-red-400 px-1.5 py-0.5 text-[10px] font-medium">
                            <AlertTriangle className="h-2.5 w-2.5" />
                            {failedLogin ? "Failed Login" : "Review"}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-2.5">{ev.actor_name || ev.actor_id || "Unknown"}</td>
                    <td className="px-4 py-2.5">
                      {ev.component_name || "-"}
                      {ev.record_id ? ` / ${ev.record_id}` : ""}
                    </td>
                    <td className="px-4 py-2.5 font-mono">{ev.field_name || ev.property_name || "-"}</td>
                    <td className="px-4 py-2.5">
                      {ev.old_value !== null || ev.new_value !== null
                        ? `${typeof ev.old_value === "object" ? JSON.stringify(ev.old_value) : String(ev.old_value ?? "-")} → ${typeof ev.new_value === "object" ? JSON.stringify(ev.new_value) : String(ev.new_value ?? "-")}`
                        : "-"}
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
                        <pre className="whitespace-pre-wrap text-slate-400">{JSON.stringify(ev.metadata, null, 2)}</pre>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Collapsible Advanced Section */}
      {snapshots.length >= 2 && (
        <details className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <summary className="cursor-pointer text-sm font-semibold">Advanced: Compare Configuration Snapshots ({snapshots.length})</summary>
          <form onSubmit={compareSnapshots} className="mt-3 flex flex-wrap gap-2">
            <select value={fromSnap} onChange={(e) => setFromSnap(e.target.value)} className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs">
              {snapshots.map((s) => (
                <option key={s.id} value={s.id}>From: {new Date(s.created_at).toLocaleString()}</option>
              ))}
            </select>
            <select value={toSnap} onChange={(e) => setToSnap(e.target.value)} className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs">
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
