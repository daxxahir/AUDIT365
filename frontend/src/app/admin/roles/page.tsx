"use client";

import { useEffect, useState } from "react";
import { useTableSort } from "@/components/SortableTable";
import { apiFetch } from "@/services/api";

interface RoleItem {
  id: string;
  name: string;
  description: string | null;
  is_system: boolean;
  permissions: string[];
}

function getRoleSortValue(r: RoleItem, key: "name" | "permissions") {
  if (key === "permissions") return r.permissions.length;
  return r.name;
}

export default function AdminRolesPage() {
  const [roles, setRoles] = useState<RoleItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const { sort, toggleSort, sortedItems } = useTableSort(roles, getRoleSortValue, {
    defaultSort: { key: "name", direction: "asc" },
  });

  useEffect(() => {
    apiFetch<RoleItem[]>("/roles")
      .then(setRoles)
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load roles"));
  }, []);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Roles &amp; Permissions</h1>
          <p className="text-xs text-slate-500 mt-1">Review system RBAC roles and their granted permission scopes.</p>
        </div>
        <div className="flex items-center gap-2 text-xs">
          <span className="text-slate-500">Sort by:</span>
          <button
            type="button"
            onClick={() => toggleSort("name")}
            aria-pressed={sort?.key === "name"}
            className={`rounded-lg border px-3 py-1.5 font-medium transition-colors ${
              sort?.key === "name"
                ? "border-indigo-600 bg-indigo-600 text-white shadow-sm"
                : "border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700"
            }`}
          >
            Name {sort?.key === "name" ? (sort.direction === "asc" ? "↑" : "↓") : ""}
          </button>
          <button
            type="button"
            onClick={() => toggleSort("permissions")}
            aria-pressed={sort?.key === "permissions"}
            className={`rounded-lg border px-3 py-1.5 font-medium transition-colors ${
              sort?.key === "permissions"
                ? "border-indigo-600 bg-indigo-600 text-white shadow-sm"
                : "border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700"
            }`}
          >
            Permissions {sort?.key === "permissions" ? (sort.direction === "asc" ? "↑" : "↓") : ""}
          </button>
        </div>
      </div>
      {error && <div className="rounded-lg border border-red-300 bg-red-50 dark:bg-red-950/40 p-3 text-sm text-red-700 dark:text-red-300">{error}</div>}
      <div className="grid gap-4 md:grid-cols-2 items-start">
        {sortedItems.map((r) => (
          <div key={r.id} className="vx-card p-5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-semibold text-slate-900 dark:text-slate-100">{r.name}</h2>
              {r.is_system && (
                <span className="text-xs font-medium rounded-md bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 px-2 py-0.5">
                  System
                </span>
              )}
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400">{r.description}</p>
            <div className="flex flex-wrap gap-1.5 pt-1">
              {r.permissions.map((p) => (
                <span key={p} className="text-xs font-mono rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 px-2 py-0.5 border border-slate-200/80 dark:border-slate-700">
                  {p}
                </span>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
