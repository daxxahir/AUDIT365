"use client";

import React, { useEffect, useState } from "react";
import { PaginationBar } from "@/components/PaginationBar";
import { SortableTh, useTableSort } from "@/components/SortableTable";
import { apiFetch } from "@/services/api";

interface ClientOption {
  id: string;
  client_code: string;
  company_name: string;
}

interface AuthOption {
  id: string;
  title: string;
  status: string;
}

interface EngagementItem {
  id: string;
  client_id: string;
  authorization_id: string | null;
  title: string;
  engagement_type: string;
  status: string;
  retention_days: number;
  created_at: string;
}

function getEngagementSortValue(
  e: EngagementItem,
  key: "title" | "engagement_type" | "status" | "retention_days",
) {
  return e[key];
}

export default function EngagementsPage() {
  const [items, setItems] = useState<EngagementItem[]>([]);
  const [clients, setClients] = useState<ClientOption[]>([]);
  const [auths, setAuths] = useState<AuthOption[]>([]);
  const [clientId, setClientId] = useState("");
  const [authId, setAuthId] = useState("");
  const [title, setTitle] = useState("");
  const [engType, setEngType] = useState("continuous");
  const [showAllClients, setShowAllClients] = useState(false);
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(35);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const { sort, toggleSort, sortedItems } = useTableSort(items, getEngagementSortValue, {
    onSortChange: () => setPage(0),
  });

  const completedClientIds = new Set(
    items.filter((e) => e.status === "active" || e.status === "completed").map((e) => e.client_id)
  );
  const availableClients = showAllClients
    ? clients
    : clients.filter((c) => !completedClientIds.has(c.id));

  async function load() {
    setError(null);
    try {
      const [engs, cls] = await Promise.all([
        apiFetch<EngagementItem[]>("/engagements"),
        apiFetch<ClientOption[]>("/clients"),
      ]);
      setItems(engs);
      setClients(cls);
      const doneSet = new Set(
        engs.filter((e) => e.status === "active" || e.status === "completed").map((e) => e.client_id)
      );
      const nextClient = cls.find((c) => !doneSet.has(c.id));
      setClientId(nextClient ? nextClient.id : "");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load engagements");
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!clientId) return;
    apiFetch<AuthOption[]>(`/clients/${clientId}/authorizations`)
      .then((list) => {
        setAuths(list);
        const approved = list.find((a) => a.status === "approved");
        setAuthId(approved ? approved.id : "");
      })
      .catch(() => setAuths([]));
  }, [clientId]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    try {
      await apiFetch("/engagements", {
        method: "POST",
        body: JSON.stringify({
          client_id: clientId,
          authorization_id: authId || null,
          engagement_type: engType,
          title,
        }),
      });
      setTitle("");
      setMessage("Engagement created.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create engagement");
    }
  }

  async function activateEngagement(id: string) {
    setError(null);
    setMessage(null);
    try {
      await apiFetch(`/engagements/${id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status: "active" }),
      });
      setMessage("Engagement activated.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to activate engagement");
    }
  }

  async function deleteEngagement(id: string, titleStr: string) {
    if (!window.confirm(`Delete engagement "${titleStr}"?`)) return;
    setError(null);
    setMessage(null);
    try {
      await apiFetch(`/engagements/${id}`, { method: "DELETE" });
      setMessage("Engagement deleted.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete engagement");
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Audit Engagements</h1>
        <p className="text-xs text-slate-500 mt-1">Create and activate authorized audit engagements per client.</p>
      </div>
      {error && <div className="rounded-lg border border-red-300 bg-red-50 dark:bg-red-950/40 p-3 text-sm text-red-700 dark:text-red-300">{error}</div>}
      {message && <div className="rounded-lg border border-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 p-3 text-sm text-emerald-700 dark:text-emerald-300">{message}</div>}

      <form onSubmit={handleCreate} className="space-y-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
        <div className="flex items-center justify-between text-xs text-slate-500">
          <span>Showing {availableClients.length} client(s) with incomplete engagement flow</span>
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input type="checkbox" checked={showAllClients} onChange={(e) => setShowAllClients(e.target.checked)} />
            <span>Show all clients</span>
          </label>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5 items-end">
        <div>
          <label htmlFor="eng-client" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Client</label>
          <select id="eng-client" required value={clientId} onChange={(e) => setClientId(e.target.value)} className="vx-input">
            <option value="">Select Client</option>
            {availableClients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.client_code} — {c.company_name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="eng-auth" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Authorization</label>
          <select id="eng-auth" value={authId} onChange={(e) => setAuthId(e.target.value)} className="vx-input">
            <option value="">No Authorization</option>
            {auths.map((a) => (
              <option key={a.id} value={a.id}>
                {a.title} ({a.status})
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="eng-type" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Type</label>
          <select id="eng-type" value={engType} onChange={(e) => setEngType(e.target.value)} className="vx-input">
            <option value="continuous">Continuous</option>
            <option value="configuration">Configuration</option>
            <option value="database">Database</option>
            <option value="application">Application</option>
            <option value="security">Security</option>
            <option value="infrastructure">Infrastructure</option>
            <option value="api">API</option>
          </select>
        </div>
        <div>
          <label htmlFor="eng-title" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Engagement Title</label>
          <input id="eng-title" required placeholder="e.g. FY26 Audit" value={title} onChange={(e) => setTitle(e.target.value)} className="vx-input" />
        </div>
        <button type="submit" className="vx-btn-primary h-[38px]">
          Create Engagement
        </button>
        </div>
      </form>

      <PaginationBar total={sortedItems.length} page={page} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={setPageSize} />
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
        <table className="w-full text-sm text-left">
          <thead className="border-b border-slate-200 dark:border-slate-800 text-xs uppercase text-slate-500">
            <tr>
              <SortableTh label="Title" sortKey="title" sort={sort} onSort={toggleSort} />
              <SortableTh label="Type" sortKey="engagement_type" sort={sort} onSort={toggleSort} />
              <SortableTh label="Status" sortKey="status" sort={sort} onSort={toggleSort} />
              <SortableTh label="Retention" sortKey="retention_days" sort={sort} onSort={toggleSort} />
              <th className="px-4 py-3">Action</th>
            </tr>
          </thead>
          <tbody>
            {sortedItems.slice(page * pageSize, (page + 1) * pageSize).map((e) => (
              <tr key={e.id} className="border-b border-slate-100 dark:border-slate-800/60">
                <td className="px-4 py-3 font-medium">{e.title}</td>
                <td className="px-4 py-3 capitalize">{e.engagement_type}</td>
                <td className="px-4 py-3 capitalize">{e.status}</td>
                <td className="px-4 py-3">{e.retention_days}d</td>
                <td className="px-4 py-3 flex gap-2">
                  {e.status === "draft" && (
                    <button
                      type="button"
                      onClick={() => void activateEngagement(e.id)}
                      className="rounded bg-emerald-600 px-2.5 py-1 text-xs text-white hover:bg-emerald-500"
                    >
                      Activate
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void deleteEngagement(e.id, e.title)}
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
    </div>
  );
}
