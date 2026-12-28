"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Activity,
  CheckCircle2,
  LayoutDashboard,
  Plus,
  RefreshCw,
  Search,
  Server,
  Settings2,
  XCircle,
} from "lucide-react";
import { AlertBanner } from "@/components/AlertBanner";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { EmptyState, LoadingState } from "@/components/EmptyState";
import { PaginationBar } from "@/components/PaginationBar";
import { SortableTh, useTableSort } from "@/components/SortableTable";
import { StandardTabs } from "@/components/StandardTabs";
import { StatusBadge } from "@/components/StatusBadge";
import { useClientWorkspace } from "@/contexts/ClientContext";
import { apiFetch } from "@/services/api";

interface SystemItem {
  id: string;
  client_id: string;
  engagement_id: string;
  name: string;
  system_type: string;
  hosting_model: string;
  status: string;
  created_at: string;
}

interface ConnectorItem {
  id: string;
  system_id: string;
  connector_type: string;
  name: string;
  status: string;
}

interface AgentItem {
  id: string;
  system_id: string;
  os_type: string;
  hostname: string;
  agent_version: string;
  status: string;
  last_heartbeat_at: string | null;
}

type SystemTab = "overview" | "active" | "inactive" | "health" | "config";

const TABS: Array<{ id: SystemTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: "overview", label: "Overview", icon: LayoutDashboard },
  { id: "active", label: "Active Systems", icon: CheckCircle2 },
  { id: "inactive", label: "Inactive Systems", icon: XCircle },
  { id: "health", label: "Connection Health", icon: Activity },
  { id: "config", label: "Configuration", icon: Settings2 },
];

const INACTIVE_SYSTEM_STATUSES = new Set([
  "inactive",
  "disabled",
  "disconnected",
  "suspended",
  "archived",
  "revoked",
  "error",
  "failed",
  "offline",
]);

function isSystemActive(status: string): boolean {
  const s = (status || "").trim().toLowerCase();
  if (!s) return false;
  return !INACTIVE_SYSTEM_STATUSES.has(s);
}

function getSystemSortValue(
  s: SystemItem,
  key: "name" | "id" | "system_type" | "hosting_model" | "status",
) {
  return s[key];
}

function getConnectorSortValue(
  c: ConnectorItem,
  key: "name" | "connector_type" | "status",
) {
  return c[key];
}

export default function SystemsPage() {
  const { activeClientId, activeClient, isAllClients, workspaceVersion } = useClientWorkspace();
  const [activeTab, setActiveTab] = useState<SystemTab>("overview");
  const [items, setItems] = useState<SystemItem[]>([]);
  const [connectors, setConnectors] = useState<ConnectorItem[]>([]);
  const [agents, setAgents] = useState<AgentItem[]>([]);
  const [clients, setClients] = useState<Array<{ id: string; company_name: string }>>([]);
  const [loading, setLoading] = useState(true);

  // Filters
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("all");
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(35);

  // Register System form
  const [clientId, setClientId] = useState("");
  const [name, setName] = useState("");
  const [systemType, setSystemType] = useState("erp");
  const [hostingModel, setHostingModel] = useState("cloud");

  // Connector form
  const [connSystemId, setConnSystemId] = useState("");
  const [connType, setConnType] = useState("frappe");
  const [connName, setConnName] = useState("");
  const [connUrl, setConnUrl] = useState("");
  const [connSecret, setConnSecret] = useState("");
  const [zohoRegion, setZohoRegion] = useState("in");
  const [zohoClientId, setZohoClientId] = useState("");
  const [zohoClientSecret, setZohoClientSecret] = useState("");
  const [zohoTokenKind, setZohoTokenKind] = useState<"grant_code" | "refresh_token">("grant_code");
  const [zohoTokenOrCode, setZohoTokenOrCode] = useState("");
  const [showAllSystems, setShowAllSystems] = useState(false);

  // Agent form
  const [agentSysId, setAgentSysId] = useState("");
  const [agentOs, setAgentOs] = useState<"linux" | "windows">("linux");
  const [agentHost, setAgentHost] = useState("");
  const [enrolledToken, setEnrolledToken] = useState<string | null>(null);

  // Feedback & confirmation
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<SystemItem | null>(null);
  const [pendingRevoke, setPendingRevoke] = useState<AgentItem | null>(null);
  const [busyAction, setBusyAction] = useState(false);

  const clientMap = useMemo(() => new Map(clients.map((c) => [c.id, c.company_name])), [clients]);
  const systemMap = useMemo(() => new Map(items.map((s) => [s.id, s.name])), [items]);

  const activeSystems = useMemo(() => items.filter((s) => isSystemActive(s.status)), [items]);
  const inactiveSystems = useMemo(() => items.filter((s) => !isSystemActive(s.status)), [items]);

  const tabFilteredSystems = useMemo(() => {
    const base =
      activeTab === "active"
        ? activeSystems
        : activeTab === "inactive"
          ? inactiveSystems
          : items;
    const q = search.trim().toLowerCase();
    return base.filter((s) => {
      if (typeFilter !== "all" && s.system_type !== typeFilter) return false;
      if (q) {
        const clientName = clientMap.get(s.client_id) || "";
        const hay = `${s.name} ${s.id} ${s.system_type} ${s.hosting_model} ${clientName} ${s.status}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [activeTab, activeSystems, inactiveSystems, items, search, typeFilter, clientMap]);

  const {
    sort: sysSort,
    toggleSort: toggleSysSort,
    sortedItems: sortedSystems,
  } = useTableSort(tabFilteredSystems, getSystemSortValue, {
    onSortChange: () => setPage(0),
  });

  const {
    sort: connSort,
    toggleSort: toggleConnSort,
    sortedItems: sortedConnectors,
  } = useTableSort(connectors, getConnectorSortValue);

  const sysIdsWithConnector = useMemo(() => new Set(connectors.map((c) => c.system_id)), [connectors]);
  const availableSystems = useMemo(
    () => (showAllSystems ? items : items.filter((s) => !sysIdsWithConnector.has(s.id))),
    [showAllSystems, items, sysIdsWithConnector],
  );

  const uniqueTypes = useMemo(
    () => Array.from(new Set(items.map((s) => s.system_type))).sort(),
    [items],
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = !isAllClients ? `?client_id=${encodeURIComponent(activeClientId)}` : "";
      const [syss, cls, conns, ags] = await Promise.all([
        apiFetch<SystemItem[]>(`/systems${qs}`),
        apiFetch<Array<{ id: string; company_name: string }>>("/clients"),
        apiFetch<ConnectorItem[]>("/connectors"),
        apiFetch<AgentItem[]>("/agents").catch(() => [] as AgentItem[]),
      ]);
      const scopedSyss = isAllClients ? syss : syss.filter((s) => s.client_id === activeClientId);
      const scopedCls = isAllClients ? cls : cls.filter((c) => c.id === activeClientId);
      const allowedSysIds = new Set(scopedSyss.map((s) => s.id));
      const scopedConns = isAllClients ? conns : conns.filter((c) => allowedSysIds.has(c.system_id));
      const scopedAgs = isAllClients ? ags : ags.filter((a) => allowedSysIds.has(a.system_id));
      setItems(scopedSyss);
      setClients(scopedCls);
      setConnectors(scopedConns);
      setAgents(scopedAgs);
      setAgentSysId(scopedSyss[0]?.id || "");
      setClientId(!isAllClients ? activeClientId : scopedCls[0]?.id || "");
      const usedSyss = new Set(scopedConns.map((c) => c.system_id));
      const nextSys = scopedSyss.find((s) => !usedSyss.has(s.id));
      setConnSystemId(nextSys ? nextSys.id : "");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load systems");
    } finally {
      setLoading(false);
    }
  }, [activeClientId, isAllClients]);

  useEffect(() => {
    void load();
  }, [load, workspaceVersion]);

  function switchTab(next: SystemTab) {
    setActiveTab(next);
    setPage(0);
  }

  async function handleRegisterSystem(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    if (!clientId) {
      setError("Please select a client first.");
      return;
    }
    try {
      await apiFetch("/systems", {
        method: "POST",
        body: JSON.stringify({
          client_id: clientId,
          name,
          system_type: systemType,
          hosting_model: hostingModel,
        }),
      });
      setName("");
      setMessage("Connected system registered.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to register system");
    }
  }

  async function handleAddConnector(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    try {
      const isZohoBigin = connType === "zoho_bigin";
      const zohoDomain = zohoRegion === "ca" ? "zohoapis.ca" : `zohoapis.${zohoRegion}`;
      const configPayload = isZohoBigin
        ? { region: zohoRegion, base_url: connUrl || `https://www.${zohoDomain}` }
        : connUrl
          ? { base_url: connUrl }
          : {};
      let secretPayload: string | null = connSecret || null;
      if (isZohoBigin) {
        const cleanToken = zohoTokenOrCode.trim();
        const zohoCreds: Record<string, string> = {
          client_id: zohoClientId.trim(),
          client_secret: zohoClientSecret.trim(),
        };
        if (cleanToken) {
          zohoCreds[zohoTokenKind] = cleanToken;
        }
        secretPayload = JSON.stringify(zohoCreds);
      }

      await apiFetch("/connectors", {
        method: "POST",
        body: JSON.stringify({
          system_id: connSystemId,
          connector_type: connType,
          name: connName,
          config: configPayload,
          secret_payload: secretPayload,
        }),
      });
      setConnName("");
      setConnUrl("");
      setConnSecret("");
      setZohoClientId("");
      setZohoClientSecret("");
      setZohoTokenOrCode("");
      setMessage("Connector configured and credentials encrypted.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add connector");
    }
  }

  async function confirmDeleteSystem() {
    if (!pendingDelete) return;
    setBusyAction(true);
    setError(null);
    setMessage(null);
    try {
      await apiFetch(`/systems/${pendingDelete.id}`, { method: "DELETE" });
      setMessage(`System "${pendingDelete.name}" deleted.`);
      setPendingDelete(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete system");
    } finally {
      setBusyAction(false);
    }
  }

  async function handleEnrollAgent(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    setEnrolledToken(null);
    try {
      const res = await apiFetch<{ agent_id: string; agent_token: string }>("/agents/enroll", {
        method: "POST",
        body: JSON.stringify({ system_id: agentSysId, os_type: agentOs, hostname: agentHost }),
      });
      setAgentHost("");
      setEnrolledToken(res.agent_token);
      setMessage("Host agent enrolled. Copy the one-time agent token below.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to enroll agent");
    }
  }

  async function confirmRevokeAgent() {
    if (!pendingRevoke) return;
    setBusyAction(true);
    setError(null);
    setMessage(null);
    try {
      await apiFetch(`/agents/${pendingRevoke.id}/revoke`, { method: "POST" });
      setMessage(`Agent token for "${pendingRevoke.hostname}" revoked.`);
      setPendingRevoke(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to revoke agent");
    } finally {
      setBusyAction(false);
    }
  }

  function renderSystemsTable(rows: SystemItem[]) {
    if (rows.length === 0) {
      return (
        <EmptyState
          icon={<LayoutDashboard className="h-8 w-8" />}
          title="No systems match this view"
          description="Try adjusting your search or filter, or register a new connected system in Configuration."
          action={
            <button type="button" onClick={() => switchTab("config")} className="vx-btn-primary">
              <Plus className="h-4 w-4" />
              Add System
            </button>
          }
        />
      );
    }

    return (
      <>
        <div className="vx-table-wrap">
          <table className="w-full text-sm text-left">
            <thead className="vx-thead">
              <tr>
                <SortableTh label="System Name" sortKey="name" sort={sysSort} onSort={toggleSysSort} />
                <th className="px-4 py-3">Client</th>
                <SortableTh label="Type" sortKey="system_type" sort={sysSort} onSort={toggleSysSort} />
                <SortableTh label="Hosting" sortKey="hosting_model" sort={sysSort} onSort={toggleSysSort} />
                <SortableTh label="Status" sortKey="status" sort={sysSort} onSort={toggleSysSort} />
                <th className="px-4 py-3">Registered</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.slice(page * pageSize, (page + 1) * pageSize).map((s) => (
                <tr key={s.id} className="vx-tr">
                  <td className="px-4 py-3 font-medium">
                    <Link
                      href={`/systems/${s.id}`}
                      className="text-[#102B3F] dark:text-[#2dd4bf] hover:underline"
                    >
                      {s.name}
                    </Link>
                    <div className="font-mono text-[11px] text-slate-400 truncate max-w-[180px]" title={s.id}>
                      {s.id}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                    {clientMap.get(s.client_id) || "—"}
                  </td>
                  <td className="px-4 py-3 uppercase text-xs font-medium text-slate-700 dark:text-slate-300">
                    {s.system_type.replace(/_/g, " ")}
                  </td>
                  <td className="px-4 py-3 capitalize text-slate-600 dark:text-slate-300">
                    {s.hosting_model.replace(/_/g, " ")}
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge value={s.status} />
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-500 tabular-nums whitespace-nowrap">
                    {new Date(s.created_at).toLocaleDateString()}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center justify-end gap-2">
                      <Link href={`/systems/${s.id}`} className="vx-btn-accent-outline whitespace-nowrap">
                        Open Audit
                      </Link>
                      <button
                        type="button"
                        onClick={() => setPendingDelete(s)}
                        className="vx-btn-danger-outline"
                      >
                        Delete
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <PaginationBar
          total={rows.length}
          page={page}
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
        />
      </>
    );
  }

  return (
    <div className="vx-page-stack">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="vx-page-title">
            {activeClient ? `${activeClient.company_name} — Connected Systems` : "Connected Systems"}
          </h1>
          <p className="vx-page-subtitle">
            Monitor connected platforms, connector health, host agents, and integration configuration.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="vx-btn-secondary"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => switchTab("config")}
            className="vx-btn-primary text-xs"
          >
            <Plus className="h-4 w-4" />
            Add System
          </button>
        </div>
      </div>

      {/* Sub-tab navigation */}
      <StandardTabs
        ariaLabel="Connected systems sections"
        activeTab={activeTab}
        onTabChange={switchTab}
        tabs={TABS.map((tab) => ({
          id: tab.id,
          label: tab.label,
          icon: tab.icon,
          count:
            tab.id === "overview"
              ? items.length
              : tab.id === "active"
                ? activeSystems.length
                : tab.id === "inactive"
                  ? inactiveSystems.length
                  : tab.id === "health"
                    ? connectors.length + agents.length
                    : null,
        }))}
      />

      {error && <AlertBanner variant="error">{error}</AlertBanner>}
      {message && <AlertBanner variant="success">{message}</AlertBanner>}

      {loading && items.length === 0 ? (
        <LoadingState label="Loading connected systems..." />
      ) : (
        <>
          {activeTab === "overview" && (
            <div className="vx-page-stack">
              <div className="grid gap-4 grid-cols-2 lg:grid-cols-4">
                <div className="vx-card p-4">
                  <div className="flex items-center justify-between text-xs font-medium text-slate-500 uppercase tracking-wider">
                    <span>Total Systems</span>
                    <Server className="h-4 w-4 text-[#102B3F] dark:text-slate-300" />
                  </div>
                  <div className="mt-2 text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-50">
                    {items.length}
                  </div>
                  <div className="mt-1 text-xs text-slate-500">Across {clients.length} client(s)</div>
                </div>
                <div className="vx-card p-4">
                  <div className="flex items-center justify-between text-xs font-medium text-slate-500 uppercase tracking-wider">
                    <span>Active</span>
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                  </div>
                  <div className="mt-2 text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-50">
                    {activeSystems.length}
                  </div>
                  <div className="mt-1 text-xs text-slate-500">Connected &amp; active</div>
                </div>
                <div className="vx-card p-4">
                  <div className="flex items-center justify-between text-xs font-medium text-slate-500 uppercase tracking-wider">
                    <span>Inactive</span>
                    <XCircle className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                  </div>
                  <div className="mt-2 text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-50">
                    {inactiveSystems.length}
                  </div>
                  <div className="mt-1 text-xs text-slate-500">Disabled or disconnected</div>
                </div>
                <div className="vx-card p-4">
                  <div className="flex items-center justify-between text-xs font-medium text-slate-500 uppercase tracking-wider">
                    <span>Connectors / Agents</span>
                    <Activity className="h-4 w-4 text-[#0F766E]" />
                  </div>
                  <div className="mt-2 text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-50">
                    {connectors.length} / {agents.length}
                  </div>
                  <div className="mt-1 text-xs text-slate-500">Encrypted sync &amp; monitoring</div>
                </div>
              </div>

              <div className="flex items-center justify-between">
                <h2 className="vx-section-title">Registered Systems ({sortedSystems.length})</h2>
              </div>
              {renderSystemsTable(sortedSystems)}
            </div>
          )}

          {(activeTab === "active" || activeTab === "inactive") && (
            <div className="space-y-4">
              <div className="vx-card p-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                  <div className="relative flex-1 sm:flex-none sm:w-72">
                    <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                    <input
                      type="text"
                      aria-label="Search systems"
                      value={search}
                      onChange={(e) => {
                        setSearch(e.target.value);
                        setPage(0);
                      }}
                      placeholder="Search system, client, UUID..."
                      className="vx-input pl-8 text-xs"
                    />
                  </div>
                  <select
                    aria-label="Filter by system type"
                    value={typeFilter}
                    onChange={(e) => {
                      setTypeFilter(e.target.value);
                      setPage(0);
                    }}
                    className="vx-input w-full sm:w-44 text-xs"
                  >
                    <option value="all">All System Types</option>
                    {uniqueTypes.map((t) => (
                      <option key={t} value={t}>
                        {t.replace(/_/g, " ").toUpperCase()}
                      </option>
                    ))}
                  </select>
                </div>
                {(search || typeFilter !== "all") && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearch("");
                      setTypeFilter("all");
                      setPage(0);
                    }}
                    className="vx-btn-secondary text-xs"
                  >
                    Clear Filters
                  </button>
                )}
              </div>
              {renderSystemsTable(sortedSystems)}
            </div>
          )}

          {activeTab === "health" && (
            <div className="vx-page-stack">
              <div className="space-y-3">
                <h2 className="vx-section-title">Configured Connectors ({connectors.length})</h2>
                <div className="vx-table-wrap">
                  <table className="w-full text-sm text-left">
                    <thead className="vx-thead">
                      <tr>
                        <SortableTh label="Connector" sortKey="name" sort={connSort} onSort={toggleConnSort} />
                        <th className="px-4 py-3">System</th>
                        <SortableTh label="Type" sortKey="connector_type" sort={connSort} onSort={toggleConnSort} />
                        <SortableTh label="Status" sortKey="status" sort={connSort} onSort={toggleConnSort} />
                      </tr>
                    </thead>
                    <tbody>
                      {sortedConnectors.length === 0 ? (
                        <tr>
                          <td colSpan={4} className="px-4 py-8 text-center text-sm text-slate-500">
                            No connectors configured yet. Add one under Configuration.
                          </td>
                        </tr>
                      ) : (
                        sortedConnectors.map((c) => (
                          <tr key={c.id} className="vx-tr">
                            <td className="px-4 py-3 font-medium">{c.name}</td>
                            <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                              {systemMap.get(c.system_id) || "—"}
                            </td>
                            <td className="px-4 py-3 font-mono text-xs">{c.connector_type}</td>
                            <td className="px-4 py-3">
                              <StatusBadge value={c.status} />
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="space-y-3">
                <h2 className="vx-section-title">Host Monitoring Agents ({agents.length})</h2>
                <div className="vx-table-wrap">
                  <table className="w-full text-sm text-left">
                    <thead className="vx-thead">
                      <tr>
                        <th className="px-4 py-3">Hostname</th>
                        <th className="px-4 py-3">System</th>
                        <th className="px-4 py-3">OS</th>
                        <th className="px-4 py-3">Status</th>
                        <th className="px-4 py-3">Last Heartbeat</th>
                        <th className="px-4 py-3 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {agents.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="px-4 py-8 text-center text-sm text-slate-500">
                            No host monitoring agents enrolled yet.
                          </td>
                        </tr>
                      ) : (
                        agents.map((a) => (
                          <tr key={a.id} className="vx-tr">
                            <td className="px-4 py-3 font-medium">{a.hostname}</td>
                            <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                              {systemMap.get(a.system_id) || "—"}
                            </td>
                            <td className="px-4 py-3 uppercase text-xs">{a.os_type}</td>
                            <td className="px-4 py-3">
                              <StatusBadge value={a.status} />
                            </td>
                            <td className="px-4 py-3 text-xs text-slate-500 tabular-nums whitespace-nowrap">
                              {a.last_heartbeat_at ? new Date(a.last_heartbeat_at).toLocaleString() : "Never"}
                            </td>
                            <td className="px-4 py-3 text-right">
                              {a.status !== "revoked" && (
                                <button
                                  type="button"
                                  onClick={() => setPendingRevoke(a)}
                                  className="vx-btn-danger-outline"
                                >
                                  Revoke
                                </button>
                              )}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {activeTab === "config" && (
            <div className="vx-page-stack">
              <form onSubmit={handleRegisterSystem} className="vx-card space-y-3 p-4 sm:p-5">
                <div className="flex items-center gap-2 border-b border-slate-100 dark:border-slate-800 pb-2.5">
                  <Settings2 className="h-4 w-4 text-[#0F766E]" />
                  <h2 className="vx-section-title">Register Connected System</h2>
                </div>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5 items-end">
                  <div>
                    <label htmlFor="sys-client" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                      Client
                    </label>
                    <select id="sys-client" required value={clientId} onChange={(e) => setClientId(e.target.value)} className="vx-input">
                      <option value="">Select Client</option>
                      {clients.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.company_name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="sys-name" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                      System Name
                    </label>
                    <input id="sys-name" required placeholder="e.g. ERPNext-Prod" value={name} onChange={(e) => setName(e.target.value)} className="vx-input" />
                  </div>
                  <div>
                    <label htmlFor="sys-type" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                      System Type
                    </label>
                    <select id="sys-type" value={systemType} onChange={(e) => setSystemType(e.target.value)} className="vx-input">
                      <option value="erp">ERP</option>
                      <option value="database">Database</option>
                      <option value="crm">CRM</option>
                      <option value="custom_application">Custom Application</option>
                      <option value="api_platform">API Platform</option>
                      <option value="server">Server</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="sys-host" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                      Hosting Model
                    </label>
                    <select id="sys-host" value={hostingModel} onChange={(e) => setHostingModel(e.target.value)} className="vx-input">
                      <option value="cloud">Cloud</option>
                      <option value="on_premises">On-Premises</option>
                      <option value="hybrid">Hybrid</option>
                      <option value="private_cloud">Private Cloud</option>
                    </select>
                  </div>
                  <button type="submit" className="vx-btn-primary">
                    Register System
                  </button>
                </div>
              </form>

              <form onSubmit={handleAddConnector} className="vx-card space-y-3 p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-2.5">
                  <h2 className="vx-section-title">Configure Connector</h2>
                  <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
                    <span>{availableSystems.length} system(s) available</span>
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input type="checkbox" checked={showAllSystems} onChange={(e) => setShowAllSystems(e.target.checked)} />
                      <span>Show all systems</span>
                    </label>
                  </div>
                </div>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 items-end">
                  <div>
                    <label htmlFor="conn-sys" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                      System
                    </label>
                    <select id="conn-sys" required value={connSystemId} onChange={(e) => setConnSystemId(e.target.value)} className="vx-input">
                      <option value="">Select System</option>
                      {availableSystems.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="conn-type" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                      Connector Type
                    </label>
                    <select id="conn-type" value={connType} onChange={(e) => setConnType(e.target.value)} className="vx-input">
                      <option value="frappe">Frappe / ERPNext</option>
                      <option value="mariadb">MariaDB</option>
                      <option value="mysql">MySQL</option>
                      <option value="postgresql">PostgreSQL</option>
                      <option value="rest_api">Generic REST API</option>
                      <option value="zoho_bigin">Zoho Bigin</option>
                      <option value="zoho_crm">Zoho CRM</option>
                      <option value="sap">SAP</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="conn-name" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                      Connector Name
                    </label>
                    <input id="conn-name" required placeholder={connType === "zoho_bigin" ? "e.g. Zoho Bigin Prod" : "e.g. Prod Frappe Sync"} value={connName} onChange={(e) => setConnName(e.target.value)} className="vx-input" />
                  </div>
                  {connType === "zoho_bigin" ? (
                    <>
                      <div>
                        <label htmlFor="zoho-region" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                          Zoho Data Center
                        </label>
                        <select id="zoho-region" value={zohoRegion} onChange={(e) => setZohoRegion(e.target.value)} className="vx-input">
                          <option value="in">India (.in)</option>
                          <option value="com">US (.com)</option>
                          <option value="eu">Europe (.eu)</option>
                          <option value="com.au">Australia (.com.au)</option>
                          <option value="jp">Japan (.jp)</option>
                          <option value="ca">Canada (.ca)</option>
                          <option value="sa">Saudi Arabia (.sa)</option>
                          <option value="uk">UK (.uk)</option>
                        </select>
                      </div>
                      <div>
                        <label htmlFor="zoho-cid" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                          Client ID
                        </label>
                        <input id="zoho-cid" required placeholder="1000.XXXX..." value={zohoClientId} onChange={(e) => setZohoClientId(e.target.value)} className="vx-input" />
                      </div>
                      <div>
                        <label htmlFor="zoho-csec" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                          Client Secret
                        </label>
                        <input id="zoho-csec" type="password" required placeholder="Zoho Client Secret" value={zohoClientSecret} onChange={(e) => setZohoClientSecret(e.target.value)} className="vx-input" />
                      </div>
                      <div>
                        <label htmlFor="zoho-tok-kind" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                          Credential Type
                        </label>
                        <select id="zoho-tok-kind" value={zohoTokenKind} onChange={(e) => setZohoTokenKind(e.target.value as "grant_code" | "refresh_token")} className="vx-input">
                          <option value="grant_code">Self-Client Grant Code (one-time)</option>
                          <option value="refresh_token">Refresh Token (reusable)</option>
                        </select>
                      </div>
                      <div>
                        <label htmlFor="zoho-tok" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                          {zohoTokenKind === "grant_code" ? "Self-Client Grant Code" : "Refresh Token"}
                        </label>
                        <input id="zoho-tok" type="password" required placeholder="Paste grant code or refresh token" value={zohoTokenOrCode} onChange={(e) => setZohoTokenOrCode(e.target.value)} className="vx-input" />
                      </div>
                    </>
                  ) : (
                    <>
                      <div>
                        <label htmlFor="conn-url" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                          Target URL / Host
                        </label>
                        <input id="conn-url" placeholder="https://erp.example.com" value={connUrl} onChange={(e) => setConnUrl(e.target.value)} className="vx-input" />
                      </div>
                      <div>
                        <label htmlFor="conn-secret" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                          API Secret / Token
                        </label>
                        <input id="conn-secret" type="password" placeholder="key:secret or token" value={connSecret} onChange={(e) => setConnSecret(e.target.value)} className="vx-input" />
                      </div>
                    </>
                  )}
                  <button type="submit" className="vx-btn-primary">
                    Add Connector
                  </button>
                </div>
              </form>

              <form onSubmit={handleEnrollAgent} className="vx-card space-y-3 p-4 sm:p-5">
                <div className="border-b border-slate-100 dark:border-slate-800 pb-2.5">
                  <h2 className="vx-section-title">Enroll Host Monitoring Agent</h2>
                </div>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 items-end">
                  <div>
                    <label htmlFor="ag-sys" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                      System
                    </label>
                    <select id="ag-sys" required value={agentSysId} onChange={(e) => setAgentSysId(e.target.value)} className="vx-input">
                      <option value="">Select System</option>
                      {items.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="ag-os" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                      OS Type
                    </label>
                    <select id="ag-os" value={agentOs} onChange={(e) => setAgentOs(e.target.value as "linux" | "windows")} className="vx-input">
                      <option value="linux">Linux</option>
                      <option value="windows">Windows</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="ag-host" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                      Hostname
                    </label>
                    <input id="ag-host" required value={agentHost} onChange={(e) => setAgentHost(e.target.value)} className="vx-input" placeholder="e.g. prod-erp-01" />
                  </div>
                  <button type="submit" className="vx-btn-primary">
                    Enroll Agent
                  </button>
                </div>
                {enrolledToken && (
                  <AlertBanner variant="info">
                    One-time Agent Token (store securely):{" "}
                    <code className="font-mono font-semibold break-all">{enrolledToken}</code>
                  </AlertBanner>
                )}
              </form>
            </div>
          )}
        </>
      )}

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Delete Connected System"
        description={`Delete system "${pendingDelete?.name ?? ""}" and all of its associated connectors and events? This action cannot be undone.`}
        confirmLabel="Delete System"
        busy={busyAction}
        onConfirm={() => void confirmDeleteSystem()}
        onCancel={() => setPendingDelete(null)}
      />

      <ConfirmDialog
        open={Boolean(pendingRevoke)}
        title="Revoke Agent Token"
        description={`Revoke the monitoring agent token for "${pendingRevoke?.hostname ?? ""}"? The agent will immediately stop reporting heartbeats.`}
        confirmLabel="Revoke Token"
        busy={busyAction}
        onConfirm={() => void confirmRevokeAgent()}
        onCancel={() => setPendingRevoke(null)}
      />
    </div>
  );
}
