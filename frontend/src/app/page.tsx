"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  FileSpreadsheet,
  FilterX,
  Pause,
  Play,
  RefreshCw,
  Search,
  Server,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { AlertBanner } from "@/components/AlertBanner";
import { Drawer } from "@/components/Drawer";
import { EmptyState } from "@/components/EmptyState";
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
  source_ip?: string | null;
  component_type: string | null;
  component_name: string | null;
  record_id: string | null;
  field_name: string | null;
  property_name: string | null;
  old_value?: unknown;
  new_value?: unknown;
  occurred_at: string | null;
  observed_at: string;
}

interface AlertItem {
  id: string;
  client_id: string;
  system_id?: string | null;
  title?: string;
  category?: string;
  severity: string;
  status: string;
  created_at: string;
}

interface FindingItem {
  id: string;
  client_id: string;
  severity: string;
  status: string;
}

interface DashboardSummaryResponse {
  total_events: number;
  total_ingested: number;
  unique_actors: number;
  unique_fields: number;
  by_system: Array<{ system_id: string; count: number }>;
  by_category: Array<{ event_category: string; count: number }>;
  top_fields: Array<{ field: string; count: number }>;
  time_buckets: Array<{ label: string; events: number; alerts: number }>;
  recent_events: AuditEventItem[];
}

type TimeRangeKey = "24h" | "7d" | "30d" | "all";
type PlatformCategory = "ERPNext" | "Website" | "Database" | "Security" | "Other";

const PLATFORM_META: Record<
  PlatformCategory,
  { color: string; pillBg: string; pillText: string }
> = {
  ERPNext: {
    color: "#102B3F",
    pillBg: "bg-[#102B3F]/10 dark:bg-[#102B3F]/40",
    pillText: "text-[#102B3F] dark:text-slate-100",
  },
  Website: {
    color: "#0F766E",
    pillBg: "bg-[#0F766E]/10 dark:bg-[#0F766E]/30",
    pillText: "text-[#0F766E] dark:text-[#2dd4bf]",
  },
  Database: {
    color: "#334155",
    pillBg: "bg-slate-200/80 dark:bg-slate-800",
    pillText: "text-slate-700 dark:text-slate-200",
  },
  Security: {
    color: "#D97706",
    pillBg: "bg-amber-50 dark:bg-amber-950/50",
    pillText: "text-amber-700 dark:text-amber-300",
  },
  Other: {
    color: "#94A3B8",
    pillBg: "bg-slate-100 dark:bg-slate-800",
    pillText: "text-slate-600 dark:text-slate-300",
  },
};

const SEVERITY_BADGE: Record<string, string> = {
  critical: "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-900",
  high: "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-900",
  medium: "bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-900",
  low: "bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700",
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
    source.includes("web") ||
    source.includes("http") ||
    compType.includes("page")
  ) {
    return "Website";
  }
  if (
    sysType.includes("db") ||
    sysType.includes("database") ||
    sysType.includes("postgres") ||
    evCat.includes("database") ||
    source.includes("binlog")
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

function getEventTime(ev: AuditEventItem): number {
  const raw = ev.occurred_at || ev.observed_at;
  const ts = Date.parse(raw);
  return Number.isNaN(ts) ? 0 : ts;
}

function formatShortValue(val: unknown): string {
  if (val === null || val === undefined || val === "") return "—";
  if (typeof val === "string") return val.length > 26 ? `${val.slice(0, 24)}…` : val;
  if (typeof val === "number" || typeof val === "boolean") return String(val);
  try {
    const s = JSON.stringify(val);
    return s.length > 26 ? `${s.slice(0, 24)}…` : s;
  } catch {
    return "—";
  }
}

function formatTimeAgo(isoOrMs: string | number): string {
  const ts = typeof isoOrMs === "number" ? isoOrMs : Date.parse(isoOrMs);
  if (!ts || Number.isNaN(ts)) return "—";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return new Date(ts).toLocaleDateString([], { month: "short", day: "numeric" });
}

function smoothSvgPath(pts: { x: number; y: number }[]): string {
  if (pts.length === 0) return "";
  if (pts.length === 1) return `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i];
    const p1 = pts[i + 1];
    const cx = (p0.x + p1.x) / 2;
    d += ` C ${cx.toFixed(1)} ${p0.y.toFixed(1)}, ${cx.toFixed(1)} ${p1.y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
  }
  return d;
}

function DashboardSkeleton() {
  return (
    <div className="vx-page-stack animate-pulse" aria-busy="true" aria-label="Loading dashboard analytics">
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 vx-grid-adaptive">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="vx-card vx-card-pad space-y-3">
            <div className="h-3 w-28 rounded bg-slate-200 dark:bg-slate-800" />
            <div className="h-8 w-20 rounded bg-slate-200 dark:bg-slate-800" />
            <div className="h-2 w-full rounded bg-slate-100 dark:bg-slate-800" />
          </div>
        ))}
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-12 vx-grid-adaptive">
        <div className="lg:col-span-4 vx-card vx-card-pad h-72 bg-slate-50 dark:bg-slate-900/50" />
        <div className="lg:col-span-8 vx-card vx-card-pad h-72 bg-slate-50 dark:bg-slate-900/50" />
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-12 vx-grid-adaptive">
        <div className="lg:col-span-8 vx-card vx-card-pad h-72 bg-slate-50 dark:bg-slate-900/50" />
        <div className="lg:col-span-4 vx-card vx-card-pad h-72 bg-slate-50 dark:bg-slate-900/50" />
      </div>
    </div>
  );
}

export default function DashboardPage() {
  const { user, authVersion, hasPermission } = useAuth();
  const { activeClientId, activeClient, isAllClients, workspaceVersion } = useClientWorkspace();

  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [clients, setClients] = useState<ClientItem[]>([]);
  const [systems, setSystems] = useState<SystemItem[]>([]);
  const [events, setEvents] = useState<AuditEventItem[]>([]);
  const [summary, setSummary] = useState<DashboardSummaryResponse | null>(null);
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [findings, setFindings] = useState<FindingItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [syncingAll, setSyncingAll] = useState(false);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [liveAutoRefresh, setLiveAutoRefresh] = useState(true);
  const reqIdRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  // Filters & interactive chart state
  const [timeRange, setTimeRange] = useState<TimeRangeKey>("all");
  const [selectedClientId, setSelectedClientId] = useState<string | null>(null);
  const [selectedPlatformCat, setSelectedPlatformCat] = useState<PlatformCategory | null>(null);
  const [hoveredBucketIdx, setHoveredBucketIdx] = useState<number | null>(null);
  const [hoveredBarIdx, setHoveredBarIdx] = useState<number | null>(null);
  const [hoveredSlice, setHoveredSlice] = useState<PlatformCategory | null>(null);
  const [showEventsSeries, setShowEventsSeries] = useState(true);
  const [showAlertsSeries, setShowAlertsSeries] = useState(true);

  // Operational workspace interactions
  const [activitySearch, setActivitySearch] = useState("");
  const [inspectedEvent, setInspectedEvent] = useState<AuditEventItem | null>(null);
  const [ackingAlertId, setAckingAlertId] = useState<string | null>(null);

  const isSuperAdmin = Boolean(user?.roles?.includes("Super Admin"));
  const canSyncAll = isSuperAdmin && hasPermission("audit_events.ingest");
  const canAckAlert = hasPermission("findings.update");

  const loadDashboard = useCallback(
    async (silent = false) => {
      if (!user) {
        setClients([]);
        setSystems([]);
        setEvents([]);
        setSummary(null);
        setAlerts([]);
        setFindings([]);
        setLoading(false);
        return;
      }
      const reqId = ++reqIdRef.current;
      abortRef.current?.abort();
      abortRef.current = new AbortController();
      const signal = abortRef.current.signal;
      if (silent) {
        setRefreshing(true);
      } else {
        setLoading(true);
        setError(null);
      }

      try {
        const effClientId = !isAllClients ? activeClientId : selectedClientId;
        const qs = effClientId ? `?client_id=${encodeURIComponent(effClientId)}` : "";
        const hoursParam =
          timeRange === "24h" ? 24 : timeRange === "7d" ? 168 : timeRange === "30d" ? 720 : 0;
        const sumParams = new URLSearchParams({ hours: String(hoursParam) });
        if (effClientId) sumParams.set("client_id", effClientId);

        const [healthData, clientRows, systemRows, sumData, alertRows, findingRows] = await Promise.all([
          fetchPlatformHealth().catch(() => null),
          apiFetch<ClientItem[]>("/clients", { signal }),
          apiFetch<SystemItem[]>(`/systems${qs}`, { signal }),
          apiFetch<DashboardSummaryResponse>(`/events/dashboard-summary?${sumParams.toString()}`, { signal }),
          apiFetch<AlertItem[]>(`/alerts${qs}`, { signal }).catch(() => [] as AlertItem[]),
          apiFetch<FindingItem[]>(`/findings${qs}`, { signal }).catch(() => [] as FindingItem[]),
        ]);
        if (reqId !== reqIdRef.current) return;
        setHealth(healthData);
        setClients(isAllClients ? clientRows : clientRows.filter((c) => c.id === activeClientId));
        setSystems(isAllClients ? systemRows : systemRows.filter((s) => s.client_id === activeClientId));
        setSummary(sumData);
        setEvents(sumData.recent_events || []);
        setAlerts(alertRows);
        setFindings(findingRows);
        setLastUpdated(new Date());
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        if (reqId !== reqIdRef.current) return;
        setError(err instanceof Error ? err.message : "Failed to load dashboard data");
      } finally {
        if (reqId === reqIdRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [user, activeClientId, isAllClients, selectedClientId, timeRange],
  );

  useEffect(() => {
    setSelectedClientId(isAllClients ? null : activeClientId);
  }, [activeClientId, isAllClients, workspaceVersion]);

  useEffect(() => {
    void loadDashboard(false);
  }, [loadDashboard, authVersion, workspaceVersion]);

  useEffect(() => {
    if (!liveAutoRefresh || !user) return;
    const timer = window.setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      void loadDashboard(true);
    }, 30000);
    return () => window.clearInterval(timer);
  }, [liveAutoRefresh, user, loadDashboard]);

  async function handleSyncAll() {
    setSyncingAll(true);
    setSyncMessage(null);
    setError(null);
    try {
      const res = await apiFetch<{
        systems_processed: number;
        synced: number;
        duplicates: number;
        failures: Array<{ system_name: string }>;
      }>("/systems/sync-all", { method: "POST" });
      setSyncMessage(
        `Synced ${res.synced} new event(s) across ${res.systems_processed} system(s)` +
          (res.failures.length > 0 ? ` (${res.failures.length} failed)` : "."),
      );
      await loadDashboard(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Global sync failed");
    } finally {
      setSyncingAll(false);
    }
  }

  async function handleAcknowledgeAlert(alertId: string) {
    setAckingAlertId(alertId);
    try {
      await apiFetch(`/alerts/${alertId}`, {
        method: "PATCH",
        body: JSON.stringify({ status: "acknowledged" }),
      });
      setAlerts((prev) =>
        prev.map((a) => (a.id === alertId ? { ...a, status: "acknowledged" } : a)),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to acknowledge alert");
    } finally {
      setAckingAlertId(null);
    }
  }

  const systemMap = useMemo(() => new Map(systems.map((s) => [s.id, s])), [systems]);
  const clientMap = useMemo(() => new Map(clients.map((c) => [c.id, c])), [clients]);

  const cutoffMs = useMemo(() => {
    const now = Date.now();
    if (timeRange === "24h") return now - 24 * 3600 * 1000;
    if (timeRange === "7d") return now - 7 * 24 * 3600 * 1000;
    if (timeRange === "30d") return now - 30 * 24 * 3600 * 1000;
    return 0;
  }, [timeRange]);

  const scopedEvents = useMemo(() => {
    return events
      .map((ev) => ({
        ...ev,
        ts: getEventTime(ev),
        platformCategory: classifyPlatformCategory(ev, systemMap.get(ev.system_id)),
      }))
      .filter((ev) => {
        if (selectedClientId && ev.client_id !== selectedClientId) return false;
        if (cutoffMs && ev.ts > 0 && ev.ts < cutoffMs) return false;
        return true;
      })
      .sort((a, b) => b.ts - a.ts);
  }, [events, systemMap, selectedClientId, cutoffMs]);

  const filteredEvents = useMemo(
    () =>
      selectedPlatformCat
        ? scopedEvents.filter((ev) => ev.platformCategory === selectedPlatformCat)
        : scopedEvents,
    [scopedEvents, selectedPlatformCat],
  );

  const visibleActivityEvents = useMemo(() => {
    const q = activitySearch.trim().toLowerCase();
    if (!q) return filteredEvents.slice(0, 8);
    return filteredEvents
      .filter((ev) => {
        const hay = `${ev.actor_name || ""} ${ev.actor_id || ""} ${ev.component_name || ""} ${ev.record_id || ""} ${ev.field_name || ""} ${ev.property_name || ""} ${ev.event_type}`.toLowerCase();
        return hay.includes(q);
      })
      .slice(0, 8);
  }, [filteredEvents, activitySearch]);

  const scopedSystems = useMemo(
    () => (selectedClientId ? systems.filter((s) => s.client_id === selectedClientId) : systems),
    [systems, selectedClientId],
  );

  const scopedAlerts = useMemo(
    () =>
      alerts
        .filter((a) => {
          if (selectedClientId && a.client_id !== selectedClientId) return false;
          if (cutoffMs) {
            const ts = Date.parse(a.created_at);
            if (!Number.isNaN(ts) && ts < cutoffMs) return false;
          }
          return true;
        })
        .sort((a, b) => (Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0)),
    [alerts, selectedClientId, cutoffMs],
  );

  const scopedFindings = useMemo(
    () => (selectedClientId ? findings.filter((f) => f.client_id === selectedClientId) : findings),
    [findings, selectedClientId],
  );

  const openAlerts = useMemo(
    () => scopedAlerts.filter((a) => a.status !== "resolved"),
    [scopedAlerts],
  );
  const openFindings = useMemo(
    () => scopedFindings.filter((f) => f.status !== "closed"),
    [scopedFindings],
  );
  const criticalHighAlerts = useMemo(
    () => openAlerts.filter((a) => a.severity === "critical" || a.severity === "high").length,
    [openAlerts],
  );
  const criticalHighFindings = useMemo(
    () => openFindings.filter((f) => f.severity === "critical" || f.severity === "high").length,
    [openFindings],
  );

  const activeSystemsCount = useMemo(
    () => scopedSystems.filter((s) => s.status === "active" || s.status === "registered").length,
    [scopedSystems],
  );

  const uniqueActorsCount = summary?.unique_actors ?? 0;
  const uniqueFieldsCount = summary?.unique_fields ?? 0;
  const totalEventsCount = summary?.total_events ?? filteredEvents.length;
  const totalIngestedCount = summary?.total_ingested ?? totalEventsCount;

  // Platform Distribution Donut Data (from server-aggregated by_system)
  const platformDistribution = useMemo(() => {
    const counts = new Map<PlatformCategory, number>();
    if (summary && summary.by_system.length > 0) {
      for (const row of summary.by_system) {
        const sys = systemMap.get(row.system_id);
        const st = (sys?.system_type || "").toLowerCase();
        const cat: PlatformCategory =
          st.includes("erp") || st.includes("frappe")
            ? "ERPNext"
            : st.includes("web") || st.includes("site") || st.includes("cms")
              ? "Website"
              : st.includes("db") || st.includes("postgres")
                ? "Database"
                : st.includes("auth") || st.includes("security")
                  ? "Security"
                  : "Other";
        counts.set(cat, (counts.get(cat) || 0) + row.count);
      }
    } else {
      for (const ev of scopedEvents) {
        counts.set(ev.platformCategory, (counts.get(ev.platformCategory) || 0) + 1);
      }
    }
    const rawTotal = Array.from(counts.values()).reduce((a, b) => a + b, 0);
    const total = rawTotal || 1;
    const rows = Array.from(counts.entries())
      .map(([category, count]) => ({
        category,
        count,
        pct: Math.round((count / total) * 100),
      }))
      .sort((a, b) => b.count - a.count);

    const circumference = 2 * Math.PI * 46;
    let offset = 0;
    const segments = rows.map((r) => {
      const len = (r.count / total) * circumference;
      const seg = { ...r, dashArray: `${len.toFixed(2)} ${circumference.toFixed(2)}`, dashOffset: -offset };
      offset += len;
      return seg;
    });
    return { total: rawTotal, segments, circumference };
  }, [summary, systemMap, scopedEvents]);

  // 8-bucket time series (from server-aggregated time_buckets)
  const timeBuckets = useMemo(() => {
    if (summary && summary.time_buckets.length > 0 && !selectedPlatformCat) {
      return summary.time_buckets;
    }
    const bucketCount = 8;
    const now = Date.now();
    const minTs = filteredEvents.length
      ? Math.min(...filteredEvents.map((e) => e.ts || now))
      : now - 7 * 24 * 3600 * 1000;
    const spanMs =
      timeRange === "24h"
        ? 24 * 3600 * 1000
        : timeRange === "7d"
          ? 7 * 24 * 3600 * 1000
          : timeRange === "30d"
            ? 30 * 24 * 3600 * 1000
            : Math.max(24 * 3600 * 1000, now - minTs);
    const startMs = now - spanMs;
    const stepMs = spanMs / bucketCount;

    const buckets = Array.from({ length: bucketCount }, (_, idx) => {
      const bStart = startMs + idx * stepMs;
      const d = new Date(bStart);
      const label =
        timeRange === "24h"
          ? d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
          : d.toLocaleDateString([], { month: "short", day: "numeric" });
      return { label, events: 0, alerts: 0 };
    });

    for (const ev of filteredEvents) {
      const ts = ev.ts || now;
      const idx = Math.min(bucketCount - 1, Math.max(0, Math.floor((ts - startMs) / stepMs)));
      buckets[idx].events += 1;
    }
    for (const al of scopedAlerts) {
      const ts = Date.parse(al.created_at) || now;
      const idx = Math.min(bucketCount - 1, Math.max(0, Math.floor((ts - startMs) / stepMs)));
      buckets[idx].alerts += 1;
    }
    return buckets;
  }, [summary, selectedPlatformCat, filteredEvents, scopedAlerts, timeRange]);

  const maxBucketVal = useMemo(
    () => Math.max(4, ...timeBuckets.map((b) => Math.max(b.events, b.alerts))),
    [timeBuckets],
  );

  // Connected systems breakdown (from server-aggregated by_system)
  const systemBars = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of scopedSystems) counts.set(s.id, 0);
    if (summary && !selectedPlatformCat) {
      for (const row of summary.by_system) {
        counts.set(row.system_id, row.count);
      }
    } else {
      for (const ev of filteredEvents) {
        counts.set(ev.system_id, (counts.get(ev.system_id) || 0) + 1);
      }
    }
    const total = Math.max(1, Array.from(counts.values()).reduce((a, b) => a + b, 0));
    return Array.from(counts.entries())
      .map(([sysId, count]) => ({
        id: sysId,
        name: systemMap.get(sysId)?.name || sysId.slice(0, 8),
        systemType: systemMap.get(sysId)?.system_type || "system",
        status: systemMap.get(sysId)?.status || "active",
        count,
        pct: Math.round((count / total) * 100),
      }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 6);
  }, [summary, selectedPlatformCat, scopedSystems, filteredEvents, systemMap]);

  const maxSystemCount = useMemo(
    () => Math.max(1, ...systemBars.map((b) => b.count)),
    [systemBars],
  );

  // Top 5 modified fields (from server-aggregated top_fields)
  const topFields = useMemo(() => {
    if (summary && summary.top_fields.length > 0 && !selectedPlatformCat) {
      return summary.top_fields;
    }
    const counts = new Map<string, number>();
    for (const ev of filteredEvents) {
      const f = ev.field_name?.trim() || ev.property_name?.trim();
      if (!f) continue;
      counts.set(f, (counts.get(f) || 0) + 1);
    }
    return Array.from(counts.entries())
      .map(([field, count]) => ({ field, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);
  }, [summary, selectedPlatformCat, filteredEvents]);

  const maxFieldCount = useMemo(
    () => Math.max(1, ...topFields.map((f) => f.count)),
    [topFields],
  );

  // SVG Smooth Bezier Trend Paths
  const svgChart = useMemo(() => {
    const w = 680;
    const h = 210;
    const padL = 44;
    const padR = 18;
    const padT = 18;
    const padB = 28;
    const innerW = w - padL - padR;
    const innerH = h - padT - padB;
    const n = Math.max(1, timeBuckets.length - 1);

    const eventPts = timeBuckets.map((b, i) => ({
      x: padL + (i / n) * innerW,
      y: padT + innerH - (b.events / maxBucketVal) * innerH,
    }));
    const alertPts = timeBuckets.map((b, i) => ({
      x: padL + (i / n) * innerW,
      y: padT + innerH - (b.alerts / maxBucketVal) * innerH,
    }));

    const eventsLine = smoothSvgPath(eventPts);
    const alertsLine = smoothSvgPath(alertPts);
    const baselineY = (padT + innerH).toFixed(1);
    const eventsArea = eventPts.length
      ? `${eventsLine} L ${eventPts[eventPts.length - 1].x.toFixed(1)} ${baselineY} L ${eventPts[0].x.toFixed(1)} ${baselineY} Z`
      : "";

    const yTicks = [0, 0.5, 1].map((ratio) => ({
      y: padT + innerH * (1 - ratio),
      label: Math.round(maxBucketVal * ratio).toLocaleString(),
    }));

    return { w, h, padT, innerH, eventsLine, alertsLine, eventsArea, eventPts, alertPts, yTicks };
  }, [timeBuckets, maxBucketVal]);

  // SVG Grouped Bar Chart Geometry
  const barChart = useMemo(() => {
    const w = 460;
    const h = 190;
    const padL = 38;
    const padR = 12;
    const padT = 14;
    const padB = 26;
    const innerW = w - padL - padR;
    const innerH = h - padT - padB;
    const slotW = innerW / timeBuckets.length;
    const yTicks = [0, 0.5, 1].map((ratio) => ({
      y: padT + innerH * (1 - ratio),
      label: Math.round(maxBucketVal * ratio).toLocaleString(),
    }));
    return { w, h, padL, padT, padB, innerW, innerH, slotW, yTicks };
  }, [timeBuckets.length, maxBucketVal]);

  const hasFilters = Boolean(
    (isAllClients && selectedClientId) || selectedPlatformCat || timeRange !== "all",
  );

  const scopeLabel = activeClient
    ? activeClient.company_name
    : selectedClientId
      ? clientMap.get(selectedClientId)?.company_name || "Selected Client"
      : "All Clients";

  return (
    <div className="vx-page-stack">
      {/* Executive Header & Telemetry Command Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="vx-page-title">
            {activeClient ? `${activeClient.company_name} Overview` : "Audit & Security Command Center"}
          </h1>
          <p className="vx-page-subtitle flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span>Scope: {scopeLabel}</span>
            <span>·</span>
            <span>{scopedSystems.length} connected system(s)</span>
            {lastUpdated && (
              <>
                <span>·</span>
                <span className="inline-flex items-center gap-1">
                  <Clock className="h-3 w-3" />
                  Updated {lastUpdated.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
                </span>
              </>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative inline-flex items-center">
            <Calendar className="h-3.5 w-3.5 text-slate-500 absolute left-2.5 pointer-events-none" />
            <select
              value={timeRange}
              onChange={(e) => setTimeRange(e.target.value as TimeRangeKey)}
              aria-label="Time range"
              style={{ paddingLeft: "2rem" }}
              className="vx-input h-8 w-auto !pl-8 pr-8 text-xs font-medium"
            >
              <option value="24h">Last 24 Hours</option>
              <option value="7d">Last 7 Days</option>
              <option value="30d">Last 30 Days</option>
              <option value="all">All Time</option>
            </select>
          </div>

          {isAllClients && clients.length > 0 && (
            <select
              value={selectedClientId || ""}
              onChange={(e) => setSelectedClientId(e.target.value || null)}
              aria-label="Filter by client"
              className="vx-input h-8 w-auto text-xs font-medium max-w-[200px]"
            >
              <option value="">All Clients ({clients.length})</option>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.company_name}
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            onClick={() => setLiveAutoRefresh((v) => !v)}
            className={`vx-btn-secondary h-8 text-[11px] ${liveAutoRefresh ? "border-[#0F766E]/40 text-[#0F766E]" : ""}`}
            title="Toggle 30s live refresh"
          >
            <span className={`h-2 w-2 rounded-full ${liveAutoRefresh ? "bg-[#0F766E] animate-pulse" : "bg-slate-400"}`} />
            <span>{liveAutoRefresh ? "Live" : "Paused"}</span>
            {liveAutoRefresh ? <Pause className="h-3 w-3 opacity-70" /> : <Play className="h-3 w-3 opacity-70" />}
          </button>

          {hasFilters && (
            <button
              type="button"
              onClick={() => {
                setTimeRange("all");
                setSelectedClientId(isAllClients ? null : activeClientId);
                setSelectedPlatformCat(null);
              }}
              className="vx-btn-secondary h-8"
            >
              <FilterX className="h-3.5 w-3.5" />
              <span>Reset</span>
            </button>
          )}

          {canSyncAll && (
            <button
              type="button"
              disabled={syncingAll}
              onClick={() => void handleSyncAll()}
              className="vx-btn-secondary h-8 text-xs"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncingAll ? "animate-spin" : ""}`} />
              <span>{syncingAll ? "Syncing..." : "Sync All"}</span>
            </button>
          )}

          <button
            type="button"
            disabled={loading || refreshing}
            onClick={() => void loadDashboard(false)}
            className="vx-btn-primary h-8 text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading || refreshing ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {syncMessage && <AlertBanner variant="success">{syncMessage}</AlertBanner>}

      {error && (
        <AlertBanner variant="error">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{error}</span>
            <button type="button" onClick={() => void loadDashboard(false)} className="vx-btn-secondary h-7 text-xs">
              Retry
            </button>
          </div>
        </AlertBanner>
      )}

      {loading && <DashboardSkeleton />}

      {!loading && user && (
        <>
          {/* Row 1: 4 Balanced Executive KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 vx-grid-adaptive">
            <Link href="/events" className="group vx-card vx-card-pad hover:border-[#0F766E]/50 transition-all">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Audit Events
                </span>
                <ArrowUpRight className="h-3.5 w-3.5 text-slate-400 group-hover:text-[#0F766E]" />
              </div>
              <div className="mt-2 flex items-end justify-between gap-3">
                <div>
                  <div className="text-[26px] leading-none font-bold tabular-nums text-slate-900 dark:text-slate-50">
                    {totalEventsCount.toLocaleString()}
                  </div>
                  <div className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    {uniqueActorsCount} actor(s) · {uniqueFieldsCount} field(s)
                  </div>
                </div>
                <span className="text-[11px] font-semibold text-[#0F766E] tabular-nums">
                  {totalIngestedCount ? Math.round((totalEventsCount / totalIngestedCount) * 100) : 0}%
                </span>
              </div>
              <div className="mt-2.5 h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full rounded-full bg-[#0F766E] transition-all"
                  style={{ width: `${totalIngestedCount ? Math.max(4, Math.round((totalEventsCount / totalIngestedCount) * 100)) : 0}%` }}
                />
              </div>
            </Link>

            <Link href="/systems" className="group vx-card vx-card-pad hover:border-[#102B3F]/40 transition-all">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Connected Systems
                </span>
                <ArrowUpRight className="h-3.5 w-3.5 text-slate-400 group-hover:text-[#102B3F] dark:group-hover:text-slate-200" />
              </div>
              <div className="mt-2 flex items-end justify-between gap-3">
                <div>
                  <div className="text-[26px] leading-none font-bold tabular-nums text-slate-900 dark:text-slate-50">
                    {scopedSystems.length}
                  </div>
                  <div className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1">
                    <CheckCircle2 className="h-3 w-3 text-[#0F766E]" />
                    <span>{health ? `DB ${health.checks.database} · Redis ${health.checks.redis}` : `${clients.length} client(s)`}</span>
                  </div>
                </div>
                <span className="text-[11px] font-semibold text-[#102B3F] dark:text-slate-200 tabular-nums">
                  {activeSystemsCount}/{scopedSystems.length} online
                </span>
              </div>
              <div className="mt-2.5 h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full rounded-full bg-[#102B3F] dark:bg-[#0F766E] transition-all"
                  style={{ width: `${scopedSystems.length ? Math.round((activeSystemsCount / scopedSystems.length) * 100) : 0}%` }}
                />
              </div>
            </Link>

            <Link href="/findings" className="group vx-card vx-card-pad hover:border-amber-500/50 transition-all">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Open Alerts
                </span>
                <ArrowUpRight className="h-3.5 w-3.5 text-slate-400 group-hover:text-amber-700 dark:group-hover:text-amber-400" />
              </div>
              <div className="mt-2 flex items-end justify-between gap-3">
                <div>
                  <div className="text-[26px] leading-none font-bold tabular-nums text-slate-900 dark:text-slate-50">
                    {openAlerts.length.toLocaleString()}
                  </div>
                  <div className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    of {scopedAlerts.length.toLocaleString()} in window
                  </div>
                </div>
                <span className={`text-[11px] font-semibold tabular-nums ${criticalHighAlerts > 0 ? "text-rose-600 dark:text-rose-400" : "text-[#0F766E]"}`}>
                  {criticalHighAlerts > 0 ? `${criticalHighAlerts} high/crit` : "All clear"}
                </span>
              </div>
              <div className="mt-2.5 h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all ${criticalHighAlerts > 0 ? "bg-rose-500" : "bg-[#0F766E]"}`}
                  style={{ width: `${openAlerts.length > 0 ? Math.min(100, Math.max(15, criticalHighAlerts * 25)) : 100}%` }}
                />
              </div>
            </Link>

            <Link href="/findings?tab=findings" className="group vx-card vx-card-pad hover:border-[#102B3F]/40 transition-all">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Audit Findings
                </span>
                <ArrowUpRight className="h-3.5 w-3.5 text-slate-400 group-hover:text-[#102B3F] dark:group-hover:text-slate-200" />
              </div>
              <div className="mt-2 flex items-end justify-between gap-3">
                <div>
                  <div className="text-[26px] leading-none font-bold tabular-nums text-slate-900 dark:text-slate-50">
                    {openFindings.length.toLocaleString()}
                  </div>
                  <div className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    {scopedFindings.length - openFindings.length} resolved · {scopedFindings.length} total
                  </div>
                </div>
                <span className={`text-[11px] font-semibold tabular-nums ${criticalHighFindings > 0 ? "text-amber-700 dark:text-amber-400" : "text-[#0F766E]"}`}>
                  {criticalHighFindings > 0 ? `${criticalHighFindings} high/crit` : "Low risk"}
                </span>
              </div>
              <div className="mt-2.5 h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full rounded-full bg-[#102B3F] dark:bg-[#0F766E] transition-all"
                  style={{ width: `${scopedFindings.length ? Math.max(8, Math.round(((scopedFindings.length - openFindings.length) / scopedFindings.length) * 100)) : 100}%` }}
                />
              </div>
            </Link>
          </div>

          {/* Row 2: Source Distribution Donut (4 cols) + Grouped Bar & Automation Callout (8 cols) */}
          <div className="grid grid-cols-1 lg:grid-cols-12 vx-grid-adaptive">
            <div className="lg:col-span-4 vx-card vx-card-pad flex flex-col justify-between gap-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="vx-section-title">Source Distribution</h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Click any category to filter dashboard
                  </p>
                </div>
                {selectedPlatformCat && (
                  <button
                    type="button"
                    onClick={() => setSelectedPlatformCat(null)}
                    className="text-[11px] font-medium text-[#0F766E] hover:underline shrink-0"
                  >
                    Clear filter
                  </button>
                )}
              </div>

              {platformDistribution.total === 0 ? (
                <EmptyState title="No events in range" description="Adjust the time range or sync a connected system." />
              ) : (
                <div className="flex flex-col sm:flex-row lg:flex-col xl:flex-row items-center gap-4">
                  <div className="relative shrink-0">
                    <svg viewBox="0 0 120 120" className="h-32 w-32 -rotate-90" role="img" aria-label="Source distribution donut chart">
                      <circle cx="60" cy="60" r="46" fill="none" stroke="#F1F5F9" strokeWidth="14" />
                      {platformDistribution.segments.map((seg) => {
                        const isSelected = selectedPlatformCat === seg.category;
                        const isHovered = hoveredSlice === seg.category;
                        return (
                          <circle
                            key={seg.category}
                            cx="60"
                            cy="60"
                            r="46"
                            fill="none"
                            stroke={PLATFORM_META[seg.category].color}
                            strokeWidth={isSelected || isHovered ? 17 : 14}
                            strokeDasharray={seg.dashArray}
                            strokeDashoffset={seg.dashOffset}
                            className="cursor-pointer transition-all"
                            onMouseEnter={() => setHoveredSlice(seg.category)}
                            onMouseLeave={() => setHoveredSlice(null)}
                            onClick={() =>
                              setSelectedPlatformCat((prev) =>
                                prev === seg.category ? null : seg.category,
                              )
                            }
                          />
                        );
                      })}
                    </svg>
                    <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none text-center">
                      <span className="text-base font-bold tabular-nums text-slate-900 dark:text-slate-50">
                        {platformDistribution.total.toLocaleString()}
                      </span>
                      <span className="text-[10px] text-slate-500 uppercase tracking-wider">
                        {hoveredSlice || selectedPlatformCat || "Events"}
                      </span>
                    </div>
                  </div>

                  <div className="w-full space-y-1.5 flex-1 min-w-0">
                    {platformDistribution.segments.map((seg) => {
                      const active = selectedPlatformCat === seg.category;
                      return (
                        <button
                          key={seg.category}
                          type="button"
                          onMouseEnter={() => setHoveredSlice(seg.category)}
                          onMouseLeave={() => setHoveredSlice(null)}
                          onClick={() =>
                            setSelectedPlatformCat((prev) =>
                              prev === seg.category ? null : seg.category,
                            )
                          }
                          className={`w-full flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-xs transition-colors ${
                            active
                              ? "bg-[#102B3F]/8 dark:bg-[#0F766E]/20 font-semibold"
                              : "hover:bg-slate-50 dark:hover:bg-slate-800/60"
                          }`}
                        >
                          <span className="inline-flex items-center gap-2 min-w-0">
                            <span
                              className="h-2.5 w-2.5 rounded-sm shrink-0"
                              style={{ backgroundColor: PLATFORM_META[seg.category].color }}
                            />
                            <span className="truncate text-slate-700 dark:text-slate-200">{seg.category}</span>
                          </span>
                          <span className="tabular-nums text-slate-600 dark:text-slate-300 shrink-0">
                            {seg.count.toLocaleString()} <span className="text-slate-400">({seg.pct}%)</span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            <div className="lg:col-span-8 vx-card overflow-hidden grid grid-cols-1 md:grid-cols-12">
              <div className="md:col-span-8 vx-card-pad flex flex-col justify-between">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h2 className="vx-section-title">Audit Events vs. Alerts</h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {hoveredBarIdx !== null && timeBuckets[hoveredBarIdx]
                        ? `${timeBuckets[hoveredBarIdx].label}: ${timeBuckets[hoveredBarIdx].events.toLocaleString()} events · ${timeBuckets[hoveredBarIdx].alerts.toLocaleString()} alerts`
                        : "Interval comparison across the selected time window"}
                    </p>
                  </div>
                  <div className="flex items-center gap-3 text-[11px] text-slate-600 dark:text-slate-300">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2.5 w-2.5 rounded-sm bg-[#102B3F] dark:bg-[#0F766E]" />
                      Events
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2.5 w-2.5 rounded-sm bg-[#0F766E]/45 dark:bg-slate-500" />
                      Alerts
                    </span>
                  </div>
                </div>

                <div className="mt-3 w-full">
                  <svg
                    viewBox={`0 0 ${barChart.w} ${barChart.h}`}
                    className="w-full h-44 sm:h-48 overflow-visible"
                    role="img"
                    aria-label="Audit events versus alerts grouped bar chart"
                    onMouseLeave={() => setHoveredBarIdx(null)}
                  >
                    {barChart.yTicks.map((t) => (
                      <g key={t.label + t.y}>
                        <line
                          x1={barChart.padL}
                          y1={t.y}
                          x2={barChart.w - 12}
                          y2={t.y}
                          stroke="#E2E8F0"
                          strokeDasharray="3 3"
                          strokeWidth="1"
                        />
                        <text x={barChart.padL - 6} y={t.y + 3} textAnchor="end" fontSize="10" fill="#64748B">
                          {t.label}
                        </text>
                      </g>
                    ))}
                    {timeBuckets.map((b, idx) => {
                      const x0 = barChart.padL + idx * barChart.slotW;
                      const cx = x0 + barChart.slotW / 2;
                      const evH = b.events > 0 ? Math.max(4, (b.events / maxBucketVal) * barChart.innerH) : 0;
                      const alH = b.alerts > 0 ? Math.max(4, (b.alerts / maxBucketVal) * barChart.innerH) : 0;
                      const baseLine = barChart.padT + barChart.innerH;
                      const isHover = hoveredBarIdx === idx;
                      return (
                        <g
                          key={b.label}
                          className="cursor-pointer"
                          onMouseEnter={() => setHoveredBarIdx(idx)}
                        >
                          <rect
                            x={x0}
                            y={barChart.padT}
                            width={barChart.slotW}
                            height={barChart.innerH + 20}
                            fill={isHover ? "#F1F5F9" : "transparent"}
                            rx="4"
                          />
                          <rect
                            x={cx - 12}
                            y={baseLine - evH}
                            width="10"
                            height={evH}
                            rx="2"
                            fill="#102B3F"
                          />
                          <rect
                            x={cx + 2}
                            y={baseLine - alH}
                            width="10"
                            height={alH}
                            rx="2"
                            fill="#0F766E"
                            opacity="0.7"
                          />
                          <text x={cx} y={barChart.h - 6} textAnchor="middle" fontSize="10" fill="#64748B">
                            {b.label}
                          </text>
                        </g>
                      );
                    })}
                  </svg>
                </div>
              </div>

              <div className="md:col-span-4 border-t md:border-t-0 md:border-l border-[#E2E8F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-slate-900/60 vx-card-pad flex flex-col justify-between gap-4">
                <div className="space-y-2">
                  <div className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[#102B3F]/10 dark:bg-[#0F766E]/20 text-[#102B3F] dark:text-[#2dd4bf]">
                    <ShieldCheck className="h-4 w-4" />
                  </div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 leading-snug">
                    Automated 3h sync & scheduled reporting
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    Connectors synchronize incrementally every 3 hours and automatically compile monthly, quarterly, and yearly client reports.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Link href="/reports" className="vx-btn-primary h-8 text-xs flex-1">
                    <FileSpreadsheet className="h-3.5 w-3.5" />
                    <span>Open Reports</span>
                  </Link>
                  <Link href="/systems" className="vx-btn-secondary h-8 text-xs">
                    <span>Systems</span>
                  </Link>
                </div>
              </div>
            </div>
          </div>

          {/* Row 3: Smooth Dual-Line Area Trend (8 cols) + Connected Systems Breakdown (4 cols) */}
          <div className="grid grid-cols-1 lg:grid-cols-12 vx-grid-adaptive">
            <div className="lg:col-span-8 vx-card vx-card-pad flex flex-col justify-between">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="vx-section-title">Audit Activity Over Time</h2>
                  <div className="mt-2 flex flex-wrap items-center gap-5">
                    <div>
                      <div className="text-lg font-bold tabular-nums text-slate-900 dark:text-slate-50">
                        {totalEventsCount.toLocaleString()}
                      </div>
                      <div className="text-[10px] uppercase tracking-wider text-slate-500">Total Events</div>
                    </div>
                    <div className="border-l border-[#E2E8F0] dark:border-slate-800 pl-5">
                      <div className="text-lg font-bold tabular-nums text-slate-900 dark:text-slate-50">
                        {scopedAlerts.length.toLocaleString()}
                      </div>
                      <div className="text-[10px] uppercase tracking-wider text-slate-500">Alerts Triggered</div>
                    </div>
                    <div className="border-l border-[#E2E8F0] dark:border-slate-800 pl-5">
                      <div className="text-lg font-bold tabular-nums text-slate-900 dark:text-slate-50">
                        {uniqueActorsCount.toLocaleString()}
                      </div>
                      <div className="text-[10px] uppercase tracking-wider text-slate-500">Active Actors</div>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setShowEventsSeries((v) => !v)}
                    className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 transition-colors ${
                      showEventsSeries
                        ? "border-[#0F766E]/40 bg-[#0F766E]/10 text-[#0F766E] font-medium"
                        : "border-slate-200 text-slate-400"
                    }`}
                  >
                    <span className="h-0.5 w-3.5 bg-[#0F766E] inline-block" />
                    Events
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowAlertsSeries((v) => !v)}
                    className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 transition-colors ${
                      showAlertsSeries
                        ? "border-amber-400/50 bg-amber-50 text-amber-800 font-medium"
                        : "border-slate-200 text-slate-400"
                    }`}
                  >
                    <span className="h-0.5 w-3.5 border-t-2 border-dashed border-amber-600 inline-block" />
                    Alerts
                  </button>
                </div>
              </div>

              <div className="mt-3 relative w-full">
                {hoveredBucketIdx !== null && timeBuckets[hoveredBucketIdx] && (
                  <div className="mb-1.5 inline-flex items-center gap-2 rounded-md border border-[#E2E8F0] dark:border-slate-700 bg-[#F8FAFC] dark:bg-slate-800 px-2.5 py-1 text-[11px] text-slate-700 dark:text-slate-200">
                    <span className="font-semibold">{timeBuckets[hoveredBucketIdx].label}:</span>
                    <span className="text-[#0F766E] font-medium tabular-nums">
                      {timeBuckets[hoveredBucketIdx].events.toLocaleString()} events
                    </span>
                    <span className="text-slate-400">·</span>
                    <span className="text-amber-700 dark:text-amber-300 font-medium tabular-nums">
                      {timeBuckets[hoveredBucketIdx].alerts.toLocaleString()} alerts
                    </span>
                  </div>
                )}

                <svg
                  viewBox={`0 0 ${svgChart.w} ${svgChart.h}`}
                  className="w-full h-48 sm:h-52 overflow-visible"
                  role="img"
                  aria-label="Audit activity over time chart"
                  onMouseLeave={() => setHoveredBucketIdx(null)}
                >
                  <defs>
                    <linearGradient id="vxTrendFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#0F766E" stopOpacity="0.22" />
                      <stop offset="100%" stopColor="#0F766E" stopOpacity="0.01" />
                    </linearGradient>
                  </defs>
                  {svgChart.yTicks.map((t) => (
                    <g key={t.label + t.y}>
                      <line
                        x1="44"
                        y1={t.y}
                        x2="662"
                        y2={t.y}
                        stroke="#E2E8F0"
                        strokeDasharray="3 3"
                        strokeWidth="1"
                      />
                      <text x="36" y={t.y + 3} textAnchor="end" fontSize="10" fill="#64748B">
                        {t.label}
                      </text>
                    </g>
                  ))}
                  {showEventsSeries && svgChart.eventsArea && (
                    <path d={svgChart.eventsArea} fill="url(#vxTrendFill)" />
                  )}
                  {showAlertsSeries && svgChart.alertsLine && (
                    <path
                      d={svgChart.alertsLine}
                      fill="none"
                      stroke="#D97706"
                      strokeWidth="1.75"
                      strokeDasharray="4 3"
                      strokeLinecap="round"
                    />
                  )}
                  {showEventsSeries && svgChart.eventsLine && (
                    <path
                      d={svgChart.eventsLine}
                      fill="none"
                      stroke="#0F766E"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                    />
                  )}
                  {hoveredBucketIdx !== null && svgChart.eventPts[hoveredBucketIdx] && (
                    <line
                      x1={svgChart.eventPts[hoveredBucketIdx].x}
                      y1={svgChart.padT}
                      x2={svgChart.eventPts[hoveredBucketIdx].x}
                      y2={svgChart.padT + svgChart.innerH}
                      stroke="#CBD5E1"
                      strokeWidth="1"
                    />
                  )}
                  {svgChart.eventPts.map((pt, i) => {
                    const active = hoveredBucketIdx === i;
                    return (
                      <g
                        key={timeBuckets[i].label}
                        className="cursor-pointer"
                        onMouseEnter={() => setHoveredBucketIdx(i)}
                      >
                        <rect
                          x={pt.x - 28}
                          y={svgChart.padT}
                          width="56"
                          height={svgChart.innerH + 22}
                          fill="transparent"
                        />
                        {showEventsSeries && (
                          <circle
                            cx={pt.x}
                            cy={pt.y}
                            r={active ? 5.5 : 3.5}
                            fill={active ? "#102B3F" : "#0F766E"}
                            stroke="#FFFFFF"
                            strokeWidth="1.5"
                          />
                        )}
                        {showAlertsSeries && svgChart.alertPts[i] && (
                          <circle
                            cx={svgChart.alertPts[i].x}
                            cy={svgChart.alertPts[i].y}
                            r={active ? 4.5 : 2.5}
                            fill="#D97706"
                            stroke="#FFFFFF"
                            strokeWidth="1"
                          />
                        )}
                        <text x={pt.x} y={svgChart.h - 6} textAnchor="middle" fontSize="10" fill="#64748B">
                          {timeBuckets[i].label}
                        </text>
                      </g>
                    );
                  })}
                </svg>
              </div>
            </div>

            <div className="lg:col-span-4 vx-card vx-card-pad flex flex-col justify-between gap-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="vx-section-title">Connected Systems Volume</h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Click a system to inspect logs & inventory
                  </p>
                </div>
                <Link href="/systems" className="vx-btn-secondary h-7 text-[11px] shrink-0">
                  Manage
                </Link>
              </div>

              {systemBars.length === 0 ? (
                <EmptyState
                  icon={<Server className="h-5 w-5" />}
                  title="No connected systems"
                  description="Add a connector under Connected Systems to start collecting logs."
                />
              ) : (
                <div className="space-y-2.5 flex-1">
                  {systemBars.map((sys) => {
                    const widthPct = Math.max(4, Math.round((sys.count / maxSystemCount) * 100));
                    const isOnline = sys.status === "active" || sys.status === "registered";
                    return (
                      <Link
                        key={sys.id}
                        href={`/systems/${sys.id}`}
                        className="block rounded-md border border-transparent hover:border-[#E2E8F0] dark:hover:border-slate-800 hover:bg-[#F8FAFC] dark:hover:bg-slate-800/40 p-2 -mx-2 transition-colors"
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="inline-flex items-center gap-2 min-w-0">
                            <span
                              className={`h-2 w-2 rounded-full shrink-0 ${isOnline ? "bg-[#0F766E]" : "bg-amber-500"}`}
                              title={`Status: ${sys.status}`}
                            />
                            <span className="font-medium text-slate-800 dark:text-slate-100 truncate">
                              {sys.name}
                            </span>
                            <span className="text-[10px] uppercase tracking-wider text-slate-400 shrink-0">
                              {sys.systemType}
                            </span>
                          </span>
                          <span className="font-semibold tabular-nums text-slate-700 dark:text-slate-200 shrink-0">
                            {sys.count.toLocaleString()} <span className="text-slate-400 font-normal">({sys.pct}%)</span>
                          </span>
                        </div>
                        <div className="mt-1.5 h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-[#0F766E]"
                            style={{ width: `${widthPct}%` }}
                          />
                        </div>
                      </Link>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Row 4: Live Operational Workspace (Recent Activity + Triage Queue & Top Fields) */}
          <div className="grid grid-cols-1 lg:grid-cols-12 vx-grid-adaptive">
            <div className="lg:col-span-7 vx-card overflow-hidden flex flex-col">
              <div className="vx-card-pad border-b border-[#E2E8F0] dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Activity className="h-4 w-4 text-[#0F766E]" />
                  <h2 className="vx-section-title">Recent Audit Activity</h2>
                </div>
                <div className="flex items-center gap-2 flex-1 sm:flex-initial justify-end">
                  <div className="relative w-full sm:w-56">
                    <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="search"
                      value={activitySearch}
                      onChange={(e) => setActivitySearch(e.target.value)}
                      placeholder="Filter actor, field, record..."
                      aria-label="Filter recent audit activity"
                      className="vx-input h-7 pl-8 text-xs"
                    />
                  </div>
                  <Link href="/events" className="text-xs font-medium text-[#0F766E] hover:underline shrink-0">
                    View all
                  </Link>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead className="vx-thead">
                    <tr>
                      <th className="py-2 px-3">When</th>
                      <th className="py-2 px-3">Actor</th>
                      <th className="py-2 px-3">Component / Record</th>
                      <th className="py-2 px-3">Field Change</th>
                    </tr>
                  </thead>
                  <tbody className="text-xs">
                    {visibleActivityEvents.map((ev) => {
                      const field = ev.field_name?.trim() || ev.property_name?.trim() || "—";
                      const oldV = formatShortValue(ev.old_value);
                      const newV = formatShortValue(ev.new_value);
                      return (
                        <tr
                          key={ev.id}
                          onClick={() => setInspectedEvent(ev)}
                          className="vx-tr cursor-pointer"
                          title="Click to inspect full event details"
                        >
                          <td className="py-2 px-3 text-slate-500 whitespace-nowrap tabular-nums">
                            {formatTimeAgo(ev.ts || ev.observed_at)}
                          </td>
                          <td className="py-2 px-3 font-medium text-slate-800 dark:text-slate-200 truncate max-w-[140px]">
                            {ev.actor_name || ev.actor_id || "system"}
                          </td>
                          <td className="py-2 px-3 text-slate-600 dark:text-slate-300 truncate max-w-[170px]">
                            {ev.component_name || ev.event_type}
                            {ev.record_id ? <span className="text-slate-400"> · {ev.record_id}</span> : null}
                          </td>
                          <td className="py-2 px-3 font-mono text-[11px] text-slate-600 dark:text-slate-300 truncate max-w-[200px]">
                            <span className="text-slate-500">{field}</span>
                            {oldV !== "—" || newV !== "—" ? (
                              <span className="ml-1.5 text-[#0F766E]">{oldV} → {newV}</span>
                            ) : null}
                          </td>
                        </tr>
                      );
                    })}
                    {visibleActivityEvents.length === 0 && (
                      <tr>
                        <td colSpan={4} className="py-8 text-center text-xs text-slate-400">
                          {activitySearch
                            ? "No matching audit events for your search."
                            : "No audit events recorded for the selected filters."}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="lg:col-span-5 flex flex-col vx-grid-adaptive">
              <div className="vx-card vx-card-pad space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <ShieldAlert className="h-4 w-4 text-amber-600" />
                    <h2 className="vx-section-title">Active Alerts Queue</h2>
                  </div>
                  <Link href="/findings" className="text-xs font-medium text-[#0F766E] hover:underline">
                    Triage all ({openAlerts.length})
                  </Link>
                </div>
                {openAlerts.length === 0 ? (
                  <div className="rounded-md bg-[#F8FAFC] dark:bg-slate-800/50 p-3 text-xs text-slate-500 flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-[#0F766E] shrink-0" />
                    <span>No unresolved alerts in the current scope.</span>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {openAlerts.slice(0, 4).map((al) => {
                      const sevCls = SEVERITY_BADGE[al.severity.toLowerCase()] || SEVERITY_BADGE.low;
                      const isAcked = al.status === "acknowledged";
                      return (
                        <div
                          key={al.id}
                          className="flex items-center justify-between gap-2 rounded-md border border-[#E2E8F0] dark:border-slate-800 px-3 py-2 bg-white dark:bg-slate-900"
                        >
                          <Link href="/findings" className="flex items-center gap-2 min-w-0 flex-1">
                            <AlertTriangle
                              className={`h-3.5 w-3.5 shrink-0 ${
                                al.severity === "critical" || al.severity === "high"
                                  ? "text-rose-600"
                                  : "text-amber-600"
                              }`}
                            />
                            <div className="min-w-0">
                              <div className="text-xs font-medium text-slate-800 dark:text-slate-100 truncate">
                                {al.title || al.category || "Security Alert"}
                              </div>
                              <div className="text-[10px] text-slate-400">
                                {formatTimeAgo(al.created_at)} · {al.status}
                              </div>
                            </div>
                          </Link>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <span className={`text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded border ${sevCls}`}>
                              {al.severity}
                            </span>
                            {canAckAlert && !isAcked && (
                              <button
                                type="button"
                                disabled={ackingAlertId === al.id}
                                onClick={() => void handleAcknowledgeAlert(al.id)}
                                className="p-1 rounded border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-[#0F766E] hover:border-[#0F766E]/40"
                                title="Acknowledge alert"
                                aria-label="Acknowledge alert"
                              >
                                <Check className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="vx-card vx-card-pad space-y-3 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="vx-section-title">Top Modified Fields</h2>
                  <span className="text-[11px] text-slate-400">Click to inspect</span>
                </div>
                {topFields.length === 0 ? (
                  <p className="text-xs text-slate-400">No field-level changes in this window.</p>
                ) : (
                  <div className="space-y-2.5">
                    {topFields.map((item) => {
                      const pct = Math.max(8, Math.round((item.count / maxFieldCount) * 100));
                      return (
                        <Link
                          key={item.field}
                          href={`/events?field=${encodeURIComponent(item.field)}`}
                          className="block group space-y-1"
                        >
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-mono text-slate-700 dark:text-slate-200 group-hover:text-[#0F766E] truncate">
                              {item.field}
                            </span>
                            <span className="font-semibold tabular-nums text-slate-600 dark:text-slate-300">
                              {item.count.toLocaleString()}
                            </span>
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                            <div
                              className="h-full rounded-full bg-[#102B3F] dark:bg-[#0F766E] group-hover:bg-[#0F766E] transition-colors"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </Link>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        </>
      )}

      {/* Event Inspection Drawer */}
      <Drawer
        open={Boolean(inspectedEvent)}
        onClose={() => setInspectedEvent(null)}
        title={inspectedEvent?.component_name || inspectedEvent?.event_type || "Audit Event"}
        subtitle={inspectedEvent ? `${inspectedEvent.event_category} · ${inspectedEvent.event_source}` : undefined}
        footer={
          inspectedEvent && (
            <div className="flex items-center justify-end gap-2">
              <button type="button" onClick={() => setInspectedEvent(null)} className="vx-btn-secondary">
                Close
              </button>
              <Link href="/events" className="vx-btn-primary">
                <span>Open Audit Events</span>
                <ArrowUpRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          )
        }
      >
        {inspectedEvent && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3 rounded-lg border border-[#E2E8F0] p-3 bg-[#F8FAFC]">
              <div>
                <div className="text-[10px] uppercase tracking-wider text-slate-400">Actor</div>
                <div className="font-medium text-slate-900 mt-0.5">{inspectedEvent.actor_name || inspectedEvent.actor_id || "system"}</div>
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wider text-slate-400">Occurred</div>
                <div className="font-medium text-slate-900 mt-0.5 tabular-nums">
                  {new Date(getEventTime(inspectedEvent) || Date.now()).toLocaleString()}
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wider text-slate-400">Record ID</div>
                <div className="font-mono text-slate-800 mt-0.5 break-all">{inspectedEvent.record_id || "—"}</div>
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wider text-slate-400">Field</div>
                <div className="font-mono text-slate-800 mt-0.5">{inspectedEvent.field_name || inspectedEvent.property_name || "—"}</div>
              </div>
            </div>

            <div className="space-y-2">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Value Change</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div className="rounded-md border border-slate-200 p-2.5 bg-white">
                  <div className="text-[10px] uppercase text-slate-400 mb-1">Previous</div>
                  <pre className="font-mono text-[11px] text-slate-700 whitespace-pre-wrap break-all">
                    {formatShortValue(inspectedEvent.old_value)}
                  </pre>
                </div>
                <div className="rounded-md border border-[#0F766E]/30 p-2.5 bg-[#0F766E]/5">
                  <div className="text-[10px] uppercase text-[#0F766E] mb-1">New</div>
                  <pre className="font-mono text-[11px] text-slate-900 whitespace-pre-wrap break-all">
                    {formatShortValue(inspectedEvent.new_value)}
                  </pre>
                </div>
              </div>
            </div>
          </div>
        )}
      </Drawer>
    </div>
  );
}
