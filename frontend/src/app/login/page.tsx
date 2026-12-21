"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, Eye, EyeOff, Loader2, ShieldCheck } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";

function resolveSafeRedirect(fallback = "/"): string {
  if (typeof window === "undefined") return fallback;
  try {
    const next = new URLSearchParams(window.location.search).get("next");
    if (next && next.startsWith("/") && !next.startsWith("//") && next !== "/login") {
      return next;
    }
  } catch {
    // ignore malformed URL params
  }
  return fallback;
}

export default function LoginPage() {
  const router = useRouter();
  const { user, authChecked, signIn } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (authChecked && user) {
      router.replace(resolveSafeRedirect("/"));
    }
  }, [authChecked, user, router]);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password) {
      setError("Please enter both your internal email address and password.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await signIn(cleanEmail, password);
      router.replace(resolveSafeRedirect("/"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Invalid email or password.");
      setSubmitting(false);
    }
  }

  return (
    <div className="w-full max-w-[440px] mx-auto">
      <div className="mb-6 flex items-center justify-center gap-2.5">
        <div className="h-9 w-9 rounded-lg bg-[#102B3F] dark:bg-[#0F766E] flex items-center justify-center shadow-sm">
          <ShieldCheck className="h-5 w-5 text-white" aria-hidden="true" />
        </div>
        <span className="text-lg font-bold tracking-tight text-[#102B3F] dark:text-slate-100">
          VERIDOX
        </span>
      </div>

      <div className="vx-card-elevated dark:bg-slate-900 dark:border-slate-800 p-6 sm:p-8 space-y-5">
        <h1 className="text-[20px] font-semibold tracking-tight text-slate-900 dark:text-slate-50">
          Sign In
        </h1>

        {error && (
          <div
            role="alert"
            aria-live="assertive"
            className="flex items-start gap-2.5 rounded-lg border border-red-200 dark:border-red-900/80 bg-red-50 dark:bg-red-950/40 px-3.5 py-2.5 text-[13px] text-red-700 dark:text-red-300"
          >
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          <div className="space-y-1.5">
            <label
              htmlFor="email"
              className="block text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300"
            >
              Email
            </label>
            <input
              id="email"
              name="email"
              type="email"
              inputMode="email"
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              required
              disabled={submitting}
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                if (error) setError(null);
              }}
              placeholder="Enter your email"
              className="vx-input h-10 px-3 dark:bg-slate-950 dark:border-slate-700 dark:text-slate-100"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="password"
              className="block text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300"
            >
              Password
            </label>
            <div className="relative">
              <input
                id="password"
                name="password"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                required
                disabled={submitting}
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (error) setError(null);
                }}
                placeholder="Enter your password"
                className="vx-input h-10 pl-3 pr-10 dark:bg-slate-950 dark:border-slate-700 dark:text-slate-100"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                className="absolute inset-y-0 right-0 flex items-center justify-center w-10 text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 transition-colors rounded-r-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#102B3F]"
                aria-label={showPassword ? "Hide password" : "Show password"}
                aria-pressed={showPassword}
                tabIndex={0}
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="vx-btn-primary w-full h-10 text-[13px] font-semibold mt-1"
          >
            {submitting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            <span>{submitting ? "Signing in..." : "Sign In"}</span>
          </button>
        </form>
      </div>
    </div>
  );
}
