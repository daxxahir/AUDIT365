"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Activity,
  AlertCircle,
  Building2,
  CheckCircle2,
  ExternalLink,
  FileSpreadsheet,
  FilterX,
  Layers,
  Loader2,
  LogIn,
  RefreshCw,
} from "lucide-react";
import { CategoryDonutChart, HorizontalBarChart, type ChartDatum } from "@/components/AuditCharts";
import { apiFetch, fetchPlatformHealth, getStoredTokens, type HealthResponse } from "@/services/api";
import { formatAuditValue } from "@/utils/format";

interface ClientItem {
  id: string;
  client_code: string;
  company_name: string;
  industry: string | null;
  status: string;
  risk_classification: string;
}

interface SystemItem {
  id: string;
  client_id: string;
  name: string;
  system_type: string;
  hosting_model: string;
  status: string;
}

interface AuditEventItem {
  id: string;
  client_id: string;
  engagement_id: string;
  system_id: string;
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
}

type PlatformCategory = "ERPNext" | "Website" | "Database" | "Security" | "Other";

const PLATFORM_CATEGORY_COLORS: Record<PlatformCategory, string> = {
  ERPNext: "#145785",
  Website: "#117a8b",
  Database: "#0f2c42",
  Security: "#d97706",
  Other: "#456171",
};

function classifyPlatformCategory(ev: AuditEventItem, system?: SystemItem): PlatformCategory {
  const sysType = (system?.system_type || "").toLowerCase();
  const source = (ev.event_source || "").toLowerCase();
  const compType = (ev.component_type || "").toLowerCase();
  const evCat = (ev.event_category || "").toLowerCase();
  const evType = (ev.event_type || "").toLowerCase();

  if (
    sysType.includes("erp") ||
    sysType.includes("frappe") ||
    source.includes("frappe") ||
    source.includes("erp") ||
    compType.includes("doctype")
  ) {
    return "ERPNext";
  }

  if (
    sysType.includes("web") ||
    sysType.includes("site") ||
    sysType.includes("cms") ||
    sysType.includes("portal") ||
    source.includes("web") ||
    source.includes("site") ||
    source.includes("http") ||
    compType.includes("page") ||
    compType.includes("form")
  ) {
    return "Website";
  }

  if (
    sysType.includes("db") ||
    sysType.includes("database") ||
    sysType.includes("maria") ||
    sysType.includes("mysql") ||
    sysType.includes("postgres") ||
    evCat.includes("database") ||
    source.includes("binlog") ||
    source.includes("cdc")
  ) {
    return "Database";
  }

  if (
    sysType.includes("auth") ||
    sysType.includes("security") ||
    evCat.includes("authentication") ||
    evCat.includes("security") ||
    evType.startsWith("auth.")
  ) {
    return "Security";
  }

  return "Other";
}

function getFieldKey(ev: AuditEventItem): string {
  return ev.field_name?.trim() || ev.property_name?.trim() || "(Record-level / No field)";
}

function formatCompactValue(val: unknown): string {
  return formatAuditValue(val, 40);
}

export default function DashboardPage() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [hasToken, setHasToken] = useState(false);
  const [clients, setClients] = useState<ClientItem[]>([]);
  const [systems, setSystems] = useState<SystemItem[]>([]);
  const [events, setEvents] = useState<AuditEventItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Interactive drill-down filters
  const [selectedClientId, setSelectedClientId] = useState<string | null>(null);
  const [selectedPlatformCat, setSelectedPlatformCat] = useState<string | null>(null);
  const [selectedEventCat, setSelectedEventCat] = useState<string | null>(null);
  const [selectedField, setSelectedField] = useState<string | null>(null);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError(null);
    const tokenPresent = Boolean(getStoredTokens().access);
    setHasToken(tokenPresent);

    try {
      const healthData = await fetchPlatformHealth().catch(() => null);
      setHealth(healthData);

      if (tokenPresent) {
        const [clientRows, systemRows, eventRows] = await Promise.all([
          apiFetch<ClientItem[]>("/clients"),
          apiFetch<SystemItem[]>("/systems"),
          apiFetch<AuditEventItem[]>("/events"),
        ]);
        setClients(clientRows);
        setSystems(systemRows);
        setEvents(eventRows);
      } else {
        setClients([]);
        setSystems([]);
        setEvents([]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load dashboard data");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDashboard();
    const onAuthChange = () => {
      void loadDashboard();
    };
    window.addEventListener("veridox-auth-changed", onAuthChange);
    return () => window.removeEventListener("veridox-auth-changed", onAuthChange);
  }, [loadDashboard]);

  const clientMap = useMemo(() => new Map(clients.map((c) => [c.id, c])), [clients]);
  const systemMap = useMemo(() => new Map(systems.map((s) => [s.id, s])), [systems]);

  // Enrich events with derived platform category and form field key
  const enrichedEvents = useMemo(
    () =>
      events.map((ev) => ({
        ...ev,
        platformCategory: classifyPlatformCategory(ev, systemMap.get(ev.system_id)),
        fieldKey: getFieldKey(ev),
      })),
    [events, systemMap],
  );

  // 1. Client-wise audit log counts (respects category/field if selected, or shows all clients)
  const clientChartData: ChartDatum[] = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of clients) counts.set(c.id, 0);
    for (const ev of enrichedEvents) {
      if (selectedPlatformCat && ev.platformCategory !== selectedPlatformCat) continue;
      if (selectedEventCat && ev.event_category !== selectedEventCat) continue;
      if (selectedField && ev.fieldKey !== selectedField) continue;
      counts.set(ev.client_id, (counts.get(ev.client_id) || 0) + 1);
    }
    return Array.from(counts.entries())
      .map(([clientId, count]) => {
        const c = clientMap.get(clientId);
        return {
          key: clientId,
          label: c ? c.company_name : clientId.slice(0, 8),
          sublabel: c?.client_code,
          count,
        };
      })
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  }, [clients, clientMap, enrichedEvents, selectedPlatformCat, selectedEventCat, selectedField]);

  // Events scoped to selected client
  const clientScopedEvents = useMemo(
    () =>
      selectedClientId
        ? enrichedEvents.filter((ev) => ev.client_id === selectedClientId)
        : enrichedEvents,
    [enrichedEvents, selectedClientId],
  );

  // 2. Platform Category breakdown (ERPNext, Website, Database, Security, Other)
  const platformCategoryData: ChartDatum[] = useMemo(() => {
    const counts = new Map<PlatformCategory, number>();
    for (const ev of clientScopedEvents) {
      if (selectedEventCat && ev.event_category !== selectedEventCat) continue;
      if (selectedField && ev.fieldKey !== selectedField) continue;
      counts.set(ev.platformCategory, (counts.get(ev.platformCategory) || 0) + 1);
    }
    return Array.from(counts.entries())
      .map(([cat, count]) => ({
        key: cat,
        label: cat,
        count,
        color: PLATFORM_CATEGORY_COLORS[cat],
      }))
      .sort((a, b) => b.count - a.count);
  }, [clientScopedEvents, selectedEventCat, selectedField]);

  // 3. Raw Event Category breakdown
  const eventCategoryData: ChartDatum[] = useMemo(() => {
    const counts = new Map<string, number>();
    for (const ev of clientScopedEvents) {
      if (selectedPlatformCat && ev.platformCategory !== selectedPlatformCat) continue;
      if (selectedField && ev.fieldKey !== selectedField) continue;
      counts.set(ev.event_category, (counts.get(ev.event_category) || 0) + 1);
    }
    return Array.from(counts.entries())
      .map(([cat, count]) => ({
        key: cat,
        label: cat,
        count,
      }))
      .sort((a, b) => b.count - a.count);
  }, [clientScopedEvents, selectedPlatformCat, selectedField]);

  // 4. Form Field breakdown (filtered by selected client + selected categories)
  const formFieldData: ChartDatum[] = useMemo(() => {
    const counts = new Map<string, { count: number; components: Set<string> }>();
    for (const ev of clientScopedEvents) {
      if (selectedPlatformCat && ev.platformCategory !== selectedPlatformCat) continue;
      if (selectedEventCat && ev.event_category !== selectedEventCat) continue;
      const entry = counts.get(ev.fieldKey) || { count: 0, components: new Set<string>() };
      entry.count += 1;
      if (ev.component_name) entry.components.add(ev.component_name);
      counts.set(ev.fieldKey, entry);
    }
    return Array.from(counts.entries())
      .map(([field, info]) => ({
        key: field,
        label: field,
        sublabel: info.components.size > 0 ? Array.from(info.components).slice(0, 2).join(", ") : undefined,
        count: info.count,
      }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  }, [clientScopedEvents, selectedPlatformCat, selectedEventCat]);

  // 5. Final filtered events list for drill-down table
  const filteredEvents = useMemo(
    () =>
      clientScopedEvents.filter((ev) => {
        if (selectedPlatformCat && ev.platformCategory !== selectedPlatformCat) return false;
        if (selectedEventCat && ev.event_category !== selectedEventCat) return false;
        if (selectedField && ev.fieldKey !== selectedField) return false;
        return true;
      }),
    [clientScopedEvents, selectedPlatformCat, selectedEventCat, selectedField],
  );

  const hasAnyFilter = Boolean(
    selectedClientId || selectedPlatformCat || selectedEventCat || selectedField,
  );

  function clearAllFilters() {
    setSelectedClientId(null);
    setSelectedPlatformCat(null);
    setSelectedEventCat(null);
    setSelectedField(null);
  }

  const eventsHref = useMemo(() => {
    const params = new URLSearchParams();
    if (selectedClientId) params.set("client_id", selectedClientId);
    if (selectedEventCat) params.set("category", selectedEventCat);
    if (selectedField && selectedField !== "(Record-level / No field)") {
      params.set("field", selectedField);
    }
    const qs = params.toString();
    return qs ? `/events?${qs}` : "/events";
  }, [selectedClientId, selectedEventCat, selectedField]);

  const selectedClientName = selectedClientId
    ? clientMap.get(selectedClientId)?.company_name || "Selected Client"
    : "All Clients";

  return (
    <div className="space-y-6 max-w-7xl">
      {/* Header + Compact Health Strip */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Client Audit Log Dashboard</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Click any client, category (ERPNext, Website, Database, Other), or form field bar to drill down.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {health && (
            <div className="inline-flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2 text-xs">
              <CheckCircle2 className="h-4 w-4 text-emerald-500" />
              <span className="font-medium capitalize">{health.status}</span>
              <span className="text-slate-400">
                DB: {health.checks.database} · Redis: {health.checks.redis}
              </span>
            </div>
          )}
          {hasAnyFilter && (
            <button
              type="button"
              onClick={clearAllFilters}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <FilterX className="h-3.5 w-3.5" />
              Reset Filters
            </button>
          )}
          <button
            type="button"
            onClick={() => void loadDashboard()}
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-indigo-500"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
        </div>
      </div>

      {loading && (
        <div className="flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 text-sm">
          <Loader2 className="h-4 w-4 animate-spin text-indigo-500" />
          <span>Loading client audit log analytics...</span>
        </div>
      )}

      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/40 p-4 text-sm text-red-700 dark:text-red-300">
          <AlertCircle className="h-5 w-5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {!loading && !hasToken && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold">Sign in to view Client Audit Analytics</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Sign in with your VERIDOX account to explore client-wise audit log counts, category breakdowns, and form field graphs.
            </p>
          </div>
          <Link
            href="/login"
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500"
          >
            <LogIn className="h-4 w-4" />
            Sign In
          </Link>
        </div>
      )}

      {!loading && hasToken && (
        <>
          {/* Summary KPI Cards */}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              <div className="flex items-center justify-between text-xs text-slate-500 uppercase tracking-wider">
                <span>Clients</span>
                <Building2 className="h-4 w-4 text-indigo-500" />
              </div>
              <div className="mt-2 text-2xl font-bold tabular-nums">{clients.length}</div>
              <div className="mt-1 text-xs text-slate-500 truncate">
                Scope: <span className="font-medium text-slate-700 dark:text-slate-300">{selectedClientName}</span>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              <div className="flex items-center justify-between text-xs text-slate-500 uppercase tracking-wider">
                <span>Matching Audit Logs</span>
                <Activity className="h-4 w-4 text-cyan-500" />
              </div>
              <div className="mt-2 text-2xl font-bold tabular-nums">{filteredEvents.length.toLocaleString()}</div>
              <div className="mt-1 text-xs text-slate-500">
                of {events.length.toLocaleString()} total events
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              <div className="flex items-center justify-between text-xs text-slate-500 uppercase tracking-wider">
                <span>Form Fields Tracked</span>
                <FileSpreadsheet className="h-4 w-4 text-emerald-500" />
              </div>
              <div className="mt-2 text-2xl font-bold tabular-nums">{formFieldData.length}</div>
              <div className="mt-1 text-xs text-slate-500 truncate">
                {selectedField ? `Filtered: ${selectedField}` : "Click any field bar below"}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              <div className="flex items-center justify-between text-xs text-slate-500 uppercase tracking-wider">
                <span>Categories</span>
                <Layers className="h-4 w-4 text-amber-500" />
              </div>
              <div className="mt-2 text-2xl font-bold tabular-nums">{platformCategoryData.length}</div>
              <div className="mt-1 text-xs text-slate-500 truncate">
                {selectedPlatformCat ? `Active: ${selectedPlatformCat}` : "ERPNext, Website, DB, Other"}
              </div>
            </div>
          </div>

          {/* Clickable Client Quick Pills */}
          {clients.length > 0 && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-slate-500 px-1">Client Filter:</span>
              <button
                type="button"
                onClick={() => setSelectedClientId(null)}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                  selectedClientId === null
                    ? "bg-indigo-600 text-white"
                    : "border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                }`}
              >
                All Clients ({events.length})
              </button>
              {clientChartData.map((c) => {
                const active = selectedClientId === c.key;
                return (
                  <button
                    key={c.key}
                    type="button"
                    onClick={() => setSelectedClientId(active ? null : c.key)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                      active
                        ? "bg-indigo-600 text-white"
                        : "border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                    }`}
                  >
                    {c.label} <span className="opacity-75">({c.count})</span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Row 1: Client-wise Count Graph + Platform Category Donut */}
          <div className="grid gap-6 lg:grid-cols-2">
            <HorizontalBarChart
              title="Audit Log Count by Client"
              subtitle="Click a client bar to filter categories and form fields"
              data={clientChartData}
              selectedKey={selectedClientId}
              onSelect={setSelectedClientId}
              emptyMessage="No clients found. Add a client under Clients."
            />

            <CategoryDonutChart
              title={`Category Breakdown (${selectedClientName})`}
              subtitle="Click ERPNext, Website, Database, Security, or Other to filter"
              data={platformCategoryData}
              selectedKey={selectedPlatformCat}
              onSelect={setSelectedPlatformCat}
              emptyMessage="No audit logs match the current client filter."
            />
          </div>

          {/* Row 2: Form Field Graph + Event Category Graph */}
          <div className="grid gap-6 lg:grid-cols-2">
            <HorizontalBarChart
              title={`Form Field Audit Log Count${selectedPlatformCat ? ` · ${selectedPlatformCat}` : ""}`}
              subtitle="Count of audit logs per form field / property (click a bar to filter logs)"
              data={formFieldData}
              selectedKey={selectedField}
              onSelect={setSelectedField}
              emptyMessage="No form field changes recorded for this selection."
              maxItems={15}
            />

            <HorizontalBarChart
              title={`Event Category Breakdown (${selectedClientName})`}
              subtitle="Audit event categories (Configuration Change, Database Activity, Auth, etc.)"
              data={eventCategoryData}
              selectedKey={selectedEventCat}
              onSelect={setSelectedEventCat}
              emptyMessage="No event categories recorded for this selection."
              maxItems={12}
            />
          </div>

          {/* Row 3: Interactive Drill-down Audit Logs Table */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h2 className="text-base font-semibold">
                  Filtered Audit Logs ({filteredEvents.length.toLocaleString()})
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Showing latest {Math.min(filteredEvents.length, 25)} matching events
                  {selectedClientId ? ` · Client: ${selectedClientName}` : ""}
                  {selectedPlatformCat ? ` · Category: ${selectedPlatformCat}` : ""}
                  {selectedField ? ` · Field: ${selectedField}` : ""}
                </p>
              </div>
              <Link
                href={eventsHref}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <span>Open in Audit Events</span>
                <ExternalLink className="h-3.5 w-3.5" />
              </Link>
            </div>

            {filteredEvents.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No audit logs match the selected filters.
              </div>
            ) : (
              <div className="overflow-x-auto w-full">
                <table className="w-full text-xs text-left">
                  <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 uppercase text-slate-500">
                    <tr>
                      <th className="px-4 py-3 whitespace-nowrap">Client</th>
                      <th className="px-4 py-3 whitespace-nowrap">Category</th>
                      <th className="px-4 py-3 whitespace-nowrap">Form Field</th>
                      <th className="px-4 py-3 whitespace-nowrap">Component / Record</th>
                      <th className="px-4 py-3 whitespace-nowrap">Change (Old → New)</th>
                      <th className="px-4 py-3 whitespace-nowrap">Actor</th>
                      <th className="px-4 py-3 whitespace-nowrap">When</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredEvents.slice(0, 25).map((ev) => {
                      const client = clientMap.get(ev.client_id);
                      const sys = systemMap.get(ev.system_id);
                      const oldText = formatCompactValue(ev.old_value);
                      const newText = formatCompactValue(ev.new_value);
                      const actorText = ev.actor_name || ev.actor_id || "—";
                      return (
                        <tr
                          key={ev.id}
                          className="border-b border-slate-100 dark:border-slate-800/60 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                        >
                          <td className="px-4 py-2.5 font-medium max-w-[140px] truncate">
                            {client ? (
                              <Link href={`/clients/${client.id}`} className="text-indigo-600 dark:text-indigo-400 hover:underline" title={client.company_name}>
                                {client.company_name}
                              </Link>
                            ) : (
                              ev.client_id.slice(0, 8)
                            )}
                          </td>
                          <td className="px-4 py-2.5 whitespace-nowrap">
                            <span className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200">
                              <span
                                className="h-2 w-2 rounded-full shrink-0"
                                style={{ backgroundColor: PLATFORM_CATEGORY_COLORS[ev.platformCategory] }}
                              />
                              {ev.platformCategory}
                            </span>
                            <div className="text-[11px] text-slate-500 mt-0.5">{ev.event_category}</div>
                          </td>
                          <td className="px-4 py-2.5 font-mono text-[11px] max-w-[150px] truncate">
                            <button
                              type="button"
                              onClick={() =>
                                setSelectedField(selectedField === ev.fieldKey ? null : ev.fieldKey)
                              }
                              title={ev.fieldKey}
                              className="text-indigo-600 dark:text-indigo-400 hover:underline text-left truncate max-w-full"
                            >
                              {ev.fieldKey}
                            </button>
                          </td>
                          <td className="px-4 py-2.5 max-w-[160px]">
                            <div className="truncate" title={ev.component_name || sys?.name || "—"}>{ev.component_name || sys?.name || "—"}</div>
                            {ev.record_id && (
                              <div className="text-[11px] text-slate-500 font-mono truncate" title={ev.record_id}>{ev.record_id}</div>
                            )}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-[11px] max-w-[220px] truncate" title={`${oldText} → ${newText}`}>
                            <span className="text-slate-500">{oldText}</span>
                            <span className="mx-1 text-slate-400">→</span>
                            <span className="text-emerald-700 dark:text-emerald-400 font-medium">{newText}</span>
                          </td>
                          <td className="px-4 py-2.5 max-w-[150px] truncate" title={actorText}>{actorText}</td>
                          <td className="px-4 py-2.5 text-slate-500 whitespace-nowrap tabular-nums">
                            {new Date(ev.occurred_at || ev.observed_at).toLocaleString()}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
