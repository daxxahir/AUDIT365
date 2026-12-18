"use client";

import React, { useEffect, useMemo, useState } from "react";
import { Plus, Save, Search, Trash2 } from "lucide-react";
import { AlertBanner } from "@/components/AlertBanner";
import { useTableSort } from "@/components/SortableTable";
import { apiFetch, fetchCurrentUser } from "@/services/api";

interface RoleItem {
  id: string;
  name: string;
  description: string | null;
  is_system: boolean;
  permissions: string[];
}

interface PermissionItem {
  id: string;
  code: string;
  module: string;
  description: string | null;
}

function getRoleSortValue(r: RoleItem, key: "name" | "permissions") {
  if (key === "permissions") return r.permissions.length;
  return r.name;
}

export default function AdminRolesPage() {
  const [roles, setRoles] = useState<RoleItem[]>([]);
  const [allPerms, setAllPerms] = useState<PermissionItem[]>([]);
  const [canManage, setCanManage] = useState(false);
  const [selectedRoleId, setSelectedRoleId] = useState<string>("");
  const [draftPerms, setDraftPerms] = useState<Set<string>>(new Set());
  const [permFilter, setPermFilter] = useState("");
  const [newRoleName, setNewRoleName] = useState("");
  const [newRoleDesc, setNewRoleDesc] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const { sort, toggleSort, sortedItems } = useTableSort(roles, getRoleSortValue, {
    defaultSort: { key: "name", direction: "asc" },
  });

  async function load(preferRoleId?: string) {
    setError(null);
    try {
      const [roleList, permList, me] = await Promise.all([
        apiFetch<RoleItem[]>("/roles"),
        apiFetch<PermissionItem[]>("/permissions"),
        fetchCurrentUser().catch(() => null),
      ]);
      setRoles(roleList);
      setAllPerms(permList);
      setCanManage(Boolean(me?.permissions.includes("roles.manage")));
      const targetId = preferRoleId || selectedRoleId || roleList[0]?.id || "";
      const target = roleList.find((r) => r.id === targetId) || roleList[0];
      if (target) {
        setSelectedRoleId(target.id);
        setDraftPerms(new Set(target.permissions));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load roles");
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectedRole = useMemo(
    () => roles.find((r) => r.id === selectedRoleId) || null,
    [roles, selectedRoleId],
  );

  const groupedPerms = useMemo(() => {
    const q = permFilter.trim().toLowerCase();
    const groups = new Map<string, PermissionItem[]>();
    for (const p of allPerms) {
      if (q && !p.code.toLowerCase().includes(q) && !(p.description || "").toLowerCase().includes(q) && !p.module.toLowerCase().includes(q)) {
        continue;
      }
      const list = groups.get(p.module) || [];
      list.push(p);
      groups.set(p.module, list);
    }
    return Array.from(groups.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [allPerms, permFilter]);

  const isDirty = useMemo(() => {
    if (!selectedRole) return false;
    if (draftPerms.size !== selectedRole.permissions.length) return true;
    return selectedRole.permissions.some((p) => !draftPerms.has(p));
  }, [selectedRole, draftPerms]);

  function selectRole(role: RoleItem) {
    setSelectedRoleId(role.id);
    setDraftPerms(new Set(role.permissions));
    setMessage(null);
    setError(null);
  }

  function togglePerm(code: string) {
    if (!canManage) return;
    setDraftPerms((prev) => {
      const next = new Set(prev);
      if (next.has(code)) next.delete(code);
      else next.add(code);
      return next;
    });
  }

  function toggleModule(permsInModule: PermissionItem[]) {
    if (!canManage) return;
    const allSelected = permsInModule.every((p) => draftPerms.has(p.code));
    setDraftPerms((prev) => {
      const next = new Set(prev);
      for (const p of permsInModule) {
        if (allSelected) next.delete(p.code);
        else next.add(p.code);
      }
      return next;
    });
  }

  async function handleSavePermissions() {
    if (!selectedRole) return;
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      await apiFetch(`/roles/${selectedRole.id}/permissions`, {
        method: "PUT",
        body: JSON.stringify({ permission_codes: Array.from(draftPerms).sort() }),
      });
      setMessage(`Permissions updated for "${selectedRole.name}". Active sessions will refresh automatically.`);
      window.dispatchEvent(new Event("veridox-auth-changed"));
      await load(selectedRole.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save permissions");
    } finally {
      setSaving(false);
    }
  }

  async function handleCreateRole(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    try {
      const created = await apiFetch<RoleItem>("/roles", {
        method: "POST",
        body: JSON.stringify({
          name: newRoleName.trim(),
          description: newRoleDesc.trim() || null,
          permission_codes: [],
        }),
      });
      setNewRoleName("");
      setNewRoleDesc("");
      setMessage(`Created custom role "${created.name}".`);
      await load(created.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create role");
    }
  }

  async function handleDeleteRole(role: RoleItem) {
    if (!window.confirm(`Delete custom role "${role.name}"?`)) return;
    setError(null);
    setMessage(null);
    try {
      await apiFetch(`/roles/${role.id}`, { method: "DELETE" });
      setMessage(`Deleted role "${role.name}".`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete role");
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="vx-page-title">Dynamic Roles &amp; Permissions</h1>
          <p className="vx-page-subtitle">
            Create custom roles and toggle granular permissions in real time without requiring re-login.
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs">
          <span className="text-slate-500">Sort by:</span>
          <button
            type="button"
            onClick={() => toggleSort("name")}
            className={`rounded-lg border px-3 py-1.5 font-medium transition-colors ${
              sort?.key === "name"
                ? "border-indigo-600 bg-indigo-600 text-white shadow-sm"
                : "border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300"
            }`}
          >
            Name {sort?.key === "name" ? (sort.direction === "asc" ? "↑" : "↓") : ""}
          </button>
          <button
            type="button"
            onClick={() => toggleSort("permissions")}
            className={`rounded-lg border px-3 py-1.5 font-medium transition-colors ${
              sort?.key === "permissions"
                ? "border-indigo-600 bg-indigo-600 text-white shadow-sm"
                : "border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300"
            }`}
          >
            Permissions {sort?.key === "permissions" ? (sort.direction === "asc" ? "↑" : "↓") : ""}
          </button>
        </div>
      </div>

      {error && <AlertBanner variant="error">{error}</AlertBanner>}
      {message && <AlertBanner variant="success">{message}</AlertBanner>}

      {canManage && (
        <form onSubmit={handleCreateRole} className="vx-card grid gap-3 sm:grid-cols-3 p-4 items-end">
          <div>
            <label htmlFor="role-name" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">New Custom Role Name</label>
            <input id="role-name" required minLength={2} placeholder="e.g. Compliance Analyst" value={newRoleName} onChange={(e) => setNewRoleName(e.target.value)} className="vx-input" />
          </div>
          <div>
            <label htmlFor="role-desc" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Description</label>
            <input id="role-desc" placeholder="Scope and responsibilities" value={newRoleDesc} onChange={(e) => setNewRoleDesc(e.target.value)} className="vx-input" />
          </div>
          <button type="submit" className="vx-btn-primary h-[38px]">
            <Plus className="h-4 w-4" />
            <span>Create Role</span>
          </button>
        </form>
      )}

      <div className="grid gap-6 lg:grid-cols-12 items-start">
        <div className="lg:col-span-4 space-y-2">
          {sortedItems.map((r) => {
            const active = r.id === selectedRoleId;
            return (
              <div
                key={r.id}
                onClick={() => selectRole(r)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => e.key === "Enter" && selectRole(r)}
                className={`vx-card p-4 cursor-pointer transition-all ${
                  active ? "ring-2 ring-indigo-600 border-indigo-600" : "hover:border-slate-300 dark:hover:border-slate-700"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-sm text-slate-900 dark:text-slate-100">{r.name}</span>
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] font-mono text-slate-500">{r.permissions.length} perms</span>
                    {r.is_system ? (
                      <span className="text-[10px] font-medium rounded bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 px-1.5 py-0.5">
                        System
                      </span>
                    ) : (
                      canManage && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleDeleteRole(r);
                          }}
                          className="p-1 text-slate-400 hover:text-red-600"
                          title="Delete custom role"
                          aria-label={`Delete ${r.name}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )
                    )}
                  </div>
                </div>
                {r.description && <p className="text-xs text-slate-500 mt-1">{r.description}</p>}
              </div>
            );
          })}
        </div>

        <div className="lg:col-span-8 vx-card p-5 space-y-4">
          {selectedRole ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
                <div>
                  <h2 className="text-lg font-semibold">{selectedRole.name} — Permission Matrix</h2>
                  <p className="text-xs text-slate-500">{draftPerms.size} of {allPerms.length} permissions enabled</p>
                </div>
                <div className="flex items-center gap-2">
                  <div className="relative">
                    <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                    <input
                      type="text"
                      placeholder="Filter permissions..."
                      value={permFilter}
                      onChange={(e) => setPermFilter(e.target.value)}
                      className="vx-input pl-8 py-1.5 text-xs w-48"
                    />
                  </div>
                  {canManage && (
                    <button
                      type="button"
                      disabled={!isDirty || saving}
                      onClick={() => void handleSavePermissions()}
                      className="vx-btn-primary py-1.5 text-xs disabled:opacity-50"
                    >
                      <Save className="h-3.5 w-3.5" />
                      <span>{saving ? "Saving..." : isDirty ? "Save Changes" : "Saved"}</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="space-y-4">
                {groupedPerms.map(([moduleName, permsInMod]) => {
                  const allChecked = permsInMod.every((p) => draftPerms.has(p.code));
                  return (
                    <div key={moduleName} className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5 space-y-2.5">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                          {moduleName}
                        </span>
                        {canManage && (
                          <button
                            type="button"
                            onClick={() => toggleModule(permsInMod)}
                            className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
                          >
                            {allChecked ? "Clear all" : "Select all"}
                          </button>
                        )}
                      </div>
                      <div className="grid gap-2 sm:grid-cols-2">
                        {permsInMod.map((p) => {
                          const checked = draftPerms.has(p.code);
                          return (
                            <label
                              key={p.id}
                              className={`flex items-start gap-2.5 rounded-md border p-2 text-xs transition-colors ${
                                canManage ? "cursor-pointer" : "cursor-default"
                              } ${
                                checked
                                  ? "border-indigo-300 bg-indigo-50/50 dark:border-indigo-800 dark:bg-indigo-950/30"
                                  : "border-slate-200/70 dark:border-slate-800"
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                disabled={!canManage}
                                onChange={() => togglePerm(p.code)}
                                className="mt-0.5"
                              />
                              <div className="min-w-0">
                                <div className="font-mono font-medium text-slate-800 dark:text-slate-200">{p.code}</div>
                                {p.description && <div className="text-[11px] text-slate-500">{p.description}</div>}
                              </div>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          ) : (
            <p className="text-sm text-slate-500">Select a role to view or edit permissions.</p>
          )}
        </div>
      </div>
    </div>
  );
}
