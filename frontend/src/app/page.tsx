"use client";

import { useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, Loader2, RefreshCw } from "lucide-react";
import { fetchPlatformHealth, type HealthResponse } from "@/services/api";

export default function DashboardPage() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function loadHealth() {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchPlatformHealth();
      setHealth(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to reach backend health API");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadHealth();
  }, []);

  return (
    <div className="space-y-6 max-w-5xl">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Platform Foundation Status</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Live backend connectivity and service readiness (no fabricated metrics).
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadHealth()}
          className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-indigo-500"
        >
          <RefreshCw className="h-4 w-4" />
          Refresh Health
        </button>
      </div>

      {loading && (
        <div className="flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 text-sm">
          <Loader2 className="h-4 w-4 animate-spin text-indigo-500" />
          <span>Checking backend, PostgreSQL, and Redis health...</span>
        </div>
      )}

      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/40 p-6 text-sm text-red-700 dark:text-red-300">
          <AlertCircle className="h-5 w-5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {health && !loading && (
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
            <div className="text-xs uppercase tracking-wider text-slate-500">Backend API</div>
            <div className="mt-2 flex items-center gap-2 text-lg font-semibold">
              <CheckCircle2 className="h-5 w-5 text-emerald-500" />
              <span className="capitalize">{health.status}</span>
            </div>
            <div className="mt-1 text-xs text-slate-500">
              {health.service} v{health.version} ({health.environment})
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
            <div className="text-xs uppercase tracking-wider text-slate-500">PostgreSQL</div>
            <div className="mt-2 flex items-center gap-2 text-lg font-semibold">
              <CheckCircle2 className="h-5 w-5 text-emerald-500" />
              <span>{health.checks.database}</span>
            </div>
            <div className="mt-1 text-xs text-slate-500">Central relational store</div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
            <div className="text-xs uppercase tracking-wider text-slate-500">Redis</div>
            <div className="mt-2 flex items-center gap-2 text-lg font-semibold">
              <CheckCircle2 className="h-5 w-5 text-emerald-500" />
              <span>{health.checks.redis}</span>
            </div>
            <div className="mt-1 text-xs text-slate-500">Queue &amp; coordination broker</div>
          </div>
        </div>
      )}
    </div>
  );
}
