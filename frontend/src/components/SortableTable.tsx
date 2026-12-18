"use client";

import React, { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";

export type SortDirection = "asc" | "desc";

export interface SortState<K extends string = string> {
  key: K;
  direction: SortDirection;
}

export type SortValue = string | number | boolean | Date | null | undefined;

function compareValues(a: SortValue, b: SortValue, direction: SortDirection): number {
  const aEmpty = a === null || a === undefined || a === "";
  const bEmpty = b === null || b === undefined || b === "";
  if (aEmpty && bEmpty) return 0;
  if (aEmpty) return 1;
  if (bEmpty) return -1;

  let cmp = 0;
  if (a instanceof Date && b instanceof Date) {
    cmp = a.getTime() - b.getTime();
  } else if (typeof a === "number" && typeof b === "number") {
    cmp = a - b;
  } else if (typeof a === "boolean" && typeof b === "boolean") {
    cmp = Number(a) - Number(b);
  } else {
    cmp = String(a).localeCompare(String(b), undefined, {
      numeric: true,
      sensitivity: "base",
    });
  }

  return direction === "asc" ? cmp : -cmp;
}

export function useTableSort<T, K extends string = string>(
  items: T[],
  getValue: (item: T, key: K) => SortValue,
  options?: {
    defaultSort?: NoInfer<SortState<K>> | null;
    onSortChange?: () => void;
  },
) {
  const [sort, setSort] = useState<SortState<K> | null>(options?.defaultSort ?? null);

  function toggleSort(key: K) {
    setSort((prev) => {
      if (!prev || prev.key !== key) return { key, direction: "asc" };
      if (prev.direction === "asc") return { key, direction: "desc" };
      return null;
    });
    options?.onSortChange?.();
  }

  const sortedItems = useMemo(() => {
    if (!sort) return items;
    return [...items].sort((a, b) =>
      compareValues(getValue(a, sort.key), getValue(b, sort.key), sort.direction),
    );
  }, [items, sort, getValue]);

  return { sort, setSort, toggleSort, sortedItems };
}

interface SortableThProps<K extends string = string> {
  label: string;
  sortKey: K;
  sort: SortState<K> | null;
  onSort: (key: K) => void;
  className?: string;
}

export function SortableTh<K extends string = string>({
  label,
  sortKey,
  sort,
  onSort,
  className = "px-4 py-3",
}: SortableThProps<K>) {
  const active = sort?.key === sortKey;
  const ariaSort = active
    ? sort.direction === "asc"
      ? "ascending"
      : "descending"
    : "none";

  return (
    <th className={className} aria-sort={ariaSort}>
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className="inline-flex cursor-pointer items-center gap-1.5 uppercase tracking-wide hover:text-slate-900 dark:hover:text-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 rounded transition-colors select-none"
      >
        <span>{label}</span>
        {active ? (
          sort.direction === "asc" ? (
            <ArrowUp className="h-3.5 w-3.5 text-indigo-500" />
          ) : (
            <ArrowDown className="h-3.5 w-3.5 text-indigo-500" />
          )
        ) : (
          <ArrowUpDown className="h-3.5 w-3.5 opacity-45" />
        )}
      </button>
    </th>
  );
}
