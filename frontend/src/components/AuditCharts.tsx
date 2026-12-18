"use client";

import React from "react";

export interface ChartDatum {
  key: string;
  label: string;
  count: number;
  sublabel?: string;
  color?: string;
}

const DEFAULT_PALETTE = [
  "#145785", // Cypraon primary ocean blue
  "#117a8b", // Cypraon teal
  "#0f2c42", // Cypraon deep navy
  "#2d8ac4", // Cypraon sky blue
  "#456171", // Cypraon muted slate
  "#0e3f62", // Cypraon hover blue
  "#2e4b61", // Cypraon mid navy
  "#6e8ba0", // Cypraon soft slate
];

interface HorizontalBarChartProps {
  title: string;
  subtitle?: string;
  data: ChartDatum[];
  selectedKey: string | null;
  onSelect: (key: string | null) => void;
  emptyMessage?: string;
  maxItems?: number;
}

export function HorizontalBarChart({
  title,
  subtitle,
  data,
  selectedKey,
  onSelect,
  emptyMessage = "No audit log data available for this selection.",
  maxItems = 12,
}: HorizontalBarChartProps) {
  const visible = data.slice(0, maxItems);
  const maxCount = visible.reduce((m, d) => (d.count > m ? d.count : m), 0) || 1;
  const totalCount = data.reduce((sum, d) => sum + d.count, 0);

  return (
    <div className="vx-card p-5 flex flex-col">
      <div className="flex items-start justify-between gap-2 mb-4">
        <div>
          <h2 className="vx-section-title">{title}</h2>
          {subtitle && <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">{subtitle}</p>}
        </div>
        {selectedKey && (
          <button
            type="button"
            onClick={() => onSelect(null)}
            className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline shrink-0"
          >
            Clear filter
          </button>
        )}
      </div>

      {visible.length === 0 ? (
        <div className="flex-1 flex items-center justify-center py-10 text-xs text-slate-500">
          {emptyMessage}
        </div>
      ) : (
        <div className="space-y-2.5">
          {visible.map((item, idx) => {
            const pct = Math.round((item.count / maxCount) * 100);
            const sharePct = totalCount > 0 ? ((item.count / totalCount) * 100).toFixed(1) : "0.0";
            const isSelected = selectedKey === item.key;
            const dimmed = selectedKey !== null && !isSelected;
            const barColor = item.color || DEFAULT_PALETTE[idx % DEFAULT_PALETTE.length];

            return (
              <button
                key={item.key}
                type="button"
                onClick={() => onSelect(isSelected ? null : item.key)}
                className={`w-full text-left rounded-lg p-2 transition-all border ${
                  isSelected
                    ? "border-indigo-500 bg-indigo-50/70 dark:bg-indigo-950/40"
                    : "border-transparent hover:bg-slate-50 dark:hover:bg-slate-800/50"
                } ${dimmed ? "opacity-50" : "opacity-100"}`}
              >
                <div className="flex items-center justify-between gap-2 text-xs mb-1">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="h-2.5 w-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: barColor }}
                    />
                    <span className="font-medium truncate" title={item.label}>
                      {item.label}
                    </span>
                    {item.sublabel && (
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate hidden sm:inline">
                        {item.sublabel}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0 tabular-nums">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">{item.count.toLocaleString()}</span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 w-11 text-right">{sharePct}%</span>
                  </div>
                </div>
                <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all duration-300"
                    style={{
                      width: `${Math.max(pct, 2)}%`,
                      backgroundColor: barColor,
                    }}
                  />
                </div>
              </button>
            );
          })}
          {data.length > maxItems && (
            <div className="pt-1 text-[11px] text-slate-500 dark:text-slate-400 text-right">
              Showing top {maxItems} of {data.length} items
            </div>
          )}
        </div>
      )}
    </div>
  );
}

interface CategoryDonutChartProps {
  title: string;
  subtitle?: string;
  data: ChartDatum[];
  selectedKey: string | null;
  onSelect: (key: string | null) => void;
  emptyMessage?: string;
}

export function CategoryDonutChart({
  title,
  subtitle,
  data,
  selectedKey,
  onSelect,
  emptyMessage = "No category data available.",
}: CategoryDonutChartProps) {
  const total = data.reduce((sum, d) => sum + d.count, 0);
  const radius = 54;
  const circumference = 2 * Math.PI * radius;

  let cumulativeOffset = 0;
  const slices = data.map((item, idx) => {
    const fraction = total > 0 ? item.count / total : 0;
    const length = fraction * circumference;
    const offset = cumulativeOffset;
    cumulativeOffset += length;
    return {
      ...item,
      color: item.color || DEFAULT_PALETTE[idx % DEFAULT_PALETTE.length],
      length,
      offset,
      pct: total > 0 ? ((item.count / total) * 100).toFixed(1) : "0.0",
    };
  });

  return (
    <div className="vx-card p-5 flex flex-col">
      <div className="flex items-start justify-between gap-2 mb-4">
        <div>
          <h2 className="vx-section-title">{title}</h2>
          {subtitle && <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">{subtitle}</p>}
        </div>
        {selectedKey && (
          <button
            type="button"
            onClick={() => onSelect(null)}
            className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline shrink-0"
          >
            All categories
          </button>
        )}
      </div>

      {total === 0 ? (
        <div className="flex-1 flex items-center justify-center py-10 text-xs text-slate-500">
          {emptyMessage}
        </div>
      ) : (
        <div className="flex flex-col sm:flex-row items-center gap-6 my-auto">
          <div className="relative h-40 w-40 shrink-0">
            <svg viewBox="0 0 140 140" className="h-full w-full -rotate-90">
              <circle
                cx="70"
                cy="70"
                r={radius}
                fill="transparent"
                stroke="currentColor"
                strokeWidth="18"
                className="text-slate-100 dark:text-slate-800"
              />
              {slices.map((s) => {
                const isSelected = selectedKey === s.key;
                const dimmed = selectedKey !== null && !isSelected;
                return (
                  <circle
                    key={s.key}
                    cx="70"
                    cy="70"
                    r={radius}
                    fill="transparent"
                    stroke={s.color}
                    strokeWidth={isSelected ? 22 : 18}
                    strokeDasharray={`${s.length} ${circumference}`}
                    strokeDashoffset={-s.offset}
                    role="button"
                    tabIndex={0}
                    aria-label={`${s.label}: ${s.count.toLocaleString()} (${s.pct}%)`}
                    aria-pressed={isSelected}
                    className="cursor-pointer transition-all duration-200 focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-600"
                    style={{ opacity: dimmed ? 0.35 : 1 }}
                    onClick={() => onSelect(isSelected ? null : s.key)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onSelect(isSelected ? null : s.key);
                      }
                    }}
                  >
                    <title>{`${s.label}: ${s.count.toLocaleString()} (${s.pct}%)`}</title>
                  </circle>
                );
              })}
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none text-center">
              <span className="text-xl font-bold tabular-nums">
                {selectedKey
                  ? (slices.find((s) => s.key === selectedKey)?.count ?? 0).toLocaleString()
                  : total.toLocaleString()}
              </span>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                {selectedKey ? selectedKey : "Total Logs"}
              </span>
            </div>
          </div>

          <div className="flex-1 w-full space-y-1.5">
            {slices.map((s) => {
              const isSelected = selectedKey === s.key;
              const dimmed = selectedKey !== null && !isSelected;
              return (
                <button
                  key={s.key}
                  type="button"
                  onClick={() => onSelect(isSelected ? null : s.key)}
                  className={`w-full flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-xs border transition-all ${
                    isSelected
                      ? "border-indigo-500 bg-indigo-50/70 dark:bg-indigo-950/40"
                      : "border-transparent hover:bg-slate-50 dark:hover:bg-slate-800/50"
                  } ${dimmed ? "opacity-50" : "opacity-100"}`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="h-2.5 w-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: s.color }}
                    />
                    <span className="font-medium truncate">{s.label}</span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0 tabular-nums">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">{s.count.toLocaleString()}</span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 w-11 text-right">{s.pct}%</span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
