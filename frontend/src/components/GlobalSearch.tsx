"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Building2,
  FileSpreadsheet,
  Plus,
  Search,
  Server,
  ShieldAlert,
  ShieldCheck,
  X,
} from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { apiFetch } from "@/services/api";

interface SearchHit {
  id: string;
  group: "Action" | "Navigation" | "Client" | "System" | "Finding" | "Alert";
  title: string;
  subtitle: string;
  href: string;
}

export function GlobalSearch({ authenticated }: { authenticated: boolean }) {
  const router = useRouter();
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [items, setItems] = useState<SearchHit[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!authenticated) return;
    function onKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((prev) => !prev);
      } else if (e.key === "Escape") {
        setOpen(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [authenticated]);

  useEffect(() => {
    if (!open || !authenticated) return;
    setTimeout(() => inputRef.current?.focus(), 20);
    setActiveIndex(0);
    let active = true;
    setLoading(true);
    Promise.all([
      apiFetch<Array<{ id: string; client_code: string; company_name: string; industry: string | null }>>("/clients").catch(() => []),
      apiFetch<Array<{ id: string; name: string; system_type: string; status: string }>>("/systems").catch(() => []),
      apiFetch<Array<{ id: string; title: string; severity: string; status: string }>>("/findings?limit=40").catch(() => []),
      apiFetch<Array<{ id: string; title: string; rule_code: string; severity: string }>>("/alerts?limit=40").catch(() => []),
    ])
      .then(([clients, systems, findings, alerts]) => {
        if (!active) return;
        const perms = new Set(user?.permissions || []);
        const navHits: SearchHit[] = [
          { id: "nav-dash", group: "Navigation", title: "Dashboard", subtitle: "Operational overview", href: "/" },
          ...(perms.has("audit_events.read") ? [{ id: "nav-ev", group: "Navigation" as const, title: "Audit Events", subtitle: "Log investigation workspace", href: "/events" }] : []),
          ...(perms.has("findings.read") ? [{ id: "nav-al", group: "Navigation" as const, title: "Security Alerts", subtitle: "Real-time alert triage", href: "/alerts" }] : []),
          ...(perms.has("findings.read") ? [{ id: "nav-fn", group: "Navigation" as const, title: "Findings", subtitle: "Audit findings & remediation", href: "/findings" }] : []),
          ...(perms.has("clients.read") ? [{ id: "nav-cl", group: "Navigation" as const, title: "Clients", subtitle: "Client directory & profiles", href: "/clients" }] : []),
          ...(perms.has("systems.read") ? [{ id: "nav-sy", group: "Navigation" as const, title: "Connected Systems", subtitle: "Integrations & connectors", href: "/systems" }] : []),
          ...(perms.has("findings.read") ? [{ id: "nav-rp", group: "Navigation" as const, title: "Reports & Templates", subtitle: "Automated Cypraon reporting", href: "/reports" }] : []),
        ];

        const actionHits: SearchHit[] = [
          ...(perms.has("clients.create") ? [{ id: "act-cl", group: "Action" as const, title: "Quick Create: New Client", subtitle: "Register a client organization", href: "/clients" }] : []),
          ...(perms.has("systems.create") ? [{ id: "act-sy", group: "Action" as const, title: "Quick Create: Connect System", subtitle: "Add ERP, CRM, or database integration", href: "/systems" }] : []),
          ...(perms.has("findings.create") ? [{ id: "act-rp", group: "Action" as const, title: "Quick Action: Generate Report", subtitle: "Run monthly, quarterly, or yearly report", href: "/reports" }] : []),
        ];

        const hits: SearchHit[] = [
          ...actionHits,
          ...navHits,
          ...clients.map((c) => ({
            id: `c-${c.id}`,
            group: "Client" as const,
            title: c.company_name,
            subtitle: `${c.client_code}${c.industry ? ` · ${c.industry}` : ""}`,
            href: `/clients/${c.id}`,
          })),
          ...systems.map((s) => ({
            id: `s-${s.id}`,
            group: "System" as const,
            title: s.name,
            subtitle: `${s.system_type.toUpperCase()} · ${s.status}`,
            href: `/systems/${s.id}`,
          })),
          ...findings.map((f) => ({
            id: `f-${f.id}`,
            group: "Finding" as const,
            title: f.title,
            subtitle: `${f.severity.toUpperCase()} · ${f.status.replace(/_/g, " ")}`,
            href: "/findings",
          })),
          ...alerts.map((a) => ({
            id: `a-${a.id}`,
            group: "Alert" as const,
            title: a.title,
            subtitle: `${a.rule_code} · ${a.severity.toUpperCase()}`,
            href: "/alerts",
          })),
        ];
        setItems(hits);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open, authenticated, user?.permissions]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? items.filter((it) => `${it.group} ${it.title} ${it.subtitle}`.toLowerCase().includes(q))
      : items.slice(0, 14);
    return list.slice(0, 20);
  }, [items, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  function selectHit(hit: SearchHit) {
    setOpen(false);
    setQuery("");
    router.push(hit.href);
  }

  function handleInputKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((i) => (filtered.length ? (i + 1) % filtered.length : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((i) => (filtered.length ? (i - 1 + filtered.length) % filtered.length : 0));
    } else if (e.key === "Enter" && filtered[activeIndex]) {
      e.preventDefault();
      selectHit(filtered[activeIndex]);
    }
  }

  function iconFor(group: SearchHit["group"]) {
    switch (group) {
      case "Action":
        return <Plus className="h-4 w-4 text-[#0F766E]" />;
      case "Navigation":
        return <ArrowRight className="h-4 w-4 text-slate-500" />;
      case "Client":
        return <Building2 className="h-4 w-4 text-[#102B3F]" />;
      case "System":
        return <Server className="h-4 w-4 text-[#0F766E]" />;
      case "Finding":
        return <ShieldCheck className="h-4 w-4 text-amber-600" />;
      case "Alert":
        return <ShieldAlert className="h-4 w-4 text-red-600" />;
      default:
        return <FileSpreadsheet className="h-4 w-4 text-slate-500" />;
    }
  }

  if (!authenticated) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-2 rounded-md border border-slate-200 bg-[#F8FAFC] px-2.5 py-1.5 text-xs text-slate-500 hover:bg-[#F1F5F9] hover:text-slate-800 transition-colors"
        aria-label="Open command palette (Ctrl+K)"
      >
        <Search className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">Search or jump to...</span>
        <kbd className="hidden md:inline-block rounded border border-slate-300 bg-white px-1.5 py-0.5 font-mono text-[10px] text-slate-500">
          ⌘K
        </kbd>
      </button>

      {open && mounted &&
        createPortal(
          <div className="fixed inset-0 z-50 flex items-start justify-center pt-16 sm:pt-20 px-4" role="dialog" aria-modal="true" aria-label="Command palette">
            <div className="fixed inset-0 bg-slate-900/45" onClick={() => setOpen(false)} />
            <div className="relative z-10 w-full max-w-xl rounded-xl border border-[#E2E8F0] bg-white shadow-2xl overflow-hidden">
              <div className="flex items-center gap-2.5 border-b border-[#E2E8F0] px-4 py-3">
                <Search className="h-4 w-4 text-slate-400 shrink-0" />
                <input
                  ref={inputRef}
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={handleInputKeyDown}
                  placeholder="Type a command, page, client, system, alert, or finding..."
                  className="flex-1 bg-transparent text-[13px] text-slate-900 placeholder:text-slate-400 focus:outline-none"
                />
                <button type="button" onClick={() => setOpen(false)} className="p-1 text-slate-400 hover:text-slate-700" aria-label="Close command palette">
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="max-h-80 overflow-y-auto divide-y divide-slate-100">
                {loading && items.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500">Loading workspace index...</div>
                ) : filtered.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500">No matching commands or records.</div>
                ) : (
                  filtered.map((hit, idx) => (
                    <button
                      key={hit.id}
                      type="button"
                      onClick={() => selectHit(hit)}
                      className={`w-full flex items-center gap-3 px-4 py-2.5 text-left transition-colors ${
                        idx === activeIndex ? "bg-[#F1F5F9]" : "hover:bg-[#F8FAFC]"
                      }`}
                    >
                      {iconFor(hit.group)}
                      <div className="min-w-0 flex-1">
                        <div className="text-[13px] font-medium text-slate-900 truncate">{hit.title}</div>
                        <div className="text-[11px] text-slate-500 truncate">{hit.subtitle}</div>
                      </div>
                      <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 shrink-0">
                        {hit.group}
                      </span>
                    </button>
                  ))
                )}
              </div>
              <div className="flex items-center justify-between px-4 py-2 border-t border-[#E2E8F0] bg-[#F8FAFC] text-[11px] text-slate-500">
                <span>↑↓ Navigate · ↵ Open · Esc Close</span>
                <span>Press ? for all shortcuts</span>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
