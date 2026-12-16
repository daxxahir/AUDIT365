"use client";

import React, { useEffect, useState } from "react";
import { PaginationBar } from "@/components/PaginationBar";
import { SortableTh, useTableSort } from "@/components/SortableTable";
import { apiFetch, type UserProfile } from "@/services/api";

function getUserSortValue(u: UserProfile, key: "display_name" | "email" | "status" | "roles") {
  if (key === "roles") return u.roles.join(", ");
  return u[key];
}

export default function AdminUsersPage() {
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [roleName, setRoleName] = useState("Auditor");
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(35);
  const { sort, toggleSort, sortedItems } = useTableSort(users, getUserSortValue, {
    onSortChange: () => setPage(0),
  });

  async function load() {
    setError(null);
    try {
      setUsers(await apiFetch<UserProfile[]>("/users"));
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
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create user");
    }
  }

  async function handleDelete(id: string, userEmail: string) {
    if (!window.confirm(`Delete user "${userEmail}"?`)) return;
    setError(null);
    try {
      await apiFetch(`/users/${id}`, { method: "DELETE" });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete user");
    }
  }

  return (
    <div className="space-y-6 max-w-5xl">
      <h1 className="text-2xl font-bold">Internal Users</h1>
      {error && <div className="rounded-lg border border-red-300 bg-red-50 dark:bg-red-950/40 p-3 text-sm text-red-700 dark:text-red-300">{error}</div>}

      <form onSubmit={handleCreate} className="grid gap-3 sm:grid-cols-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
        <input type="email" required placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm" />
        <input type="text" required placeholder="Display name" value={displayName} onChange={(e) => setDisplayName(e.target.value)} className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm" />
        <input type="password" required minLength={12} placeholder="Temp password (12+)" value={password} onChange={(e) => setPassword(e.target.value)} className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm" />
        <select value={roleName} onChange={(e) => setRoleName(e.target.value)} className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm">
          <option>Super Admin</option>
          <option>Audit Manager</option>
          <option>Senior Auditor</option>
          <option>Auditor</option>
          <option>Reviewer</option>
          <option>Viewer</option>
          <option>Security Admin</option>
        </select>
        <button type="submit" className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500">
          Create User
        </button>
      </form>

      <PaginationBar total={sortedItems.length} page={page} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={setPageSize} />
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
        <table className="w-full text-sm text-left">
          <thead className="border-b border-slate-200 dark:border-slate-800 text-xs uppercase text-slate-500">
            <tr>
              <SortableTh label="Name" sortKey="display_name" sort={sort} onSort={toggleSort} />
              <SortableTh label="Email" sortKey="email" sort={sort} onSort={toggleSort} />
              <SortableTh label="Status" sortKey="status" sort={sort} onSort={toggleSort} />
              <SortableTh label="Roles" sortKey="roles" sort={sort} onSort={toggleSort} />
              <th className="px-4 py-3">Action</th>
            </tr>
          </thead>
          <tbody>
            {sortedItems.slice(page * pageSize, (page + 1) * pageSize).map((u) => (
              <tr key={u.id} className="border-b border-slate-100 dark:border-slate-800/60">
                <td className="px-4 py-3 font-medium">{u.display_name}</td>
                <td className="px-4 py-3">{u.email}</td>
                <td className="px-4 py-3 capitalize">{u.status}</td>
                <td className="px-4 py-3">{u.roles.join(", ")}</td>
                <td className="px-4 py-3">
                  <button
                    type="button"
                    onClick={() => void handleDelete(u.id, u.email)}
                    className="rounded border border-red-400/50 px-2.5 py-1 text-xs text-red-400 hover:bg-red-500/10"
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
