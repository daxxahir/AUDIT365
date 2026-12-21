"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Building2,
  Check,
  ChevronDown,
  Layers,
  Loader2,
  Pencil,
  Plus,
  Search,
  X,
} from "lucide-react";
import { AlertBanner } from "@/components/AlertBanner";
import { ALL_CLIENTS_ID, useClientWorkspace, type WorkspaceClient } from "@/contexts/ClientContext";
import { apiFetch } from "@/services/api";

export function ClientWorkspaceSelector() {
  const {
    clients,
    activeClientId,
    activeClient,
    isAllClients,
    loading,
    error,
    canCreateClient,
    canEditClient,
    selectClient,
    refreshClients,
  } = useClientWorkspace();

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [mounted, setMounted] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);

  // Create modal state
  const [createOpen, setCreateOpen] = useState(false);
  const [newCode, setNewCode] = useState("");
  const [newName, setNewName] = useState("");
  const [newIndustry, setNewIndustry] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // Edit modal state
  const [editOpen, setEditOpen] = useState(false);
  const [editName, setEditName] = useState("");
  const [editLegal, setEditLegal] = useState("");
  const [editIndustry, setEditIndustry] = useState("");
  const [editStatus, setEditStatus] = useState("active");
  const [editRisk, setEditRisk] = useState("medium");
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!open) return;
    setTimeout(() => searchRef.current?.focus(), 20);
    function onDocClick(e: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDocClick);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const filteredClients = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return clients;
    return clients.filter((c) =>
      `${c.company_name} ${c.client_code} ${c.industry || ""} ${c.status}`.toLowerCase().includes(q),
    );
  }, [clients, query]);

  function openEditModal() {
    if (!activeClient) return;
    setEditName(activeClient.company_name);
    setEditLegal(activeClient.legal_name || "");
    setEditIndustry(activeClient.industry || "");
    setEditStatus(activeClient.status);
    setEditRisk(activeClient.risk_classification);
    setEditError(null);
    setEditOpen(true);
    setOpen(false);
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setCreating(true);
    setCreateError(null);
    try {
      const created = await apiFetch<WorkspaceClient>("/clients", {
        method: "POST",
        body: JSON.stringify({
          client_code: newCode.trim(),
          company_name: newName.trim(),
          industry: newIndustry.trim() || null,
          status: "active",
        }),
      });
      setNewCode("");
      setNewName("");
      setNewIndustry("");
      setCreateOpen(false);
      await refreshClients(created.id);
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : "Failed to create client");
    } finally {
      setCreating(false);
    }
  }

  async function handleSaveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!activeClient) return;
    setSavingEdit(true);
    setEditError(null);
    try {
      await apiFetch<WorkspaceClient>(`/clients/${activeClient.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          company_name: editName.trim(),
          legal_name: editLegal.trim() || null,
          industry: editIndustry.trim() || null,
          status: editStatus,
          risk_classification: editRisk,
        }),
      });
      setEditOpen(false);
      await refreshClients(activeClient.id);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : "Failed to update client");
    } finally {
      setSavingEdit(false);
    }
  }

  const labelTitle = isAllClients ? "All Clients" : activeClient?.company_name || "Select Workspace";
  const labelSubtitle = isAllClients
    ? `${clients.length} authorized client${clients.length === 1 ? "" : "s"}`
    : activeClient?.industry || activeClient?.client_code || "Workspace";

  return (
    <div ref={rootRef} className="relative px-2.5 pt-2.5 pb-2 border-b border-[#E2E8F0] dark:border-slate-800">
      <div className="flex items-center justify-between gap-1 mb-1.5 px-0.5">
        <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
          Client Workspace
        </span>
        <div className="flex items-center gap-1">
          {canEditClient && activeClient && (
            <button
              type="button"
              onClick={openEditModal}
              className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-medium text-slate-500 hover:text-[#102B3F] dark:hover:text-[#2dd4bf] hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              title="Edit active client"
              aria-label="Edit active client"
            >
              <Pencil className="h-2.5 w-2.5" />
              <span>Edit</span>
            </button>
          )}
          {canCreateClient && (
            <button
              type="button"
              onClick={() => {
                setCreateError(null);
                setCreateOpen(true);
                setOpen(false);
              }}
              className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-semibold text-[#0F766E] hover:bg-[#0F766E]/10 transition-colors"
              title="Create new client workspace"
              aria-label="Create new client"
            >
              <Plus className="h-2.5 w-2.5" />
              <span>New</span>
            </button>
          )}
        </div>
      </div>

      <button
        type="button"
        onClick={() => setOpen((p) => !p)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="w-full flex items-center gap-2 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-[#F8FAFC] dark:bg-slate-800/70 hover:bg-[#F1F5F9] dark:hover:bg-slate-800 px-2.5 py-2 text-left transition-colors"
      >
        <div className="h-7 w-7 shrink-0 rounded-md bg-[#102B3F]/10 dark:bg-[#0F766E]/20 text-[#102B3F] dark:text-[#2dd4bf] flex items-center justify-center">
          {isAllClients ? <Layers className="h-3.5 w-3.5" /> : <Building2 className="h-3.5 w-3.5" />}
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-[12.5px] font-semibold text-slate-900 dark:text-slate-100 truncate leading-tight">
            {loading && clients.length === 0 ? "Loading..." : labelTitle}
          </div>
          <div className="text-[10.5px] text-slate-500 dark:text-slate-400 truncate leading-tight mt-0.5">
            {labelSubtitle}
          </div>
        </div>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-slate-400 transition-transform duration-150 ${
            open ? "rotate-180" : ""
          }`}
          aria-hidden="true"
        />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label="Select client workspace"
          className="absolute left-2.5 right-2.5 top-full mt-1 z-50 rounded-xl border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl overflow-hidden"
        >
          <div className="p-2 border-b border-slate-100 dark:border-slate-800">
            <div className="relative">
              <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2 top-2" />
              <input
                ref={searchRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search clients..."
                className="vx-input h-7.5 pl-7 text-xs"
              />
            </div>
          </div>

          <div className="max-h-64 overflow-y-auto py-1">
            {error ? (
              <div className="px-3 py-3 text-xs text-red-600 dark:text-red-400">{error}</div>
            ) : loading && clients.length === 0 ? (
              <div className="px-3 py-4 flex items-center justify-center gap-2 text-xs text-slate-500">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Loading...
              </div>
            ) : (
              <>
                {!query.trim() && (
                  <button
                    type="button"
                    role="option"
                    aria-selected={isAllClients}
                    onClick={() => {
                      selectClient(ALL_CLIENTS_ID);
                      setOpen(false);
                      setQuery("");
                    }}
                    className={`w-full flex items-center gap-2 px-3 py-2 text-left text-xs transition-colors ${
                      isAllClients
                        ? "bg-[#102B3F]/5 dark:bg-[#0F766E]/15 text-[#102B3F] dark:text-[#2dd4bf] font-semibold"
                        : "text-slate-700 dark:text-slate-200 hover:bg-[#F1F5F9] dark:hover:bg-slate-800"
                    }`}
                  >
                    <Layers className="h-3.5 w-3.5 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate">All Clients</div>
                      <div className="text-[10px] text-slate-400">Aggregate authorized view</div>
                    </div>
                    {isAllClients && <Check className="h-3.5 w-3.5 shrink-0" />}
                  </button>
                )}

                <div className="mt-1 pt-1 border-t border-slate-100 dark:border-slate-800">
                  <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Clients ({filteredClients.length})
                  </div>
                  {filteredClients.length === 0 ? (
                    <div className="px-3 py-3 text-xs text-slate-500 text-center">
                      No matching clients.
                    </div>
                  ) : (
                    filteredClients.map((c) => {
                      const active = activeClientId === c.id;
                      return (
                        <button
                          key={c.id}
                          type="button"
                          role="option"
                          aria-selected={active}
                          onClick={() => {
                            selectClient(c.id);
                            setOpen(false);
                            setQuery("");
                          }}
                          className={`w-full flex items-center gap-2 px-3 py-2 text-left text-xs transition-colors ${
                            active
                              ? "bg-[#102B3F]/5 dark:bg-[#0F766E]/15 text-[#102B3F] dark:text-[#2dd4bf] font-semibold"
                              : "text-slate-700 dark:text-slate-200 hover:bg-[#F1F5F9] dark:hover:bg-slate-800"
                          }`}
                        >
                          <Building2 className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                          <div className="min-w-0 flex-1">
                            <div className="truncate">{c.company_name}</div>
                            <div className="text-[10px] text-slate-400 truncate">
                              {c.industry || c.client_code}
                              {c.status !== "active" ? ` · ${c.status}` : ""}
                            </div>
                          </div>
                          {active && <Check className="h-3.5 w-3.5 shrink-0" />}
                        </button>
                      );
                    })
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Create Client Modal */}
      {mounted &&
        createOpen &&
        createPortal(
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Create Client Workspace">
            <div className="fixed inset-0 bg-slate-900/45" onClick={() => !creating && setCreateOpen(false)} />
            <div className="relative z-10 w-full max-w-md rounded-xl border border-[#E2E8F0] dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50">New Client Workspace</h2>
                <button type="button" onClick={() => setCreateOpen(false)} className="p-1 text-slate-400 hover:text-slate-700" aria-label="Close modal">
                  <X className="h-4 w-4" />
                </button>
              </div>
              {createError && <AlertBanner variant="error">{createError}</AlertBanner>}
              <form onSubmit={handleCreate} className="space-y-3">
                <div>
                  <label htmlFor="ws-new-code" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Client Code</label>
                  <input id="ws-new-code" required minLength={2} placeholder="e.g. ACME-01" value={newCode} onChange={(e) => setNewCode(e.target.value)} className="vx-input" />
                </div>
                <div>
                  <label htmlFor="ws-new-name" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Company Name</label>
                  <input id="ws-new-name" required minLength={2} placeholder="e.g. Acme Corporation" value={newName} onChange={(e) => setNewName(e.target.value)} className="vx-input" />
                </div>
                <div>
                  <label htmlFor="ws-new-ind" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Industry</label>
                  <input id="ws-new-ind" placeholder="e.g. Manufacturing, FinTech" value={newIndustry} onChange={(e) => setNewIndustry(e.target.value)} className="vx-input" />
                </div>
                <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <button type="button" onClick={() => setCreateOpen(false)} disabled={creating} className="vx-btn-secondary">Cancel</button>
                  <button type="submit" disabled={creating} className="vx-btn-primary">
                    {creating && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    Create Client
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body,
        )}

      {/* Edit Client Modal */}
      {mounted &&
        editOpen &&
        activeClient &&
        createPortal(
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Edit Client Workspace">
            <div className="fixed inset-0 bg-slate-900/45" onClick={() => !savingEdit && setEditOpen(false)} />
            <div className="relative z-10 w-full max-w-md rounded-xl border border-[#E2E8F0] dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50">Edit Client Workspace</h2>
                <button type="button" onClick={() => setEditOpen(false)} className="p-1 text-slate-400 hover:text-slate-700" aria-label="Close modal">
                  <X className="h-4 w-4" />
                </button>
              </div>
              {editError && <AlertBanner variant="error">{editError}</AlertBanner>}
              <form onSubmit={handleSaveEdit} className="space-y-3">
                <div>
                  <label htmlFor="ws-edit-name" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Company Name</label>
                  <input id="ws-edit-name" required minLength={2} value={editName} onChange={(e) => setEditName(e.target.value)} className="vx-input" />
                </div>
                <div>
                  <label htmlFor="ws-edit-legal" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Legal Name</label>
                  <input id="ws-edit-legal" value={editLegal} onChange={(e) => setEditLegal(e.target.value)} className="vx-input" />
                </div>
                <div>
                  <label htmlFor="ws-edit-ind" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Industry</label>
                  <input id="ws-edit-ind" value={editIndustry} onChange={(e) => setEditIndustry(e.target.value)} className="vx-input" />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="ws-edit-status" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Status</label>
                    <select id="ws-edit-status" value={editStatus} onChange={(e) => setEditStatus(e.target.value)} className="vx-input">
                      <option value="active">Active</option>
                      <option value="prospect">Prospect</option>
                      <option value="inactive">Inactive</option>
                      <option value="archived">Archived</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="ws-edit-risk" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Risk Level</label>
                    <select id="ws-edit-risk" value={editRisk} onChange={(e) => setEditRisk(e.target.value)} className="vx-input">
                      <option value="low">Low</option>
                      <option value="medium">Medium</option>
                      <option value="high">High</option>
                      <option value="critical">Critical</option>
                    </select>
                  </div>
                </div>
                <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <button type="button" onClick={() => setEditOpen(false)} disabled={savingEdit} className="vx-btn-secondary">Cancel</button>
                  <button type="submit" disabled={savingEdit} className="vx-btn-primary">
                    {savingEdit && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    Save Changes
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
