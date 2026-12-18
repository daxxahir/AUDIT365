"use client";

import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import {
  AlertTriangle,
  Bell,
  Check,
  CheckCheck,
  ExternalLink,
  ShieldAlert,
  X,
} from "lucide-react";
import {
  fetchNotifications,
  getNotificationStreamUrl,
  markAllNotificationsRead,
  markNotificationRead,
  updateAlertStatus,
  type NotificationItem,
} from "@/services/api";

function severityBadgeClass(severity: string): string {
  switch (severity.toLowerCase()) {
    case "critical":
      return "bg-red-100 text-red-800 border-red-300 dark:bg-red-950/60 dark:text-red-300 dark:border-red-800";
    case "high":
      return "bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800";
    case "medium":
      return "bg-yellow-100 text-yellow-800 border-yellow-300 dark:bg-yellow-950/60 dark:text-yellow-300 dark:border-yellow-800";
    default:
      return "bg-indigo-100 text-indigo-800 border-indigo-300 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800";
  }
}

export function NotificationCenter({ authenticated }: { authenticated: boolean }) {
  const [open, setOpen] = useState(false);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [toasts, setToasts] = useState<NotificationItem[]>([]);
  const [streamConnected, setStreamConnected] = useState(false);
  const [alertStatusMap, setAlertStatusMap] = useState<Record<string, "acknowledged" | "resolved">>({});
  const [busyAlertId, setBusyAlertId] = useState<string | null>(null);
  const [mounted, setMounted] = useState(false);
  const lastSeenRef = useRef<string | null>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  async function refreshNotifications() {
    try {
      const data = await fetchNotifications(false);
      setItems(data.items);
      setUnreadCount(data.unread_count);
      if (data.items.length > 0) {
        lastSeenRef.current = data.items[0].created_at;
      }
    } catch {
      // ignore transient fetch errors
    }
  }

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  useEffect(() => {
    if (!authenticated) {
      setItems([]);
      setUnreadCount(0);
      setToasts([]);
      setStreamConnected(false);
      return;
    }

    let cancelled = false;
    async function loadInitial() {
      try {
        const data = await fetchNotifications(false);
        if (cancelled) return;
        setItems(data.items);
        setUnreadCount(data.unread_count);
        if (data.items.length > 0) {
          lastSeenRef.current = data.items[0].created_at;
        }
      } catch {
        // ignore transient fetch errors
      }
    }
    void loadInitial();

    let es: EventSource | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    function connectStream() {
      if (cancelled) return;
      const url = getNotificationStreamUrl(lastSeenRef.current);
      if (!url) return;
      es = new EventSource(url);

      es.addEventListener("connected", () => {
        if (!cancelled) setStreamConnected(true);
      });

      es.addEventListener("notification.created", (ev: MessageEvent) => {
        try {
          const incoming = JSON.parse(ev.data) as NotificationItem;
          lastSeenRef.current = incoming.created_at;
          let isNew = false;
          setItems((prev) => {
            if (prev.some((x) => x.id === incoming.id)) return prev;
            isNew = true;
            return [incoming, ...prev].slice(0, 100);
          });
          if (isNew) {
            if (!incoming.is_read) {
              setUnreadCount((c) => c + 1);
            }
            setToasts((prev) => [incoming, ...prev.filter((t) => t.id !== incoming.id)].slice(0, 3));
            setTimeout(() => {
              setToasts((prev) => prev.filter((t) => t.id !== incoming.id));
            }, 8000);
          }
        } catch {
          // ignore malformed payload
        }
      });

      es.addEventListener("rbac.updated", () => {
        window.dispatchEvent(new Event("veridox-auth-changed"));
      });

      es.onerror = () => {
        setStreamConnected(false);
        es?.close();
        es = null;
        if (!cancelled) {
          reconnectTimer = setTimeout(connectStream, 3000);
        }
      };
    }

    connectStream();

    return () => {
      cancelled = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      es?.close();
    };
  }, [authenticated]);

  async function handleMarkRead(id: string) {
    try {
      const updated = await markNotificationRead(id);
      setItems((prev) => prev.map((x) => (x.id === id ? updated : x)));
      setUnreadCount((c) => Math.max(0, c - 1));
    } catch {
      // ignore
    }
  }

  async function handleMarkAllRead() {
    try {
      await markAllNotificationsRead();
      const nowIso = new Date().toISOString();
      setItems((prev) => prev.map((x) => ({ ...x, is_read: true, read_at: x.read_at || nowIso })));
      setUnreadCount(0);
    } catch {
      // ignore
    }
  }

  async function handleAlertAction(notif: NotificationItem, status: "acknowledged" | "resolved") {
    if (!notif.alert_id) return;
    setBusyAlertId(notif.alert_id);
    try {
      await updateAlertStatus(notif.alert_id, status);
      setAlertStatusMap((prev) => ({ ...prev, [notif.alert_id as string]: status }));
      if (!notif.is_read) {
        await handleMarkRead(notif.id);
      }
    } catch {
      // ignore if user lacks findings.update permission
    } finally {
      setBusyAlertId(null);
    }
  }

  if (!authenticated) return null;

  const visibleItems = unreadOnly ? items.filter((i) => !i.is_read) : items;

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setOpen(true);
          void refreshNotifications();
        }}
        className="relative p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
        aria-label={`Notifications (${unreadCount} unread)`}
        title={streamConnected ? "Real-time alerts connected" : "Connecting to alert stream..."}
      >
        <Bell className="h-5 w-5" />
        {unreadCount > 0 && (
          <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white text-[10px] font-bold flex items-center justify-center shadow">
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        )}
        <span
          className={`absolute bottom-1.5 right-1.5 h-2 w-2 rounded-full ring-2 ring-white dark:ring-slate-900 ${
            streamConnected ? "bg-emerald-500" : "bg-amber-400"
          }`}
        />
      </button>

      {mounted &&
        createPortal(
          <>
            {/* Real-time Toast Stack */}
            {toasts.length > 0 && (
        <div className="fixed top-20 right-4 z-50 w-80 sm:w-96 space-y-2 pointer-events-none">
          {toasts.map((t) => (
            <div
              key={t.id}
              role="alert"
              className="pointer-events-auto rounded-xl border border-red-300 dark:border-red-800 bg-white dark:bg-slate-900 p-3.5 shadow-xl flex items-start gap-3 animate-in fade-in slide-in-from-right-4"
            >
              <ShieldAlert className="h-5 w-5 shrink-0 text-red-600 dark:text-red-400 mt-0.5" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className={`text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded border ${severityBadgeClass(t.severity)}`}>
                    {t.severity}
                  </span>
                  <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {t.title}
                  </span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 line-clamp-2">{t.message}</p>
                {t.link_url && (
                  <Link
                    href={t.link_url}
                    onClick={() => setToasts((prev) => prev.filter((x) => x.id !== t.id))}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-600 dark:text-indigo-400 hover:underline mt-1.5"
                  >
                    <span>Inspect</span>
                    <ExternalLink className="h-3 w-3" />
                  </Link>
                )}
              </div>
              <button
                type="button"
                onClick={() => setToasts((prev) => prev.filter((x) => x.id !== t.id))}
                className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                aria-label="Dismiss alert toast"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Slide-over Notification Drawer */}
      {open && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-[1px]" onClick={() => setOpen(false)} />
          <aside
            role="dialog"
            aria-modal="true"
            aria-label="Notifications"
            className="relative z-10 w-full max-w-md bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col h-full"
          >
            <div className="flex items-center justify-between px-4 py-3.5 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2 min-w-0">
                <AlertTriangle className="h-4 w-4 text-indigo-500 shrink-0" />
                <h2 className="font-semibold text-sm truncate">Security &amp; Alert Notifications</h2>
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium border shrink-0 ${
                    streamConnected
                      ? "border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300"
                      : "border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300"
                  }`}
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${streamConnected ? "bg-emerald-500" : "bg-amber-500"}`} />
                  {streamConnected ? "Live" : "Syncing"}
                </span>
                {unreadCount > 0 && (
                  <span className="text-xs font-semibold rounded-full bg-red-100 dark:bg-red-950/60 text-red-700 dark:text-red-300 px-2 py-0.5 shrink-0">
                    {unreadCount} unread
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Close notifications"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex items-center justify-between px-4 py-2 border-b border-slate-100 dark:border-slate-800 text-xs">
              <label className="flex items-center gap-1.5 cursor-pointer text-slate-600 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={unreadOnly}
                  onChange={(e) => setUnreadOnly(e.target.checked)}
                />
                <span>Unread only</span>
              </label>
              <button
                type="button"
                onClick={() => void handleMarkAllRead()}
                disabled={unreadCount === 0}
                className="inline-flex items-center gap-1 font-medium text-indigo-600 dark:text-indigo-400 disabled:opacity-40 hover:underline"
              >
                <CheckCheck className="h-3.5 w-3.5" />
                <span>Mark all read</span>
              </button>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
              {visibleItems.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  No {unreadOnly ? "unread " : ""}notifications yet.
                </div>
              ) : (
                visibleItems.map((n) => (
                  <div
                    key={n.id}
                    className={`p-4 space-y-1.5 transition-colors ${
                      n.is_read ? "opacity-75" : "bg-indigo-50/40 dark:bg-indigo-950/20"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className={`text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded border shrink-0 ${severityBadgeClass(n.severity)}`}>
                          {n.severity}
                        </span>
                        <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {n.title}
                        </span>
                      </div>
                      {!n.is_read && (
                        <button
                          type="button"
                          onClick={() => void handleMarkRead(n.id)}
                          className="p-1 rounded text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400"
                          title="Mark as read"
                          aria-label="Mark as read"
                        >
                          <Check className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300">{n.message}</p>
                    {n.alert_id && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-1">
                        {alertStatusMap[n.alert_id] ? (
                          <span className="inline-flex items-center rounded-full border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 px-2 py-0.5 text-[10px] font-medium capitalize text-emerald-700 dark:text-emerald-300">
                            Alert {alertStatusMap[n.alert_id]}
                          </span>
                        ) : (
                          <>
                            <button
                              type="button"
                              disabled={busyAlertId === n.alert_id}
                              onClick={() => void handleAlertAction(n, "acknowledged")}
                              className="vx-btn-secondary py-0.5 px-2 text-[11px]"
                            >
                              Acknowledge
                            </button>
                            <button
                              type="button"
                              disabled={busyAlertId === n.alert_id}
                              onClick={() => void handleAlertAction(n, "resolved")}
                              className="vx-btn-success-solid py-0.5 px-2 text-[11px]"
                            >
                              Resolve
                            </button>
                          </>
                        )}
                      </div>
                    )}
                    <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 pt-1">
                      <span>{new Date(n.created_at).toLocaleString()}</span>
                      {n.link_url && (
                        <Link
                          href={n.link_url}
                          onClick={() => {
                            if (!n.is_read) void handleMarkRead(n.id);
                            setOpen(false);
                          }}
                          className="inline-flex items-center gap-1 font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
                        >
                          <span>Open</span>
                          <ExternalLink className="h-3 w-3" />
                        </Link>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </aside>
        </div>
      )}
          </>,
          document.body,
        )}
    </>
  );
}
