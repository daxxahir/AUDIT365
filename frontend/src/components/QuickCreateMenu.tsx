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
        className="inline-flex items-center gap-1 h-8 rounded-md bg-[#102B3F] px-2.5 text-xs font-medium text-white hover:bg-[#0b1f2e] transition-colors"
        aria-expanded={open}
        aria-label="Quick create"
      >
        <Plus className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">Quick Create</span>
        <ChevronDown className="h-3 w-3 opacity-80" />
      </button>
      {open && (
        <div className="absolute right-0 mt-1.5 w-48 rounded-lg border border-[#E2E8F0] bg-white shadow-lg py-1 z-50">
          {items.map((it) => {
            const Icon = it.icon;
            return (
              <Link
                key={it.label}
                href={it.href}
                onClick={() => setOpen(false)}
                className="flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-[#F1F5F9] hover:text-slate-900"
              >
                <Icon className="h-3.5 w-3.5 text-[#0F766E]" />
                <span>{it.label}</span>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
