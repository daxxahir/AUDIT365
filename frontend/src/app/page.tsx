"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  Building2,
  CheckCircle2,
  FileSpreadsheet,
  FilterX,
  Layers,
  RefreshCw,
} from "lucide-react";
import { AlertBanner } from "@/components/AlertBanner";
import { CategoryDonutChart, HorizontalBarChart, type ChartDatum } from "@/components/AuditCharts";
import { useAuth } from "@/contexts/AuthContext";
import { useClientWorkspace } from "@/contexts/ClientContext";
import { apiFetch, fetchPlatformHealth, type HealthResponse } from "@/services/api";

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

function DashboardSkeleton() {
  return (
    <div className="space-y-6 animate-pulse" aria-busy="true" aria-label="Loading dashboard analytics">
      <div className="grid gap-4 grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((idx) => (
          <div key={idx} className="vx-card p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="h-3 w-20 rounded bg-slate-200 dark:bg-slate-800" />
              <div className="h-7 w-7 rounded-lg bg-slate-200 dark:bg-slate-800" />
            </div>
            <div className="h-7 w-16 rounded bg-slate-200 dark:bg-slate-800" />
            <div className="h-3 w-28 rounded bg-slate-100 dark:bg-slate-800/70" />
          </div>
        ))}
      </div>
      <div className="vx-card h-12 w-full bg-slate-50 dark:bg-slate-900/50" />
      <div className="grid gap-6 lg:grid-cols-2">
        {[0, 1, 2, 3].map((idx) => (
          <div key={idx} className="vx-card p-5 space-y-4">
            <div className="space-y-1.5">
              <div className="h-4 w-48 rounded bg-slate-200 dark:bg-slate-800" />
              <div className="h-3 w-64 rounded bg-slate-100 dark:bg-slate-800/70" />
            </div>
            <div className="space-y-3 pt-2">
              {[80, 62, 48, 35].map((w) => (
                <div key={w} className="space-y-1.5">
                  <div className="flex justify-between">
                    <div className="h-3 w-32 rounded bg-slate-100 dark:bg-slate-800/70" />
                    <div className="h-3 w-12 rounded bg-slate-100 dark:bg-slate-800/70" />
                  </div>
                  <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800">
                    <div className="h-2 rounded-full bg-slate-200 dark:bg-slate-700" style={{ width: `${w}%` }} />
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function DashboardPage() {
  const { user, authVersion } = useAuth();
  const { activeClientId, activeClient, isAllClients, workspaceVersion } = useClientWorkspace();
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [clients, setClients] = useState<ClientItem[]>([]);
  const [systems, setSystems] = useState<SystemItem[]>([]);
  const [events, setEvents] = useState<AuditEventItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const reqIdRef = useRef(0);

  // Interactive drill-down filters
  const [selectedClientId, setSelectedClientId] = useState<string | null>(null);
  const [selectedPlatformCat, setSelectedPlatformCat] = useState<string | null>(null);
  const [selectedEventCat, setSelectedEventCat] = useState<string | null>(null);
  const [selectedField, setSelectedField] = useState<string | null>(null);

  const loadDashboard = useCallback(async () => {
    if (!user) {
      setClients([]);
      setSystems([]);
      setEvents([]);
      setLoading(false);
      return;
    }
    const reqId = ++reqIdRef.current;
    setLoading(true);
    setError(null);

    try {
      const qs = !isAllClients ? `?client_id=${encodeURIComponent(activeClientId)}` : "";
      const [healthData, clientRows, systemRows, eventRows] = await Promise.all([
        fetchPlatformHealth().catch(() => null),
        apiFetch<ClientItem[]>("/clients"),
        apiFetch<SystemItem[]>(`/systems${qs}`),
        apiFetch<AuditEventItem[]>(`/events${qs}`),
      ]);
      if (reqId !== reqIdRef.current) return;
      setHealth(healthData);
      setClients(isAllClients ? clientRows : clientRows.filter((c) => c.id === activeClientId));
      setSystems(isAllClients ? systemRows : systemRows.filter((s) => s.client_id === activeClientId));
      setEvents(isAllClients ? eventRows : eventRows.filter((e) => e.client_id === activeClientId));
      setSelectedClientId(isAllClients ? null : activeClientId);
    } catch (err) {
      if (reqId !== reqIdRef.current) return;
      setError(err instanceof Error ? err.message : "Failed to load dashboard data");
    } finally {
      if (reqId === reqIdRef.current) setLoading(false);
    }
  }, [user, activeClientId, isAllClients]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard, authVersion, workspaceVersion]);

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
    <div className="space-y-6">
      {/* Header + Compact Health Strip */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="vx-page-title">
            {activeClient ? `${activeClient.company_name} Dashboard` : "Client Audit Log Dashboard"}
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-0.5">
            Click any client, category (ERPNext, Website, Database, Other), or form field bar to drill down.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {health && (
            <div className="vx-card inline-flex items-center gap-2 px-3 py-2 text-xs">
              <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              <span className="font-semibold capitalize text-slate-800 dark:text-slate-100">{health.status}</span>
              <span className="text-slate-500 dark:text-slate-400 tabular-nums">
                DB: {health.checks.database} · Redis: {health.checks.redis}
              </span>
            </div>
          )}
          {hasAnyFilter && (
            <button
              type="button"
              onClick={clearAllFilters}
              className="vx-btn-secondary py-2"
            >
              <FilterX className="h-3.5 w-3.5" />
              Reset Filters
            </button>
          )}
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadDashboard()}
            className="vx-btn-primary text-xs px-3.5 py-2"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>
      </div>

      {loading && <DashboardSkeleton />}

      {error && (
        <AlertBanner variant="error">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{error}</span>
            <button type="button" onClick={() => void loadDashboard()} className="vx-btn-secondary py-1 text-xs">
              <RefreshCw className="h-3.5 w-3.5" />
              Retry
            </button>
          </div>
        </AlertBanner>
      )}

      {!loading && user && (
        <>
          {/* Summary KPI Cards */}
          <div className="grid gap-4 grid-cols-2 lg:grid-cols-4">
            <div className="vx-card p-4">
              <div className="flex items-center justify-between text-xs font-medium text-slate-600 dark:text-slate-400 uppercase tracking-wider">
                <span>Clients</span>
                <span className="h-7 w-7 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 flex items-center justify-center">
                  <Building2 className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
                </span>
              </div>
              <div className="mt-2 text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-50">{clients.length}</div>
              <div className="mt-1 text-xs text-slate-600 dark:text-slate-400 truncate">
                Scope: <span className="font-medium text-slate-800 dark:text-slate-200">{selectedClientName}</span>
              </div>
            </div>

            <div className="vx-card p-4">
              <div className="flex items-center justify-between text-xs font-medium text-slate-600 dark:text-slate-400 uppercase tracking-wider">
                <span>Matching Logs</span>
                <span className="h-7 w-7 rounded-lg bg-cyan-50 dark:bg-cyan-950/60 flex items-center justify-center">
                  <Activity className="h-4 w-4 text-cyan-700 dark:text-cyan-400" />
                </span>
              </div>
              <div className="mt-2 text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-50">{filteredEvents.length.toLocaleString()}</div>
              <div className="mt-1 text-xs text-slate-600 dark:text-slate-400 tabular-nums">
                of {events.length.toLocaleString()} total events
              </div>
            </div>

            <div className="vx-card p-4">
              <div className="flex items-center justify-between text-xs font-medium text-slate-600 dark:text-slate-400 uppercase tracking-wider">
                <span>Fields Tracked</span>
                <span className="h-7 w-7 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 flex items-center justify-center">
                  <FileSpreadsheet className="h-4 w-4 text-emerald-700 dark:text-emerald-400" />
                </span>
              </div>
              <div className="mt-2 text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-50">{formFieldData.length}</div>
              <div className="mt-1 text-xs text-slate-600 dark:text-slate-400 truncate">
                {selectedField ? `Filtered: ${selectedField}` : "Click any field bar below"}
              </div>
            </div>

            <div className="vx-card p-4">
              <div className="flex items-center justify-between text-xs font-medium text-slate-600 dark:text-slate-400 uppercase tracking-wider">
                <span>Categories</span>
                <span className="h-7 w-7 rounded-lg bg-amber-50 dark:bg-amber-950/60 flex items-center justify-center">
                  <Layers className="h-4 w-4 text-amber-700 dark:text-amber-400" />
                </span>
              </div>
              <div className="mt-2 text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-50">{platformCategoryData.length}</div>
              <div className="mt-1 text-xs text-slate-600 dark:text-slate-400 truncate">
                {selectedPlatformCat ? `Active: ${selectedPlatformCat}` : "ERPNext, Website, DB, Other"}
              </div>
            </div>
          </div>

          {/* Clickable Client Quick Pills */}
          {clients.length > 0 && (
            <div className="vx-card p-3 flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-400 px-1">Client Filter:</span>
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
        </>
      )}
    </div>
  );
}
