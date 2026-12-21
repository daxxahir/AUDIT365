"use client";

import React, { useMemo } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

interface PaginationBarProps {
  total: number;
  page: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: number) => void;
}

const PAGE_SIZES = [35, 50, 100, 250, 500];
const MIN_PAGINATION_THRESHOLD = 35;

function buildPageRange(current: number, totalPages: number): Array<number | "ellipsis"> {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i);
  }
  const pages = new Set<number>([0, totalPages - 1, current, current - 1, current + 1]);
  const sorted = Array.from(pages)
    .filter((p) => p >= 0 && p < totalPages)
    .sort((a, b) => a - b);

  const result: Array<number | "ellipsis"> = [];
  for (let i = 0; i < sorted.length; i++) {
    if (i > 0 && sorted[i] - sorted[i - 1] > 1) {
      result.push("ellipsis");
    }
    result.push(sorted[i]);
  }
  return result;
}

export function PaginationBar({
  total,
  page,
  pageSize,
  onPageChange,
  onPageSizeChange,
}: PaginationBarProps) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, totalPages - 1);
  const start = total === 0 ? 0 : safePage * pageSize + 1;
  const end = Math.min(total, (safePage + 1) * pageSize);

  const pageRange = useMemo(() => buildPageRange(safePage, totalPages), [safePage, totalPages]);

  if (total <= MIN_PAGINATION_THRESHOLD) {
    return null;
  }

  return (
    <footer
      aria-label="Table pagination"
      className="vx-card px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600 dark:text-slate-400"
    >
      <div className="tabular-nums">
        Showing{" "}
        <span className="font-semibold text-slate-900 dark:text-slate-100">
          {start.toLocaleString()}–{end.toLocaleString()}
        </span>{" "}
        of <span className="font-semibold text-slate-900 dark:text-slate-100">{total.toLocaleString()}</span>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1.5">
          <span className="text-slate-500 dark:text-slate-400">Rows:</span>
          <select
            value={pageSize}
            onChange={(e) => {
              onPageSizeChange(Number(e.target.value));
              onPageChange(0);
            }}
            aria-label="Rows per page"
            className="vx-input h-8 w-auto min-w-[68px] text-xs"
          >
            {PAGE_SIZES.map((sz) => (
              <option key={sz} value={sz}>
                {sz}
              </option>
            ))}
          </select>
        </label>

        <nav aria-label="Pagination" className="flex items-center gap-1">
          <button
            type="button"
            disabled={safePage === 0}
            onClick={() => onPageChange(Math.max(0, safePage - 1))}
            aria-label="Previous page"
            className="vx-btn-secondary h-8 px-2.5 gap-1"
          >
            <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Prev</span>
          </button>

          {pageRange.map((entry, idx) =>
            entry === "ellipsis" ? (
              <span key={`el-${idx}`} className="px-1.5 text-slate-400 select-none">
                …
              </span>
            ) : (
              <button
                key={entry}
                type="button"
                onClick={() => onPageChange(entry)}
                aria-label={`Page ${entry + 1}`}
                aria-current={entry === safePage ? "page" : undefined}
                className={`inline-flex items-center justify-center min-w-[32px] h-8 px-2 rounded-md text-xs font-medium tabular-nums transition-colors ${
                  entry === safePage
                    ? "bg-[#102B3F] text-white dark:bg-[#0F766E] shadow-sm"
                    : "border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-[#F1F5F9] dark:hover:bg-slate-800"
                }`}
              >
                {entry + 1}
              </button>
            ),
          )}

          <button
            type="button"
            disabled={safePage >= totalPages - 1}
            onClick={() => onPageChange(Math.min(totalPages - 1, safePage + 1))}
            aria-label="Next page"
            className="vx-btn-secondary h-8 px-2.5 gap-1"
          >
            <span className="hidden sm:inline">Next</span>
            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </nav>
      </div>
    </footer>
  );
}
