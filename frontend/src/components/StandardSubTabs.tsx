"use client";

import React from "react";
import { StandardTabs, type StandardTabItem } from "@/components/StandardTabs";

export type StandardSubTabItem<T extends string = string> = StandardTabItem<T>;

interface StandardSubTabsProps<T extends string = string> {
  tabs: ReadonlyArray<StandardSubTabItem<T>>;
  activeTab: T;
  onTabChange: (id: T) => void;
  ariaLabel?: string;
  showCount?: boolean;
  className?: string;
}

/**
 * Standardized subtab wrapper — delegates directly to StandardTabs so every
 * tab and subtab in VERIDOX shares the exact same icon + label + count + underline style.
 */
export function StandardSubTabs<T extends string = string>({
  tabs,
  activeTab,
  onTabChange,
  ariaLabel = "Secondary tabs",
  showCount = true,
  className = "",
}: StandardSubTabsProps<T>) {
  return (
    <StandardTabs
      tabs={tabs}
      activeTab={activeTab}
      onTabChange={onTabChange}
      ariaLabel={ariaLabel}
      showCount={showCount}
      className={className}
    />
  );
}
