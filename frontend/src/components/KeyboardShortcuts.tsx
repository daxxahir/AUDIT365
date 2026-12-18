"use client";

import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { Keyboard, X } from "lucide-react";

const SHORTCUT_GROUPS = [
  {
    group: "Global",
    items: [
      { keys: ["Ctrl / ⌘", "K"], label: "Open Command Palette & Search" },
      { keys: ["?"], label: "Show Keyboard Shortcuts" },
      { keys: ["Esc"], label: "Close active modal, drawer, or palette" },
    ],
  },
  {
    group: "Navigation (press G then key)",
    items: [
      { keys: ["G", "D"], label: "Go to Dashboard" },
      { keys: ["G", "E"], label: "Go to Audit Events" },
      { keys: ["G", "A"], label: "Go to Security Alerts" },
      { keys: ["G", "F"], label: "Go to Findings" },
      { keys: ["G", "C"], label: "Go to Clients" },
      { keys: ["G", "S"], label: "Go to Connected Systems" },
      { keys: ["G", "R"], label: "Go to Reports" },
    ],
  },
];

function isTypingTarget(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  const tag = el.tagName.toLowerCase();
  return tag === "input" || tag === "textarea" || tag === "select" || el.isContentEditable;
}

export function KeyboardShortcuts({ authenticated }: { authenticated: boolean }) {
  const router = useRouter();
  const [helpOpen, setHelpOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const gPendingRef = useRef<number | null>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!authenticated) return;

    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setHelpOpen(false);
        return;
      }
      if (isTypingTarget(e.target) || e.ctrlKey || e.metaKey || e.altKey) {
        return;
      }
      if (e.key === "?") {
        e.preventDefault();
        setHelpOpen((prev) => !prev);
        return;
      }

      const k = e.key.toLowerCase();
      const now = Date.now();
      if (k === "g") {
        gPendingRef.current = now;
        return;
      }

      if (gPendingRef.current && now - gPendingRef.current < 900) {
        gPendingRef.current = null;
        const routeMap: Record<string, string> = {
          d: "/",
          e: "/events",
          a: "/alerts",
          f: "/findings",
          c: "/clients",
          s: "/systems",
          r: "/reports",
        };
        if (routeMap[k]) {
          e.preventDefault();
          router.push(routeMap[k]);
        }
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [authenticated, router]);

  if (!authenticated || !helpOpen || !mounted) return null;

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts">
      <div className="fixed inset-0 bg-slate-900/45" onClick={() => setHelpOpen(false)} aria-hidden="true" />
      <div className="relative z-10 w-full max-w-lg rounded-xl border border-[#E2E8F0] bg-white shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#E2E8F0]">
          <div className="flex items-center gap-2">
            <Keyboard className="h-4 w-4 text-[#102B3F]" />
            <h2 className="text-[15px] font-semibold text-slate-900">Keyboard Shortcuts</h2>
          </div>
          <button type="button" onClick={() => setHelpOpen(false)} className="p-1 rounded hover:bg-slate-100" aria-label="Close shortcuts">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="p-5 space-y-4">
          {SHORTCUT_GROUPS.map((grp) => (
            <div key={grp.group} className="space-y-2">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">{grp.group}</div>
              <div className="divide-y divide-slate-100 border border-[#E2E8F0] rounded-lg">
                {grp.items.map((item) => (
                  <div key={item.label} className="flex items-center justify-between px-3 py-2 text-[13px]">
                    <span className="text-slate-700">{item.label}</span>
                    <div className="flex items-center gap-1">
                      {item.keys.map((key) => (
                        <kbd key={key} className="rounded border border-slate-300 bg-[#F8FAFC] px-1.5 py-0.5 font-mono text-[11px] text-slate-700">
                          {key}
                        </kbd>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>,
    document.body,
  );
}
