"use client";

import React from "react";

type BadgeTone = "success" | "warning" | "danger" | "info" | "neutral";

const TONE_CLASSES: Record<BadgeTone, string> = {
  success:
    "border-emerald-200 dark:border-emerald-800/80 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300",
  warning:
    "border-amber-200 dark:border-amber-800/80 bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300",
  danger:
    "border-red-200 dark:border-red-800/80 bg-red-50 dark:bg-red-950/50 text-red-800 dark:text-red-300",
  info:
    "border-indigo-200 dark:border-indigo-800/80 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-800 dark:text-indigo-300",
  neutral:
    "border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300",
};

function resolveTone(value: string): BadgeTone {
  const v = value.trim().toLowerCase();
  if (["active", "approved", "completed", "valid", "ok", "healthy", "resolved", "low"].includes(v)) {
    return "success";
  }
  if (["draft", "uploaded", "pending", "medium", "elevated_read", "false_positive"].includes(v)) {
    return "warning";
  }
  if (["revoked", "locked", "inactive", "critical", "high", "confirmed_suspicious", "error", "failed"].includes(v)) {
    return "danger";
  }
  if (["administrator", "continuous", "erp", "cloud"].includes(v)) {
    return "info";
  }
  return "neutral";
}

export function StatusBadge({
  value,
  tone,
  className = "",
}: {
  value: string;
  tone?: BadgeTone;
  className?: string;
}) {
  const resolved = tone ?? resolveTone(value);
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium capitalize whitespace-nowrap ${TONE_CLASSES[resolved]} ${className}`}
    >
      {value.replace(/_/g, " ")}
    </span>
  );
}
