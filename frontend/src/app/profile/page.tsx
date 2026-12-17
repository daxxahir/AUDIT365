"use client";

import React, { useEffect, useState } from "react";
import { PaginationBar } from "@/components/PaginationBar";
import { apiFetch, fetchCurrentUser, type UserProfile } from "@/services/api";

interface SessionItem {
  id: string;
  family_id: string;
  expires_at: string;
  revoked_at: string | null;
  ip_address: string | null;
  user_agent: string | null;
  created_at: string;
}

export default function ProfilePage() {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(15);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    try {
      const [u, s] = await Promise.all([
        fetchCurrentUser(),
        apiFetch<SessionItem[]>("/auth/sessions"),
      ]);
      setUser(u);
      setSessions(s);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load profile");
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function handlePasswordChange(e: React.FormEvent) {
    e.preventDefault();
    setMessage(null);
    setError(null);
    try {
      await apiFetch("/auth/change-password", {
        method: "POST",
        body: JSON.stringify({ current_password: currentPassword, new_password: newPassword }),
      });
      setCurrentPassword("");
      setNewPassword("");
      setMessage("Password updated and all previous sessions revoked.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Password change failed");
    }
  }

  async function revokeSession(id: string) {
    try {
      await apiFetch(`/auth/sessions/${id}/revoke`, { method: "POST" });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to revoke session");
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">My Profile &amp; Sessions</h1>
        <p className="text-xs text-slate-500 mt-1">Manage your account credentials and active refresh sessions.</p>
      </div>
      {error && <div className="rounded-lg border border-red-300 bg-red-50 dark:bg-red-950/40 p-3 text-sm text-red-700 dark:text-red-300">{error}</div>}
      {message && <div className="rounded-lg border border-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 p-3 text-sm text-emerald-700 dark:text-emerald-300">{message}</div>}

      <div className="grid gap-6 lg:grid-cols-2 items-start">
        {user && (
          <div className="vx-card p-5 space-y-3">
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">Account Details</div>
            <div className="text-lg font-semibold text-slate-900 dark:text-slate-100">{user.display_name}</div>
            <div className="text-sm text-slate-600 dark:text-slate-300">{user.email}</div>
            <div className="flex flex-wrap gap-1.5 pt-1">
              {(user.roles.length ? user.roles : ["None"]).map((r) => (
                <span key={r} className="rounded-md bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200 dark:border-indigo-800 px-2 py-0.5 text-xs font-medium text-indigo-700 dark:text-indigo-300">
                  {r}
                </span>
              ))}
            </div>
          </div>
        )}

        <form onSubmit={handlePasswordChange} className="vx-card p-5 space-y-4">
          <h2 className="font-semibold text-slate-900 dark:text-slate-100">Change Password</h2>
          <div>
            <label htmlFor="current-password" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
              Current Password
            </label>
            <input
              id="current-password"
              type="password"
              required
              placeholder="Enter current password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="vx-input"
            />
          </div>
          <div>
            <label htmlFor="new-password" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
              New Password (min 12 characters)
            </label>
            <input
              id="new-password"
              type="password"
              required
              minLength={12}
              placeholder="Enter new password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="vx-input"
            />
          </div>
          <button type="submit" className="vx-btn-primary">
            Update Password
          </button>
        </form>
      </div>

      <div className="vx-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold text-slate-900 dark:text-slate-100">Refresh Sessions ({sessions.length})</h2>
        </div>
        <PaginationBar total={sessions.length} page={page} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={setPageSize} />
        <div className="divide-y divide-slate-200 dark:divide-slate-800">
          {sessions.slice(page * pageSize, (page + 1) * pageSize).map((s) => (
            <div key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
              <div className="min-w-0">
                <div className="font-mono text-xs text-slate-800 dark:text-slate-200 truncate">{s.id}</div>
                <div className="text-xs text-slate-500">
                  IP: {s.ip_address || "unknown"} | Created: {new Date(s.created_at).toLocaleString()}
                </div>
              </div>
              {s.revoked_at ? (
                <span className="rounded bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-xs text-slate-500">Revoked</span>
              ) : (
                <button
                  type="button"
                  onClick={() => void revokeSession(s.id)}
                  className="vx-btn-danger-outline"
                >
                  Revoke
                </button>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
