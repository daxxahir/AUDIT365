"use client";

import React from "react";

export interface StandardTabItem<T extends string = string> {
  id: T;
  label: string;
  count?: number | null;
  icon?: React.ComponentType<{ className?: string }>;
  disabled?: boolean;
}

interface StandardTabsProps<T extends string = string> {
  tabs: ReadonlyArray<StandardTabItem<T>>;
  activeTab: T;
  onTabChange: (id: T) => void;
  ariaLabel?: string;
  showCount?: boolean;
  className?: string;
}

export function StandardTabs<T extends string = string>({
  tabs,
  activeTab,
  onTabChange,
  ariaLabel = "Section tabs",
  showCount = true,
  className = "",
}: StandardTabsProps<T>) {
  function handleKeyDown(e: React.KeyboardEvent<HTMLButtonElement>, idx: number) {
    const enabledIndices = tabs
      .map((t, i) => (t.disabled ? -1 : i))
      .filter((i) => i !== -1);
    const pos = enabledIndices.indexOf(idx);
    if (pos === -1) return;

    let nextIdx = -1;
    if (e.key === "ArrowRight") {
      nextIdx = enabledIndices[(pos + 1) % enabledIndices.length];
    } else if (e.key === "ArrowLeft") {
      nextIdx = enabledIndices[(pos - 1 + enabledIndices.length) % enabledIndices.length];
    } else if (e.key === "Home") {
      nextIdx = enabledIndices[0];
    } else if (e.key === "End") {
      nextIdx = enabledIndices[enabledIndices.length - 1];
    }
    if (nextIdx !== -1) {
      e.preventDefault();
      onTabChange(tabs[nextIdx].id);
    }
  }

  return (
    <div
      className={`border-b border-[#E2E8F0] dark:border-slate-800 overflow-x-auto ${className}`}
    >
      <div
        role="tablist"
        aria-label={ariaLabel}
        className="flex items-center gap-1 min-w-max"
      >
        {tabs.map((tab, idx) => {
          const active = activeTab === tab.id;
          const Icon = tab.icon;
          const hasCount = showCount && typeof tab.count === "number";
          return (
            <button
              key={tab.id}
              role="tab"
              type="button"
              disabled={tab.disabled}
              aria-selected={active}
              tabIndex={active ? 0 : -1}
              onClick={() => !tab.disabled && onTabChange(tab.id)}
              onKeyDown={(e) => handleKeyDown(e, idx)}
              className={`inline-flex items-center gap-1.5 h-10 px-3.5 text-[13px] font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#102B3F] dark:focus-visible:ring-[#0F766E] disabled:opacity-45 disabled:cursor-not-allowed ${
                active
                  ? "border-[#102B3F] dark:border-[#0F766E] text-[#102B3F] dark:text-slate-100"
                  : "border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 hover:border-slate-300 dark:hover:border-slate-700"
              }`}
            >
              {Icon && <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />}
              <span>{tab.label}</span>
              {hasCount && (
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold leading-none tabular-nums ${
                    active
                      ? "bg-[#102B3F]/10 text-[#102B3F] dark:bg-[#0F766E]/25 dark:text-[#2dd4bf]"
                      : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400"
                  }`}
                >
                  {tab.count}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
