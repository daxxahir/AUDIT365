"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { PaginationBar } from "@/components/PaginationBar";
import { SortableTh, useTableSort } from "@/components/SortableTable";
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
  const [engagements, setEngagements] = useState<EngagementOption[]>([]);
  const [engagementId, setEngagementId] = useState("");
  const [name, setName] = useState("");
  const [systemType, setSystemType] = useState("erp");
  const [hostingModel, setHostingModel] = useState("cloud");

  // Connector form
  const [connSystemId, setConnSystemId] = useState("");
  const [connType, setConnType] = useState("frappe");
  const [connName, setConnName] = useState("");
  const [connUrl, setConnUrl] = useState("");
  const [connSecret, setConnSecret] = useState("");
  const [showAllEngagements, setShowAllEngagements] = useState(false);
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

  const engIdsWithSystem = new Set(items.map((s) => s.engagement_id));
  const sysIdsWithConnector = new Set(connectors.map((c) => c.system_id));
  const availableEngagements = showAllEngagements
    ? engagements
    : engagements.filter((e) => !engIdsWithSystem.has(e.id));
  const availableSystems = showAllSystems
    ? items
    : items.filter((s) => !sysIdsWithConnector.has(s.id));

  async function load() {
    setError(null);
    try {
      const [syss, engs, conns] = await Promise.all([
        apiFetch<SystemItem[]>("/systems"),
        apiFetch<EngagementOption[]>("/engagements"),
        apiFetch<ConnectorItem[]>("/connectors"),
      ]);
      setItems(syss);
      setEngagements(engs);
      setConnectors(conns);
      const usedEngs = new Set(syss.map((s) => s.engagement_id));
      const nextEng = engs.find((e) => !usedEngs.has(e.id));
      setEngagementId(nextEng ? nextEng.id : "");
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
    const eng = engagements.find((x) => x.id === engagementId);
    if (!eng) {
      setError("Please select an engagement first.");
      return;
    }
    try {
      await apiFetch("/systems", {
        method: "POST",
        body: JSON.stringify({
          client_id: eng.client_id,
          engagement_id: eng.id,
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
      await apiFetch("/connectors", {
        method: "POST",
        body: JSON.stringify({
          system_id: connSystemId,
          connector_type: connType,
          name: connName,
          config: connUrl ? { base_url: connUrl } : {},
          secret_payload: connSecret || null,
        }),
      });
      setConnName("");
      setConnUrl("");
      setConnSecret("");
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

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Connected Systems &amp; Connectors</h1>
        <p className="text-xs text-slate-500 mt-1">Register target systems under active engagements and configure their audit connectors.</p>
      </div>
      {error && <div className="rounded-lg border border-red-300 bg-red-50 dark:bg-red-950/40 p-3 text-sm text-red-700 dark:text-red-300">{error}</div>}
      {message && <div className="rounded-lg border border-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 p-3 text-sm text-emerald-700 dark:text-emerald-300">{message}</div>}

      <form onSubmit={handleRegisterSystem} className="vx-card space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
          <span>Showing {availableEngagements.length} engagement(s) without a registered system</span>
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input type="checkbox" checked={showAllEngagements} onChange={(e) => setShowAllEngagements(e.target.checked)} />
            <span>Show all engagements</span>
          </label>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5 items-end">
        <div>
          <label htmlFor="sys-eng" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Engagement</label>
          <select id="sys-eng" required value={engagementId} onChange={(e) => setEngagementId(e.target.value)} className="vx-input">
            <option value="">Select Engagement</option>
            {availableEngagements.map((e) => (
              <option key={e.id} value={e.id}>
                {e.title} ({e.status})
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

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
        <table className="w-full text-sm text-left">
          <thead className="border-b border-slate-200 dark:border-slate-800 text-xs uppercase text-slate-500">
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
            {sortedSystems.slice(page * pageSize, (page + 1) * pageSize).map((s) => (
              <tr key={s.id} className="border-b border-slate-100 dark:border-slate-800/60">
                <td className="px-4 py-3 font-medium">
                  <Link href={`/systems/${s.id}`} className="text-indigo-600 dark:text-indigo-400 hover:underline">
                    {s.name}
                  </Link>
                </td>
                <td className="px-4 py-3 font-mono text-xs">{s.id}</td>
                <td className="px-4 py-3 uppercase text-xs">{s.system_type}</td>
                <td className="px-4 py-3 capitalize">{s.hosting_model}</td>
                <td className="px-4 py-3 capitalize">{s.status}</td>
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
            ))}
          </tbody>
        </table>
      </div>

      <h2 className="text-lg font-semibold pt-2">Configure Connector</h2>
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
          <input id="conn-name" required placeholder="e.g. Prod Frappe Sync" value={connName} onChange={(e) => setConnName(e.target.value)} className="vx-input" />
        </div>
        <div>
          <label htmlFor="conn-url" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Target URL / Host</label>
          <input id="conn-url" placeholder="https://erp.example.com" value={connUrl} onChange={(e) => setConnUrl(e.target.value)} className="vx-input" />
        </div>
        <div>
          <label htmlFor="conn-secret" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">API Secret / Token</label>
          <input id="conn-secret" type="password" placeholder="key:secret or token" value={connSecret} onChange={(e) => setConnSecret(e.target.value)} className="vx-input" />
        </div>
        <button type="submit" className="vx-btn-primary h-[38px]">
          Add Connector
        </button>
        </div>
      </form>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
        <table className="w-full text-sm text-left">
          <thead className="border-b border-slate-200 dark:border-slate-800 text-xs uppercase text-slate-500">
            <tr>
              <SortableTh label="Connector" sortKey="name" sort={connSort} onSort={toggleConnSort} />
              <SortableTh label="Type" sortKey="connector_type" sort={connSort} onSort={toggleConnSort} />
              <SortableTh label="Status" sortKey="status" sort={connSort} onSort={toggleConnSort} />
            </tr>
          </thead>
          <tbody>
            {sortedConnectors.map((c) => (
              <tr key={c.id} className="border-b border-slate-100 dark:border-slate-800/60">
                <td className="px-4 py-3 font-medium">{c.name}</td>
                <td className="px-4 py-3 font-mono text-xs">{c.connector_type}</td>
                <td className="px-4 py-3 capitalize">{c.status}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
