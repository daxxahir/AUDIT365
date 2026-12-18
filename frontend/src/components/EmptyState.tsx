"use client";

import React from "react";
import { Loader2 } from "lucide-react";

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="vx-card p-8 text-center flex flex-col items-center justify-center gap-2">
      {icon && <div className="text-slate-400">{icon}</div>}
      <div className="text-sm font-semibold text-slate-800">{title}</div>
      {description && <p className="text-xs text-slate-500 max-w-md">{description}</p>}
      {action && <div className="pt-2">{action}</div>}
    </div>
  );
}

export function LoadingState({ label = "Loading..." }: { label?: string }) {
  return (
    <div className="vx-card p-8 flex items-center justify-center gap-2 text-xs text-slate-500">
      <Loader2 className="h-4 w-4 animate-spin text-[#102B3F]" />
      <span>{label}</span>
    </div>
  );
}
