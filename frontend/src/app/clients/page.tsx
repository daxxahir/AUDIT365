"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { PaginationBar } from "@/components/PaginationBar";
import { SortableTh, useTableSort } from "@/components/SortableTable";
import { apiFetch } from "@/services/api";

interface ClientItem {
  id: string;
  client_code: string;
  company_name: string;
  industry: string | null;
  status: string;
  risk_classification: string;
  created_at: string;
}

function getClientSortValue(c: ClientItem, key: keyof ClientItem) {
  return c[key];
}

export default function ClientsPage() {
  const [clients, setClients] = useState<ClientItem[]>([]);
  const [clientCode, setClientCode] = useState("");
  const [companyName, setCompanyName] = useState("");
  const [industry, setIndustry] = useState("");
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(35);
  const [error, setError] = useState<string | null>(null);
  const { sort, toggleSort, sortedItems } = useTableSort(clients, getClientSortValue, {
    onSortChange: () => setPage(0),
  });

  async function load() {
    setError(null);
    try {
      setClients(await apiFetch<ClientItem[]>("/clients"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load clients");
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await apiFetch("/clients", {
        method: "POST",
        body: JSON.stringify({
          client_code: clientCode,
          company_name: companyName,
          industry: industry || null,
          status: "active",
        }),
      });
      setClientCode("");
      setCompanyName("");
      setIndustry("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create client");
    }
  }

  async function handleDelete(id: string, name: string) {
    if (!window.confirm(`Delete client "${name}" and its engagements/systems?`)) return;
    setError(null);
    try {
      await apiFetch(`/clients/${id}`, { method: "DELETE" });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete client");
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Clients</h1>
        <p className="text-xs text-slate-500 mt-1">Click any client to manage Contacts, Authorizations, and Engagements.</p>
      </div>
      {error && <div className="rounded-lg border border-red-300 bg-red-50 dark:bg-red-950/40 p-3 text-sm text-red-700 dark:text-red-300">{error}</div>}

      <form onSubmit={handleCreate} className="vx-card grid gap-3 sm:grid-cols-2 lg:grid-cols-4 p-4 items-end">
        <div>
          <label htmlFor="client-code" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Client Code</label>
          <input id="client-code" required placeholder="e.g. ACME" value={clientCode} onChange={(e) => setClientCode(e.target.value)} className="vx-input" />
        </div>
        <div>
          <label htmlFor="company-name" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Company Name</label>
          <input id="company-name" required placeholder="Company Name" value={companyName} onChange={(e) => setCompanyName(e.target.value)} className="vx-input" />
        </div>
        <div>
          <label htmlFor="client-industry" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Industry</label>
          <input id="client-industry" placeholder="Optional" value={industry} onChange={(e) => setIndustry(e.target.value)} className="vx-input" />
        </div>
        <button type="submit" className="vx-btn-primary h-[38px]">
          Add Client
        </button>
      </form>

      <PaginationBar total={sortedItems.length} page={page} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={setPageSize} />
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
        <table className="w-full text-sm text-left">
          <thead className="border-b border-slate-200 dark:border-slate-800 text-xs uppercase text-slate-500">
            <tr>
              <SortableTh label="Code" sortKey="client_code" sort={sort} onSort={toggleSort} />
              <SortableTh label="Company" sortKey="company_name" sort={sort} onSort={toggleSort} />
              <SortableTh label="Industry" sortKey="industry" sort={sort} onSort={toggleSort} />
              <SortableTh label="Status" sortKey="status" sort={sort} onSort={toggleSort} />
              <SortableTh label="Risk" sortKey="risk_classification" sort={sort} onSort={toggleSort} />
              <th className="px-4 py-3">Manage</th>
            </tr>
          </thead>
          <tbody>
            {sortedItems.slice(page * pageSize, (page + 1) * pageSize).map((c) => (
              <tr key={c.id} className="border-b border-slate-100 dark:border-slate-800/60 hover:bg-slate-50 dark:hover:bg-slate-800/40">
                <td className="px-4 py-3 font-mono text-xs">{c.client_code}</td>
                <td className="px-4 py-3 font-medium">
                  <Link href={`/clients/${c.id}`} className="text-indigo-600 dark:text-indigo-400 hover:underline">
                    {c.company_name}
                  </Link>
                </td>
                <td className="px-4 py-3">{c.industry || "—"}</td>
                <td className="px-4 py-3 capitalize">{c.status}</td>
                <td className="px-4 py-3 capitalize">{c.risk_classification}</td>
                <td className="px-4 py-3 flex items-center gap-2">
                  <Link
                    href={`/clients/${c.id}`}
                    className="vx-btn-accent-outline"
                  >
                    Contacts &amp; Auth
                  </Link>
                  <button
                    type="button"
                    onClick={() => void handleDelete(c.id, c.company_name)}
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
