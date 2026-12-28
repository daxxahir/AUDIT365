"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { Building2, Plus, Trash2 } from "lucide-react";
import { AlertBanner } from "@/components/AlertBanner";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Drawer } from "@/components/Drawer";
import { EmptyState, LoadingState } from "@/components/EmptyState";
import { PageHeader } from "@/components/PageHeader";
import { PaginationBar } from "@/components/PaginationBar";
import { SortableTh, useTableSort } from "@/components/SortableTable";
import { StatusBadge } from "@/components/StatusBadge";
import { useClientWorkspace } from "@/contexts/ClientContext";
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
  const { activeClientId, isAllClients, refreshClients } = useClientWorkspace();
  const [clients, setClients] = useState<ClientItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ClientItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [clientCode, setClientCode] = useState("");
  const [companyName, setCompanyName] = useState("");
  const [industry, setIndustry] = useState("");
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(35);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const { sort, toggleSort, sortedItems } = useTableSort(clients, getClientSortValue, {
    onSortChange: () => setPage(0),
  });

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const list = await apiFetch<ClientItem[]>("/clients");
      setClients(isAllClients ? list : list.filter((c) => c.id === activeClientId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load clients");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeClientId, isAllClients]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setMessage(null);
    try {
      await apiFetch("/clients", {
        method: "POST",
        body: JSON.stringify({
          client_code: clientCode.trim(),
          company_name: companyName.trim(),
          industry: industry.trim() || null,
          status: "active",
        }),
      });
      setClientCode("");
      setCompanyName("");
      setIndustry("");
      setCreateOpen(false);
      setMessage("Client registered.");
      await load();
      await refreshClients();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create client");
    } finally {
      setSubmitting(false);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    setError(null);
    setMessage(null);
    try {
      await apiFetch(`/clients/${deleteTarget.id}`, { method: "DELETE" });
      setMessage(`Deleted client "${deleteTarget.company_name}".`);
      setDeleteTarget(null);
      await load();
      await refreshClients();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete client");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="vx-page-stack">
      <PageHeader
        title="Clients"
        subtitle="Manage client organizations, contacts, authorizations, and connected systems."
        actions={
          <button type="button" onClick={() => setCreateOpen(true)} className="vx-btn-primary">
            <Plus className="h-3.5 w-3.5" />
            <span>Add Client</span>
          </button>
        }
      />

      {error && <AlertBanner variant="error">{error}</AlertBanner>}
      {message && <AlertBanner variant="success">{message}</AlertBanner>}

      {loading ? (
        <LoadingState label="Loading clients..." />
      ) : sortedItems.length === 0 ? (
        <EmptyState
          icon={<Building2 className="h-7 w-7" />}
          title="No clients registered yet"
          description="Add your first client organization to connect systems and schedule audit reports."
          action={
            <button type="button" onClick={() => setCreateOpen(true)} className="vx-btn-primary">
              <Plus className="h-3.5 w-3.5" />
              <span>Add Client</span>
            </button>
          }
        />
      ) : (
        <>
        <div className="vx-table-wrap">
          <table className="w-full text-[13px] text-left">
            <thead className="vx-thead">
              <tr>
                <SortableTh label="Code" sortKey="client_code" sort={sort} onSort={toggleSort} />
                <SortableTh label="Company" sortKey="company_name" sort={sort} onSort={toggleSort} />
                <SortableTh label="Industry" sortKey="industry" sort={sort} onSort={toggleSort} />
                <SortableTh label="Status" sortKey="status" sort={sort} onSort={toggleSort} />
                <SortableTh label="Risk" sortKey="risk_classification" sort={sort} onSort={toggleSort} />
                <th className="px-3.5 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {sortedItems.slice(page * pageSize, (page + 1) * pageSize).map((c) => (
                <tr key={c.id} className="vx-tr">
                  <td className="px-3.5 py-2.5 font-mono text-xs text-slate-600">{c.client_code}</td>
                  <td className="px-3.5 py-2.5 font-medium">
                    <Link href={`/clients/${c.id}`} className="text-[#102B3F] hover:underline">
                      {c.company_name}
                    </Link>
                  </td>
                  <td className="px-3.5 py-2.5 text-slate-600">{c.industry || "—"}</td>
                  <td className="px-3.5 py-2.5"><StatusBadge value={c.status} /></td>
                  <td className="px-3.5 py-2.5"><StatusBadge value={c.risk_classification} /></td>
                  <td className="px-3.5 py-2.5 text-right space-x-1.5 whitespace-nowrap">
                    <Link href={`/clients/${c.id}`} className="vx-btn-accent-outline">
                      Open Workspace
                    </Link>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(c)}
                      className="vx-btn-danger-outline"
                      aria-label={`Delete ${c.company_name}`}
                    >
                      <Trash2 className="h-3 w-3" />
                      <span>Delete</span>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <PaginationBar total={sortedItems.length} page={page} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={setPageSize} />
        </>
      )}

      <Drawer
        open={createOpen}
        onClose={() => !submitting && setCreateOpen(false)}
        title="Add Client Organization"
        subtitle="Register a new client for continuous monitoring and automated reporting."
        footer={
          <>
            <button type="button" onClick={() => setCreateOpen(false)} disabled={submitting} className="vx-btn-secondary">
              Cancel
            </button>
            <button type="submit" form="create-client-form" disabled={submitting} className="vx-btn-primary">
              {submitting ? "Saving..." : "Create Client"}
            </button>
          </>
        }
      >
        <form id="create-client-form" onSubmit={handleCreate} className="space-y-4">
          <div>
            <label htmlFor="client-code" className="block text-xs font-medium text-slate-700 mb-1">Client Code *</label>
            <input id="client-code" required placeholder="e.g. ACME" value={clientCode} onChange={(e) => setClientCode(e.target.value)} className="vx-input" />
          </div>
          <div>
            <label htmlFor="company-name" className="block text-xs font-medium text-slate-700 mb-1">Company Name *</label>
            <input id="company-name" required placeholder="e.g. Acme Corporation" value={companyName} onChange={(e) => setCompanyName(e.target.value)} className="vx-input" />
          </div>
          <div>
            <label htmlFor="client-industry" className="block text-xs font-medium text-slate-700 mb-1">Industry</label>
            <input id="client-industry" placeholder="e.g. Manufacturing, FinTech" value={industry} onChange={(e) => setIndustry(e.target.value)} className="vx-input" />
          </div>
        </form>
      </Drawer>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Client"
        description={
          deleteTarget
            ? `Delete "${deleteTarget.company_name}" and all associated systems and audit records? This action cannot be undone.`
            : ""
        }
        confirmLabel="Delete Client"
        busy={deleting}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
