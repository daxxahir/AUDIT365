"use client";

import React, { useEffect, useState } from "react";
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
    <div className="space-y-6 max-w-4xl">
      <h1 className="text-2xl font-bold">My Profile &amp; Sessions</h1>
      {error && <div className="rounded-lg border border-red-300 bg-red-50 dark:bg-red-950/40 p-3 text-sm text-red-700 dark:text-red-300">{error}</div>}
      {message && <div className="rounded-lg border border-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 p-3 text-sm text-emerald-700 dark:text-emerald-300">{message}</div>}

      {user && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-2">
          <div className="text-lg font-semibold">{user.display_name}</div>
          <div className="text-sm text-slate-500">{user.email}</div>
          <div className="text-xs text-slate-500">Roles: {user.roles.join(", ") || "None"}</div>
        </div>
      )}

      <form onSubmit={handlePasswordChange} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3 max-w-md">
        <h2 className="font-semibold">Change Password</h2>
        <input
          type="password"
          required
          placeholder="Current password"
          value={currentPassword}
          onChange={(e) => setCurrentPassword(e.target.value)}
          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm"
        />
        <input
          type="password"
          required
          minLength={12}
          placeholder="New password (min 12 chars)"
          value={newPassword}
          onChange={(e) => setNewPassword(e.target.value)}
          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm"
        />
        <button type="submit" className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500">
          Update Password
        </button>
      </form>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
        <h2 className="font-semibold">Refresh Sessions</h2>
        <div className="space-y-2">
          {sessions.map((s) => (
            <div key={s.id} className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-2 text-sm">
              <div>
                <div className="font-mono text-xs">{s.id}</div>
                <div className="text-xs text-slate-500">
                  IP: {s.ip_address || "unknown"} | Created: {new Date(s.created_at).toLocaleString()}
                </div>
              </div>
              {s.revoked_at ? (
                <span className="text-xs text-slate-400">Revoked</span>
              ) : (
                <button
                  type="button"
                  onClick={() => void revokeSession(s.id)}
                  className="rounded border border-red-400 px-2.5 py-1 text-xs text-red-500 hover:bg-red-500/10"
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
