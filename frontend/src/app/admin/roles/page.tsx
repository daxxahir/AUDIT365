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
  const { sort, toggleSort, sortedItems } = useTableSort(roles, getRoleSortValue);

  useEffect(() => {
    apiFetch<RoleItem[]>("/roles")
      .then(setRoles)
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load roles"));
  }, []);

  return (
    <div className="space-y-6 max-w-5xl">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">Roles &amp; Permissions</h1>
        <div className="flex items-center gap-2 text-xs">
          <span className="text-slate-500">Sort by:</span>
          <button
            type="button"
            onClick={() => toggleSort("name")}
            className={`rounded border px-2.5 py-1 ${
              sort?.key === "name"
                ? "border-indigo-500 text-indigo-400"
                : "border-slate-300 dark:border-slate-700 text-slate-500"
            }`}
          >
            Name {sort?.key === "name" ? (sort.direction === "asc" ? "↑" : "↓") : ""}
          </button>
          <button
            type="button"
            onClick={() => toggleSort("permissions")}
            className={`rounded border px-2.5 py-1 ${
              sort?.key === "permissions"
                ? "border-indigo-500 text-indigo-400"
                : "border-slate-300 dark:border-slate-700 text-slate-500"
            }`}
          >
            Permissions {sort?.key === "permissions" ? (sort.direction === "asc" ? "↑" : "↓") : ""}
          </button>
        </div>
      </div>
      {error && <div className="rounded-lg border border-red-300 bg-red-50 dark:bg-red-950/40 p-3 text-sm text-red-700 dark:text-red-300">{error}</div>}
      <div className="grid gap-4 md:grid-cols-2">
        {sortedItems.map((r) => (
          <div key={r.id} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-2">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold">{r.name}</h2>
              {r.is_system && <span className="text-xs rounded bg-indigo-500/10 text-indigo-400 px-2 py-0.5">System</span>}
            </div>
            <p className="text-xs text-slate-500">{r.description}</p>
            <div className="flex flex-wrap gap-1 pt-2">
              {r.permissions.map((p) => (
                <span key={p} className="text-xs font-mono rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5">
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
