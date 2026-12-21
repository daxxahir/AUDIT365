"use client";

import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, Archive, Trash2, X } from "lucide-react";

export type DeleteMode = "soft" | "hard";

interface DeleteConfirmDialogProps {
  open: boolean;
  title: string;
  itemName?: string;
  description: string;
  supportsSoftDelete?: boolean;
  defaultMode?: DeleteMode;
  softLabel?: string;
  softDescription?: string;
  hardLabel?: string;
  hardDescription?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  busy?: boolean;
  onConfirm: (mode: DeleteMode) => void;
  onCancel: () => void;
}

export function DeleteConfirmDialog({
  open,
  title,
  itemName,
  description,
  supportsSoftDelete = false,
  defaultMode = "soft",
  softLabel = "Soft Delete (Archive / Deactivate)",
  softDescription = "Preserves audit history and references while disabling active use.",
  hardLabel = "Hard Delete (Permanent)",
  hardDescription = "Permanently removes the record from the database. Cannot be undone.",
  confirmLabel,
  cancelLabel = "Cancel",
  busy = false,
  onConfirm,
  onCancel,
}: DeleteConfirmDialogProps) {
  const [mounted, setMounted] = useState(false);
  const [mode, setMode] = useState<DeleteMode>(supportsSoftDelete ? defaultMode : "hard");

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (open) {
      setMode(supportsSoftDelete ? defaultMode : "hard");
    }
  }, [open, supportsSoftDelete, defaultMode]);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && !busy) {
        onCancel();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, busy, onCancel]);

  if (!open || !mounted) return null;

  const resolvedConfirm =
    confirmLabel ||
    (supportsSoftDelete ? (mode === "soft" ? "Archive" : "Delete Permanently") : "Delete");

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      role="alertdialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        className="fixed inset-0 bg-slate-900/45"
        onClick={() => !busy && onCancel()}
        aria-hidden="true"
      />
      <div className="relative z-10 w-full max-w-md rounded-xl border border-[#E2E8F0] dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl p-5 space-y-4">
        <div className="flex items-start gap-3">
          <div className="h-9 w-9 shrink-0 rounded-lg flex items-center justify-center bg-red-50 dark:bg-red-950/50 text-red-600 dark:text-red-400 border border-red-200 dark:border-red-900">
            <AlertTriangle className="h-4 w-4" />
          </div>
          <div className="flex-1 min-w-0">
            <h3 className="text-[15px] font-semibold text-slate-900 dark:text-slate-50">{title}</h3>
            {itemName && (
              <div className="text-xs font-mono text-slate-500 dark:text-slate-400 truncate mt-0.5">
                {itemName}
              </div>
            )}
            <p className="text-[13px] text-slate-600 dark:text-slate-300 mt-1">{description}</p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
            aria-label="Close dialog"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {supportsSoftDelete && (
          <div className="space-y-2" role="radiogroup" aria-label="Delete mode">
            <label
              className={`flex items-start gap-2.5 rounded-lg border p-3 cursor-pointer transition-colors ${
                mode === "soft"
                  ? "border-[#102B3F] dark:border-[#0F766E] bg-[#102B3F]/5 dark:bg-[#0F766E]/15"
                  : "border-[#E2E8F0] dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50"
              }`}
            >
              <input
                type="radio"
                name="delete-mode"
                checked={mode === "soft"}
                onChange={() => setMode("soft")}
                className="mt-0.5"
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
                  <Archive className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                  <span>{softLabel}</span>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{softDescription}</p>
              </div>
            </label>

            <label
              className={`flex items-start gap-2.5 rounded-lg border p-3 cursor-pointer transition-colors ${
                mode === "hard"
                  ? "border-red-500 bg-red-50/70 dark:bg-red-950/30"
                  : "border-[#E2E8F0] dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50"
              }`}
            >
              <input
                type="radio"
                name="delete-mode"
                checked={mode === "hard"}
                onChange={() => setMode("hard")}
                className="mt-0.5"
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-red-700 dark:text-red-300">
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>{hardLabel}</span>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{hardDescription}</p>
              </div>
            </label>
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
          <button type="button" onClick={onCancel} disabled={busy} className="vx-btn-secondary">
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={() => onConfirm(mode)}
            disabled={busy}
            className={`inline-flex items-center justify-center h-8 rounded-md px-3 text-xs font-medium text-white disabled:opacity-50 transition-colors ${
              supportsSoftDelete && mode === "soft"
                ? "bg-amber-600 hover:bg-amber-700"
                : "bg-red-600 hover:bg-red-700"
            }`}
          >
            {busy ? "Working..." : resolvedConfirm}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
