"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Building2, ChevronDown, FileSpreadsheet, Plus, Server, ShieldCheck } from "lucide-react";
import type { UserProfile } from "@/services/api";

export function QuickCreateMenu({ user }: { user: UserProfile | null }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    function onDocClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDocClick);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  if (!user) return null;
  const perms = new Set(user.permissions);
  const items = [
    ...(perms.has("clients.create") ? [{ label: "New Client", href: "/clients", icon: Building2 }] : []),
    ...(perms.has("systems.create") ? [{ label: "Connect System", href: "/systems", icon: Server }] : []),
    ...(perms.has("findings.create") ? [{ label: "New Finding", href: "/findings", icon: ShieldCheck }] : []),
    ...(perms.has("findings.create") ? [{ label: "Generate Report", href: "/reports", icon: FileSpreadsheet }] : []),
  ];
  if (items.length === 0) return null;

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((p) => !p)}
        className="inline-flex items-center gap-1 h-8 rounded-md bg-[#102B3F] dark:bg-[#0F766E] px-2.5 text-xs font-medium text-white hover:bg-[#0b1f2e] dark:hover:bg-[#0d645d] transition-colors shrink-0"
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label="Quick create"
      >
        <Plus className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">Quick Create</span>
        <ChevronDown
          className={`h-3.5 w-3.5 opacity-80 shrink-0 transition-transform duration-150 ${open ? "rotate-180" : ""}`}
          aria-hidden="true"
        />
      </button>
      {open && (
        <div
          role="menu"
          aria-label="Quick create actions"
          className="absolute right-0 mt-1.5 w-48 max-w-[calc(100vw-1rem)] rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-slate-800 shadow-lg py-1 z-50"
        >
          {items.map((it) => {
            const Icon = it.icon;
            return (
              <Link
                key={it.label}
                href={it.href}
                role="menuitem"
                onClick={() => setOpen(false)}
                className="flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-[#F1F5F9] dark:hover:bg-slate-700/60 hover:text-slate-900 dark:hover:text-white"
              >
                <Icon className="h-3.5 w-3.5 text-[#0F766E] shrink-0" />
                <span className="truncate">{it.label}</span>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
