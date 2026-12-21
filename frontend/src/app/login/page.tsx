"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, Eye, EyeOff, Loader2 } from "lucide-react";
import { AuthLayout } from "@/components/auth/AuthLayout";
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
    if (submitting) return;

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password) {
      setError("Please enter both your email address and password.");
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError("Please enter a valid email address.");
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      await signIn(cleanEmail, password);
      router.replace(resolveSafeRedirect("/"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Invalid email address or password.");
      setSubmitting(false);
    }
  }

  return (
    <AuthLayout>
      <div className="space-y-7">
        {/* VERIDOX Product Identity */}
        <div className="space-y-5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/images/veridox-logo-light.svg"
            alt="VERIDOX"
            className="h-11 sm:h-12 w-auto object-contain"
          />

          <div className="space-y-1.5">
            <h1 className="text-[26px] sm:text-[28px] font-semibold tracking-tight text-[#0B293F] leading-tight">
              Welcome back
            </h1>
            <p className="text-sm text-[#475569]">
              Sign in to your workspace.
            </p>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            aria-live="assertive"
            className="flex items-start gap-2.5 rounded-lg border border-[#B42318]/25 bg-[#FEF3F2] px-3.5 py-2.5 text-[13px] text-[#B42318]"
          >
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          <div className="space-y-1.5">
            <label
              htmlFor="email"
              className="block text-[13px] font-medium text-[#0B293F]"
            >
              Email address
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
              placeholder="name@company.com"
              className="w-full h-11 rounded-lg border border-[#CBD5E1] bg-white px-3.5 text-sm text-[#0B293F] placeholder:text-[#64748B]/75 transition-colors duration-150 focus:border-[#176A9A] focus:outline-none focus:ring-3 focus:ring-[#176A9A]/15 disabled:bg-slate-50 disabled:opacity-60"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="password"
              className="block text-[13px] font-medium text-[#0B293F]"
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
                className="w-full h-11 rounded-lg border border-[#CBD5E1] bg-white pl-3.5 pr-11 text-sm text-[#0B293F] placeholder:text-[#64748B]/75 transition-colors duration-150 focus:border-[#176A9A] focus:outline-none focus:ring-3 focus:ring-[#176A9A]/15 disabled:bg-slate-50 disabled:opacity-60"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                disabled={submitting}
                className="absolute inset-y-0 right-0 flex items-center justify-center w-11 text-[#64748B] hover:text-[#0B293F] transition-colors rounded-r-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#176A9A]"
                aria-label={showPassword ? "Hide password" : "Show password"}
                aria-pressed={showPassword}
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full h-11 inline-flex items-center justify-center gap-2 rounded-lg bg-[#12678F] px-4 text-sm font-semibold text-white shadow-sm hover:bg-[#0E5577] active:bg-[#0B293F] disabled:opacity-60 disabled:cursor-not-allowed transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#176A9A] focus-visible:ring-offset-2 mt-2"
          >
            {submitting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            <span>{submitting ? "Signing in..." : "Sign in"}</span>
          </button>
        </form>

        <p className="text-xs leading-relaxed text-[#64748B] pt-1">
          Authorized access only. Contact your Cypraon workspace administrator for account assistance.
        </p>
      </div>
    </AuthLayout>
  );
}
