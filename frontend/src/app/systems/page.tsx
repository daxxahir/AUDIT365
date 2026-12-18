"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { AlertBanner } from "@/components/AlertBanner";
import { PaginationBar } from "@/components/PaginationBar";
import { SortableTh, useTableSort } from "@/components/SortableTable";
import { StatusBadge } from "@/components/StatusBadge";
import { apiFetch } from "@/services/api";

interface EngagementOption {
  id: string;
  client_id: string;
  title: string;
  status: string;
}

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
  const [items, setItems] = useState<SystemItem[]>([]);
  const [connectors, setConnectors] = useState<ConnectorItem[]>([]);
  const [agents, setAgents] = useState<AgentItem[]>([]);
  const [clients, setClients] = useState<Array<{ id: string; company_name: string }>>([]);
  const [agentSysId, setAgentSysId] = useState("");
  const [agentOs, setAgentOs] = useState<"linux" | "windows">("linux");
  const [agentHost, setAgentHost] = useState("");
  const [enrolledToken, setEnrolledToken] = useState<string | null>(null);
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
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(35);

  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const {
    sort: sysSort,
    toggleSort: toggleSysSort,
    sortedItems: sortedSystems,
  } = useTableSort(items, getSystemSortValue, {
    onSortChange: () => setPage(0),
  });
  const {
    sort: connSort,
    toggleSort: toggleConnSort,
    sortedItems: sortedConnectors,
  } = useTableSort(connectors, getConnectorSortValue);

  const sysIdsWithConnector = new Set(connectors.map((c) => c.system_id));
  const availableSystems = showAllSystems
    ? items
    : items.filter((s) => !sysIdsWithConnector.has(s.id));

  async function load() {
    setError(null);
    try {
      const [syss, cls, conns, ags] = await Promise.all([
        apiFetch<SystemItem[]>("/systems"),
        apiFetch<Array<{ id: string; company_name: string }>>("/clients"),
        apiFetch<ConnectorItem[]>("/connectors"),
        apiFetch<AgentItem[]>("/agents").catch(() => [] as AgentItem[]),
      ]);
      setItems(syss);
      setClients(cls);
      setConnectors(conns);
      setAgents(ags);
      if (syss.length > 0 && !agentSysId) setAgentSysId(syss[0].id);
      if (cls.length > 0 && !clientId) setClientId(cls[0].id);
      const usedSyss = new Set(conns.map((c) => c.system_id));
      const nextSys = syss.find((s) => !usedSyss.has(s.id));
      setConnSystemId(nextSys ? nextSys.id : "");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load systems");
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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

  async function deleteSystem(id: string, sysName: string) {
    if (!window.confirm(`Delete system "${sysName}" and all its connectors/events?`)) return;
    setError(null);
    setMessage(null);
    try {
      await apiFetch(`/systems/${id}`, { method: "DELETE" });
      setMessage("System deleted.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete system");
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

  async function handleRevokeAgent(id: string) {
    setError(null);
    setMessage(null);
    try {
      await apiFetch(`/agents/${id}/revoke`, { method: "POST" });
      setMessage("Agent token revoked.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to revoke agent");
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="vx-page-title">Connected Systems &amp; Connectors</h1>
        <p className="vx-page-subtitle">Register target systems under active engagements and configure their audit connectors.</p>
      </div>
      {error && <AlertBanner variant="error">{error}</AlertBanner>}
      {message && <AlertBanner variant="success">{message}</AlertBanner>}

      <form onSubmit={handleRegisterSystem} className="vx-card space-y-3 p-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5 items-end">
        <div>
          <label htmlFor="sys-client" className="block text-xs font-medium text-slate-600 mb-1">Client</label>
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
          <label htmlFor="sys-name" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">System Name</label>
          <input id="sys-name" required placeholder="e.g. ERPNext-Prod" value={name} onChange={(e) => setName(e.target.value)} className="vx-input" />
        </div>
        <div>
          <label htmlFor="sys-type" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">System Type</label>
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
          <label htmlFor="sys-host" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Hosting Model</label>
          <select id="sys-host" value={hostingModel} onChange={(e) => setHostingModel(e.target.value)} className="vx-input">
            <option value="cloud">Cloud</option>
            <option value="on_premises">On-Premises</option>
            <option value="hybrid">Hybrid</option>
            <option value="private_cloud">Private Cloud</option>
          </select>
        </div>
        <button type="submit" className="vx-btn-primary h-[38px]">
          Register System
        </button>
        </div>
      </form>

      <div className="vx-table-wrap">
        <table className="w-full text-sm text-left">
          <thead className="vx-thead">
            <tr>
              <SortableTh label="System Name" sortKey="name" sort={sysSort} onSort={toggleSysSort} />
              <SortableTh label="System UUID (for AI/API)" sortKey="id" sort={sysSort} onSort={toggleSysSort} />
              <SortableTh label="Type" sortKey="system_type" sort={sysSort} onSort={toggleSysSort} />
              <SortableTh label="Hosting" sortKey="hosting_model" sort={sysSort} onSort={toggleSysSort} />
              <SortableTh label="Status" sortKey="status" sort={sysSort} onSort={toggleSysSort} />
              <th className="px-4 py-3">Audit</th>
            </tr>
          </thead>
          <tbody>
            {sortedSystems.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-sm text-slate-500 dark:text-slate-400">
                  No connected systems registered yet.
                </td>
              </tr>
            ) : (
              sortedSystems.slice(page * pageSize, (page + 1) * pageSize).map((s) => (
              <tr key={s.id} className="vx-tr">
                <td className="px-4 py-3 font-medium">
                  <Link href={`/systems/${s.id}`} className="text-indigo-600 dark:text-indigo-400 hover:underline">
                    {s.name}
                  </Link>
                </td>
                <td className="px-4 py-3 font-mono text-xs text-slate-600 dark:text-slate-400">{s.id}</td>
                <td className="px-4 py-3 uppercase text-xs font-medium">{s.system_type}</td>
                <td className="px-4 py-3 capitalize text-slate-600 dark:text-slate-300">{s.hosting_model.replace(/_/g, " ")}</td>
                <td className="px-4 py-3"><StatusBadge value={s.status} /></td>
                <td className="px-4 py-3 flex items-center gap-2">
                  <Link
                    href={`/systems/${s.id}`}
                    className="vx-btn-accent-outline"
                  >
                    Open Audit
                  </Link>
                  <button
                    type="button"
                    onClick={() => void deleteSystem(s.id, s.name)}
                    className="vx-btn-danger-outline"
                  >
                    Delete
                  </button>
                </td>
              </tr>
            ))
            )}
          </tbody>
        </table>
      </div>

      <h2 className="vx-section-title pt-2">Configure Connector</h2>
      <form onSubmit={handleAddConnector} className="vx-card space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
          <span>Showing {availableSystems.length} system(s) without a connector</span>
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input type="checkbox" checked={showAllSystems} onChange={(e) => setShowAllSystems(e.target.checked)} />
            <span>Show all systems</span>
          </label>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 items-end">
        <div>
          <label htmlFor="conn-sys" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">System</label>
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
          <label htmlFor="conn-type" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Connector Type</label>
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
          <label htmlFor="conn-name" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Connector Name</label>
          <input id="conn-name" required placeholder={connType === "zoho_bigin" ? "e.g. Zoho Bigin Prod" : "e.g. Prod Frappe Sync"} value={connName} onChange={(e) => setConnName(e.target.value)} className="vx-input" />
        </div>
        {connType === "zoho_bigin" ? (
          <>
            <div>
              <label htmlFor="zoho-region" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Zoho Data Center</label>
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
              <label htmlFor="zoho-cid" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Client ID</label>
              <input id="zoho-cid" required placeholder="1000.XXXX..." value={zohoClientId} onChange={(e) => setZohoClientId(e.target.value)} className="vx-input" />
            </div>
            <div>
              <label htmlFor="zoho-csec" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Client Secret</label>
              <input id="zoho-csec" type="password" required placeholder="Zoho Client Secret" value={zohoClientSecret} onChange={(e) => setZohoClientSecret(e.target.value)} className="vx-input" />
            </div>
            <div>
              <label htmlFor="zoho-tok-kind" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Credential Type</label>
              <select id="zoho-tok-kind" value={zohoTokenKind} onChange={(e) => setZohoTokenKind(e.target.value as "grant_code" | "refresh_token")} className="vx-input">
                <option value="grant_code">Self-Client Grant Code (one-time)</option>
                <option value="refresh_token">Refresh Token (reusable)</option>
              </select>
            </div>
            <div>
              <label htmlFor="zoho-tok" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                {zohoTokenKind === "grant_code" ? "Self-Client Grant Code" : "Refresh Token"}
              </label>
              <input id="zoho-tok" type="password" required placeholder="Paste code/token (scopes: ZohoBigin.modules.ALL,ZohoBigin.settings.ALL,ZohoBigin.users.READ)" value={zohoTokenOrCode} onChange={(e) => setZohoTokenOrCode(e.target.value)} className="vx-input" />
            </div>
          </>
        ) : (
          <>
            <div>
              <label htmlFor="conn-url" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Target URL / Host</label>
              <input id="conn-url" placeholder="https://erp.example.com" value={connUrl} onChange={(e) => setConnUrl(e.target.value)} className="vx-input" />
            </div>
            <div>
              <label htmlFor="conn-secret" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">API Secret / Token</label>
              <input id="conn-secret" type="password" placeholder="key:secret or token" value={connSecret} onChange={(e) => setConnSecret(e.target.value)} className="vx-input" />
            </div>
          </>
        )}
        <button type="submit" className="vx-btn-primary h-[38px]">
          Add Connector
        </button>
        </div>
      </form>

      <div className="vx-table-wrap">
        <table className="w-full text-sm text-left">
          <thead className="vx-thead">
            <tr>
              <SortableTh label="Connector" sortKey="name" sort={connSort} onSort={toggleConnSort} />
              <SortableTh label="Type" sortKey="connector_type" sort={connSort} onSort={toggleConnSort} />
              <SortableTh label="Status" sortKey="status" sort={connSort} onSort={toggleConnSort} />
            </tr>
          </thead>
          <tbody>
            {sortedConnectors.length === 0 ? (
              <tr>
                <td colSpan={3} className="px-4 py-8 text-center text-sm text-slate-500 dark:text-slate-400">
                  No connectors configured yet.
                </td>
              </tr>
            ) : (
              sortedConnectors.map((c) => (
                <tr key={c.id} className="vx-tr">
                  <td className="px-4 py-3 font-medium">{c.name}</td>
                  <td className="px-4 py-3 font-mono text-xs">{c.connector_type}</td>
                  <td className="px-4 py-3"><StatusBadge value={c.status} /></td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <h2 className="vx-section-title pt-2">Host Monitoring Agents ({agents.length})</h2>
      <form onSubmit={handleEnrollAgent} className="vx-card grid gap-3 sm:grid-cols-2 lg:grid-cols-4 p-4 items-end">
        <div>
          <label htmlFor="ag-sys" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">System</label>
          <select id="ag-sys" required value={agentSysId} onChange={(e) => setAgentSysId(e.target.value)} className="vx-input">
            <option value="">Select System</option>
            {items.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="ag-os" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">OS Type</label>
          <select id="ag-os" value={agentOs} onChange={(e) => setAgentOs(e.target.value as "linux" | "windows")} className="vx-input">
            <option value="linux">Linux</option>
            <option value="windows">Windows</option>
          </select>
        </div>
        <div>
          <label htmlFor="ag-host" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Hostname</label>
          <input id="ag-host" required value={agentHost} onChange={(e) => setAgentHost(e.target.value)} className="vx-input" placeholder="e.g. prod-erp-01" />
        </div>
        <button type="submit" className="vx-btn-primary h-[38px]">Enroll Agent</button>
      </form>
      {enrolledToken && (
        <AlertBanner variant="info">
          One-time Agent Token (store securely): <code className="font-mono font-semibold break-all">{enrolledToken}</code>
        </AlertBanner>
      )}
      <div className="vx-table-wrap">
        <table className="w-full text-sm text-left">
          <thead className="vx-thead">
            <tr>
              <th className="px-4 py-3">Hostname</th>
              <th className="px-4 py-3">OS</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Last Heartbeat</th>
              <th className="px-4 py-3">Action</th>
            </tr>
          </thead>
          <tbody>
            {agents.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-sm text-slate-500 dark:text-slate-400">
                  No host monitoring agents enrolled yet.
                </td>
              </tr>
            ) : (
              agents.map((a) => (
                <tr key={a.id} className="vx-tr">
                  <td className="px-4 py-3 font-medium">{a.hostname}</td>
                  <td className="px-4 py-3 uppercase text-xs">{a.os_type}</td>
                  <td className="px-4 py-3"><StatusBadge value={a.status} /></td>
                  <td className="px-4 py-3 text-xs text-slate-500 tabular-nums">
                    {a.last_heartbeat_at ? new Date(a.last_heartbeat_at).toLocaleString() : "Never"}
                  </td>
                  <td className="px-4 py-3">
                    {a.status !== "revoked" && (
                      <button type="button" onClick={() => void handleRevokeAgent(a.id)} className="vx-btn-danger-outline">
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
  );
}
