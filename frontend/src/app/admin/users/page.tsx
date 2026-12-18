"use client";

import React, { useEffect, useState } from "react";
import { AlertBanner } from "@/components/AlertBanner";
import { PaginationBar } from "@/components/PaginationBar";
import { SortableTh, useTableSort } from "@/components/SortableTable";
import { StatusBadge } from "@/components/StatusBadge";
import { apiFetch, fetchCurrentUser, type UserProfile } from "@/services/api";

interface RoleOption {
  id: string;
  name: string;
}

function getUserSortValue(u: UserProfile, key: "display_name" | "email" | "status" | "roles") {
  if (key === "roles") return u.roles.join(", ");
  return u[key];
}

export default function AdminUsersPage() {
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [availableRoles, setAvailableRoles] = useState<RoleOption[]>([]);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [roleName, setRoleName] = useState("Auditor");

  // Inline edit state
  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [editStatus, setEditStatus] = useState<string>("active");
  const [editRoles, setEditRoles] = useState<Set<string>>(new Set());

  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(35);
  const { sort, toggleSort, sortedItems } = useTableSort(users, getUserSortValue, {
    onSortChange: () => setPage(0),
  });

  async function load() {
    setError(null);
    try {
      const [list, me, roleList] = await Promise.all([
        apiFetch<UserProfile[]>("/users"),
        fetchCurrentUser().catch(() => null),
        apiFetch<RoleOption[]>("/roles").catch(() => [] as RoleOption[]),
      ]);
      setUsers(list);
      setAvailableRoles(roleList);
      if (me) setCurrentUserId(me.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load users");
    }
  }

  useEffect(() => {
    void load();
  }, []);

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
      setMessage("User created.");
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
      if (userId === currentUserId) {
        window.dispatchEvent(new Event("veridox-auth-changed"));
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update user");
    }
  }

  async function handleDelete(id: string, userEmail: string) {
    if (!window.confirm(`Delete user "${userEmail}"?`)) return;
    setError(null);
    setMessage(null);
    try {
      await apiFetch(`/users/${id}`, { method: "DELETE" });
      setMessage("User deleted.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete user");
    }
  }

  const roleChoices = availableRoles.length > 0
    ? availableRoles.map((r) => r.name)
    : ["Super Admin", "Audit Manager", "Senior Auditor", "Auditor", "Reviewer", "Viewer"];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="vx-page-title">Internal Users</h1>
        <p className="vx-page-subtitle">Manage internal auditor accounts and dynamic RBAC role assignments.</p>
      </div>
      {error && <AlertBanner variant="error">{error}</AlertBanner>}
      {message && <AlertBanner variant="success">{message}</AlertBanner>}

      <form onSubmit={handleCreate} className="vx-card grid gap-3 sm:grid-cols-2 lg:grid-cols-5 p-4 items-end">
        <div>
          <label htmlFor="user-email" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Email</label>
          <input id="user-email" type="email" required placeholder="auditor@veridox.internal" value={email} onChange={(e) => setEmail(e.target.value)} className="vx-input" />
        </div>
        <div>
          <label htmlFor="user-name" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Display Name</label>
          <input id="user-name" type="text" required placeholder="Full Name" value={displayName} onChange={(e) => setDisplayName(e.target.value)} className="vx-input" />
        </div>
        <div>
          <label htmlFor="user-pw" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Temp Password (12+)</label>
          <input id="user-pw" type="password" required minLength={12} placeholder="Strong password" value={password} onChange={(e) => setPassword(e.target.value)} className="vx-input" />
        </div>
        <div>
          <label htmlFor="user-role" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Initial Role</label>
          <select id="user-role" value={roleName} onChange={(e) => setRoleName(e.target.value)} className="vx-input">
            {roleChoices.map((r) => (
              <option key={r} value={r}>{r}</option>
            ))}
          </select>
        </div>
        <button type="submit" className="vx-btn-primary h-[38px]">
          Create User
        </button>
      </form>

      <PaginationBar total={sortedItems.length} page={page} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={setPageSize} />
      <div className="vx-table-wrap">
        <table className="w-full text-sm text-left">
          <thead className="vx-thead">
            <tr>
              <SortableTh label="Name" sortKey="display_name" sort={sort} onSort={toggleSort} />
              <SortableTh label="Email" sortKey="email" sort={sort} onSort={toggleSort} />
              <SortableTh label="Status" sortKey="status" sort={sort} onSort={toggleSort} />
              <SortableTh label="Roles" sortKey="roles" sort={sort} onSort={toggleSort} />
              <th className="px-4 py-3">Action</th>
            </tr>
          </thead>
          <tbody>
            {sortedItems.slice(page * pageSize, (page + 1) * pageSize).map((u) => {
              const isEditing = editingUserId === u.id;
              return (
                <tr key={u.id} className="vx-tr align-top">
                  <td className="px-4 py-3 font-medium">{u.display_name}</td>
                  <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{u.email}</td>
                  <td className="px-4 py-3">
                    {isEditing ? (
                      <select value={editStatus} onChange={(e) => setEditStatus(e.target.value)} className="vx-input py-1 text-xs">
                        <option value="active">active</option>
                        <option value="inactive">inactive</option>
                        <option value="locked">locked</option>
                      </select>
                    ) : (
                      <StatusBadge value={u.status} />
                    )}
                  </td>
                  <td className="px-4 py-3">
                    {isEditing ? (
                      <div className="flex flex-wrap gap-2">
                        {roleChoices.map((r) => (
                          <label key={r} className="inline-flex items-center gap-1 text-xs cursor-pointer">
                            <input type="checkbox" checked={editRoles.has(r)} onChange={() => toggleEditRole(r)} />
                            <span>{r}</span>
                          </label>
                        ))}
                      </div>
                    ) : (
                      u.roles.join(", ")
                    )}
                  </td>
                  <td className="px-4 py-3 flex flex-wrap items-center gap-2">
                    {isEditing ? (
                      <>
                        <button type="button" onClick={() => void handleSaveEdit(u.id)} className="vx-btn-primary py-1 text-xs">
                          Save
                        </button>
                        <button type="button" onClick={() => setEditingUserId(null)} className="vx-btn-accent-outline py-1 text-xs">
                          Cancel
                        </button>
                      </>
                    ) : (
                      <>
                        <button type="button" onClick={() => startEdit(u)} className="vx-btn-accent-outline">
                          Edit Roles
                        </button>
                        {currentUserId !== u.id && (
                          <button
                            type="button"
                            onClick={() => void handleDelete(u.id, u.email)}
                            className="vx-btn-danger-outline"
                          >
                            Delete
                          </button>
                        )}
                      </>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
