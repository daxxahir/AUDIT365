"use client";

import React from "react";
import Link from "next/link";

interface MetricCardProps {
  label: string;
  value: string | number;
  hint?: string;
  href?: string;
  tone?: "default" | "teal" | "amber" | "red";
}

const TONE_VALUE: Record<NonNullable<MetricCardProps["tone"]>, string> = {
  default: "text-[#0F172A]",
  teal: "text-[#0F766E]",
  amber: "text-amber-700",
  red: "text-red-700",
};

export function MetricCard({ label, value, hint, href, tone = "default" }: MetricCardProps) {
  const inner = (
    <div className="vx-card p-3.5 hover:border-slate-300 transition-colors">
      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{label}</div>
      <div className={`text-[24px] font-semibold tracking-tight leading-tight mt-1 tabular-nums ${TONE_VALUE[tone]}`}>
        {value}
      </div>
      {hint && <div className="text-[11px] text-slate-500 mt-1 truncate">{hint}</div>}
    </div>
  );
  if (href) {
    return (
      <Link href={href} className="block focus:outline-none">
        {inner}
      </Link>
    );
  }
  return inner;
}
