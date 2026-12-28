"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Plus, RefreshCw, Search, Shield, UserCheck, UserX, Users } from "lucide-react";
import { AlertBanner } from "@/components/AlertBanner";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { EmptyState, LoadingState } from "@/components/EmptyState";
import { PaginationBar } from "@/components/PaginationBar";
import { RoleManagementPanel } from "@/components/RoleManagementPanel";
import { SortableTh, useTableSort } from "@/components/SortableTable";
import { StandardTabs } from "@/components/StandardTabs";
import { StatusBadge } from "@/components/StatusBadge";
import { useAuth } from "@/contexts/AuthContext";
import { apiFetch, type UserProfile } from "@/services/api";

interface RoleOption {
  id: string;
  name: string;
}

type UsersTab = "users" | "roles";

function getUserSortValue(
  u: UserProfile,
  key: "display_name" | "email" | "status" | "roles" | "created_at",
) {
  if (key === "roles") return u.roles.join(", ");
  return u[key];
}

export default function AdminUsersPage() {
  const { user: currentUser, hasPermission } = useAuth();
  const canReadRoles = hasPermission("roles.read");
  const canCreateUsers = hasPermission("users.create");

  const [tab, setTab] = useState<UsersTab>("users");
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [availableRoles, setAvailableRoles] = useState<RoleOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  // Filters
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");

  // Create form toggle + fields
  const [showAddForm, setShowAddForm] = useState(false);
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [roleName, setRoleName] = useState("Auditor");

  // Inline edit state
  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [editStatus, setEditStatus] = useState<string>("active");
  const [editRoles, setEditRoles] = useState<Set<string>>(new Set());

  // Delete confirmation
  const [pendingDelete, setPendingDelete] = useState<UserProfile | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(35);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const initialTab = new URLSearchParams(window.location.search).get("tab");
    if (initialTab === "roles" && canReadRoles) {
      setTab("roles");
    }
  }, [canReadRoles]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [list, roleList] = await Promise.all([
        apiFetch<UserProfile[]>("/users"),
        canReadRoles ? apiFetch<RoleOption[]>("/roles").catch(() => [] as RoleOption[]) : Promise.resolve([] as RoleOption[]),
      ]);
      setUsers(list);
      setAvailableRoles(roleList);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load users");
    } finally {
      setLoading(false);
    }
  }, [canReadRoles]);

  useEffect(() => {
    void load();
  }, [load]);

  const stats = useMemo(() => {
    const total = users.length;
    const active = users.filter((u) => u.status === "active").length;
    const inactive = total - active;
    const admins = users.filter((u) =>
      u.roles.some((r) => r.toLowerCase().includes("admin")),
    ).length;
    return { total, active, inactive, admins };
  }, [users]);

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      if (statusFilter !== "all" && u.status !== statusFilter) return false;
      if (q) {
        const hay = `${u.display_name} ${u.email} ${u.roles.join(" ")} ${u.status}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [users, search, statusFilter]);

  const { sort, toggleSort, sortedItems } = useTableSort(filteredUsers, getUserSortValue, {
    onSortChange: () => setPage(0),
  });

  const roleChoices = useMemo(
    () =>
      availableRoles.length > 0
        ? availableRoles.map((r) => r.name)
        : ["Super Admin", "Audit Manager", "Senior Auditor", "Auditor", "Reviewer", "Viewer"],
    [availableRoles],
  );

  function switchTab(next: UsersTab) {
    setTab(next);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      if (next === "roles") url.searchParams.set("tab", "roles");
      else url.searchParams.delete("tab");
      window.history.replaceState({}, "", url.toString());
    }
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    try {
      await apiFetch("/users", {
        method: "POST",
        body: JSON.stringify({
          email,
          display_name: displayName,
          password,
          role_names: [roleName],
        }),
      });
      setEmail("");
      setDisplayName("");
      setPassword("");
      setShowAddForm(false);
      setMessage("User created successfully.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create user");
    }
  }

  function startEdit(u: UserProfile) {
    setEditingUserId(u.id);
    setEditStatus(u.status);
    setEditRoles(new Set(u.roles));
    setError(null);
    setMessage(null);
  }

  function toggleEditRole(rName: string) {
    setEditRoles((prev) => {
      const next = new Set(prev);
      if (next.has(rName)) next.delete(rName);
      else next.add(rName);
      return next;
    });
  }

  async function handleSaveEdit(userId: string) {
    setError(null);
    setMessage(null);
    try {
      await apiFetch(`/users/${userId}`, {
        method: "PATCH",
        body: JSON.stringify({
          status: editStatus,
          role_names: Array.from(editRoles),
        }),
      });
      setEditingUserId(null);
      setMessage("User roles and status updated in real time.");
      if (userId === currentUser?.id) {
        window.dispatchEvent(new Event("veridox-auth-changed"));
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update user");
    }
  }

  async function confirmDeleteUser() {
    if (!pendingDelete) return;
    setDeleting(true);
    setError(null);
    setMessage(null);
    try {
      await apiFetch(`/users/${pendingDelete.id}`, { method: "DELETE" });
      setMessage(`Deleted user "${pendingDelete.email}".`);
      setPendingDelete(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete user");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="vx-page-stack">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="vx-page-title">Users &amp; Access Management</h1>
          <p className="vx-page-subtitle">
            Manage internal users, roles, permissions, and account access from a unified console.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => void load()} disabled={loading} className="vx-btn-secondary">
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
          {tab === "users" && canCreateUsers && (
            <button
              type="button"
              onClick={() => setShowAddForm((prev) => !prev)}
              className="vx-btn-primary text-xs"
            >
              <Plus className="h-4 w-4" />
              {showAddForm ? "Close Form" : "Add User"}
            </button>
          )}
        </div>
      </div>

      {/* Metrics */}
      <div className="grid gap-4 grid-cols-2 lg:grid-cols-4">
        <div className="vx-card p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 uppercase tracking-wider">
            <span>Total Users</span>
            <Users className="h-4 w-4 text-[#102B3F] dark:text-slate-300" />
          </div>
          <div className="mt-2 text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-50">
            {stats.total}
          </div>
        </div>
        <div className="vx-card p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 uppercase tracking-wider">
            <span>Active</span>
            <UserCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
          </div>
          <div className="mt-2 text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-50">
            {stats.active}
          </div>
        </div>
        <div className="vx-card p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 uppercase tracking-wider">
            <span>Inactive</span>
            <UserX className="h-4 w-4 text-amber-600 dark:text-amber-400" />
          </div>
          <div className="mt-2 text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-50">
            {stats.inactive}
          </div>
        </div>
        <div className="vx-card p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 uppercase tracking-wider">
            <span>Administrators</span>
            <Shield className="h-4 w-4 text-[#0F766E]" />
          </div>
          <div className="mt-2 text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-50">
            {stats.admins}
          </div>
        </div>
      </div>

      {/* Tabs: Users | Roles & Permissions */}
      <StandardTabs
        ariaLabel="Users and access sections"
        activeTab={tab}
        onTabChange={switchTab}
        tabs={[
          { id: "users", label: "Users", count: users.length, icon: Users },
          ...(canReadRoles
            ? [
                {
                  id: "roles" as const,
                  label: "Roles & Permissions",
                  count: availableRoles.length > 0 ? availableRoles.length : null,
                  icon: Shield,
                },
              ]
            : []),
        ]}
      />

      {error && <AlertBanner variant="error">{error}</AlertBanner>}
      {message && <AlertBanner variant="success">{message}</AlertBanner>}

      {tab === "roles" && canReadRoles ? (
        <RoleManagementPanel onRolesChanged={() => void load()} />
      ) : (
        <div className="space-y-4">
          {showAddForm && canCreateUsers && (
            <form onSubmit={handleCreate} className="vx-card grid gap-3 sm:grid-cols-2 lg:grid-cols-5 p-4 items-end">
              <div>
                <label htmlFor="user-email" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Email
                </label>
                <input
                  id="user-email"
                  type="email"
                  required
                  placeholder="Enter internal email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="vx-input"
                />
              </div>
              <div>
                <label htmlFor="user-name" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Display Name
                </label>
                <input
                  id="user-name"
                  type="text"
                  required
                  placeholder="Full Name"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="vx-input"
                />
              </div>
              <div>
                <label htmlFor="user-pw" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Temp Password (12+)
                </label>
                <input
                  id="user-pw"
                  type="password"
                  required
                  minLength={12}
                  placeholder="Strong password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="vx-input"
                />
              </div>
              <div>
                <label htmlFor="user-role" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Initial Role
                </label>
                <select id="user-role" value={roleName} onChange={(e) => setRoleName(e.target.value)} className="vx-input">
                  {roleChoices.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </div>
              <button type="submit" className="vx-btn-primary">
                Create User
              </button>
            </form>
          )}

          <div className="vx-card p-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
              <div className="relative flex-1 sm:flex-none sm:w-72">
                <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                <input
                  type="text"
                  aria-label="Search users"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(0);
                  }}
                  placeholder="Search name, email, or role..."
                  className="vx-input pl-8 text-xs"
                />
              </div>
              <select
                aria-label="Filter by status"
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setPage(0);
                }}
                className="vx-input w-full sm:w-36 text-xs"
              >
                <option value="all">All Statuses</option>
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
                <option value="locked">Locked</option>
              </select>
            </div>
            {(search || statusFilter !== "all") && (
              <button
                type="button"
                onClick={() => {
                  setSearch("");
                  setStatusFilter("all");
                  setPage(0);
                }}
                className="vx-btn-secondary text-xs"
              >
                Clear Filters
              </button>
            )}
          </div>

          {loading && users.length === 0 ? (
            <LoadingState label="Loading internal users..." />
          ) : sortedItems.length === 0 ? (
            <EmptyState
              icon={<Users className="h-8 w-8" />}
              title="No users match your filter"
              description="Try adjusting your search or status filter."
            />
          ) : (
            <>
              <div className="vx-table-wrap">
                <table className="w-full text-sm text-left">
                  <thead className="vx-thead">
                    <tr>
                      <SortableTh label="Name" sortKey="display_name" sort={sort} onSort={toggleSort} />
                      <SortableTh label="Email" sortKey="email" sort={sort} onSort={toggleSort} />
                      <SortableTh label="Assigned Role" sortKey="roles" sort={sort} onSort={toggleSort} />
                      <SortableTh label="Status" sortKey="status" sort={sort} onSort={toggleSort} />
                      <SortableTh label="Created" sortKey="created_at" sort={sort} onSort={toggleSort} />
                      <th className="px-4 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sortedItems.slice(page * pageSize, (page + 1) * pageSize).map((u) => {
                      const isEditing = editingUserId === u.id;
                      return (
                        <tr key={u.id} className="vx-tr align-top">
                          <td className="px-4 py-3 font-medium text-slate-900 dark:text-slate-100">
                            {u.display_name}
                            {currentUser?.id === u.id && (
                              <span className="ml-2 text-[10px] font-medium rounded bg-[#0F766E]/10 text-[#0F766E] px-1.5 py-0.5">
                                You
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{u.email}</td>
                          <td className="px-4 py-3">
                            {isEditing ? (
                              <div className="flex flex-wrap gap-2">
                                {roleChoices.map((r) => (
                                  <label key={r} className="inline-flex items-center gap-1 text-xs cursor-pointer">
                                    <input
                                      type="checkbox"
                                      checked={editRoles.has(r)}
                                      onChange={() => toggleEditRole(r)}
                                    />
                                    <span>{r}</span>
                                  </label>
                                ))}
                              </div>
                            ) : (
                              <div className="flex flex-wrap gap-1">
                                {u.roles.length > 0 ? (
                                  u.roles.map((r) => (
                                    <span
                                      key={r}
                                      className="inline-flex items-center rounded bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-[11px] font-medium text-slate-700 dark:text-slate-300"
                                    >
                                      {r}
                                    </span>
                                  ))
                                ) : (
                                  <span className="text-xs text-slate-400">No role assigned</span>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            {isEditing ? (
                              <select
                                aria-label="Account status"
                                value={editStatus}
                                onChange={(e) => setEditStatus(e.target.value)}
                                className="vx-input h-8 text-xs w-28"
                              >
                                <option value="active">active</option>
                                <option value="inactive">inactive</option>
                                <option value="locked">locked</option>
                              </select>
                            ) : (
                              <StatusBadge value={u.status} />
                            )}
                          </td>
                          <td className="px-4 py-3 text-xs text-slate-500 tabular-nums whitespace-nowrap">
                            {new Date(u.created_at).toLocaleDateString()}
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex flex-wrap items-center justify-end gap-2">
                              {isEditing ? (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => void handleSaveEdit(u.id)}
                                    className="vx-btn-primary h-7 text-xs px-2.5"
                                  >
                                    Save
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditingUserId(null)}
                                    className="vx-btn-accent-outline"
                                  >
                                    Cancel
                                  </button>
                                </>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => startEdit(u)}
                                    className="vx-btn-accent-outline whitespace-nowrap"
                                  >
                                    Edit Access
                                  </button>
                                  {currentUser?.id !== u.id && (
                                    <button
                                      type="button"
                                      onClick={() => setPendingDelete(u)}
                                      className="vx-btn-danger-outline"
                                    >
                                      Delete
                                    </button>
                                  )}
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <PaginationBar
                total={sortedItems.length}
                page={page}
                pageSize={pageSize}
                onPageChange={setPage}
                onPageSizeChange={setPageSize}
              />
            </>
          )}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Delete User Account"
        description={`Delete internal user "${pendingDelete?.email ?? ""}"? This immediately revokes their access and cannot be undone.`}
        confirmLabel="Delete User"
        busy={deleting}
        onConfirm={() => void confirmDeleteUser()}
        onCancel={() => setPendingDelete(null)}
      />
    </div>
  );
}
