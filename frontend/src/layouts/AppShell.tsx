"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  AlertTriangle,
  Building2,
  ChevronRight,
  FileSearch,
  FileSpreadsheet,
  History,
  LayoutDashboard,
  Loader2,
  LogOut,
  Menu,
  Moon,
  RefreshCw,
  Server,
  Settings,
  Shield,
  ShieldCheck,
  Sun,
  UserCircle,
  Users,
  X,
} from "lucide-react";
import { ClientWorkspaceSelector } from "@/components/ClientWorkspaceSelector";
import { GlobalSearch } from "@/components/GlobalSearch";
import { KeyboardShortcuts } from "@/components/KeyboardShortcuts";
import { NotificationCenter } from "@/components/NotificationCenter";
import { QuickCreateMenu } from "@/components/QuickCreateMenu";
import { useAuth } from "@/contexts/AuthContext";
import { useClientWorkspace } from "@/contexts/ClientContext";

interface NavItem {
  label: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  perm?: string;
  group: "Operations" | "Management" | "Administration";
}

// Roles & Permissions is integrated into the Users module (/admin/users?tab=roles).
const NAV_ITEMS: NavItem[] = [
  { label: "Dashboard", href: "/", icon: LayoutDashboard, group: "Operations" },
  { label: "Audit Events", href: "/events", icon: FileSearch, perm: "audit_events.read", group: "Operations" },
  { label: "Alerts", href: "/findings", icon: AlertTriangle, perm: "findings.read", group: "Operations" },
  { label: "Clients", href: "/clients", icon: Building2, perm: "clients.read", group: "Management" },
  { label: "Connected Systems", href: "/systems", icon: Server, perm: "systems.read", group: "Management" },
  { label: "Reports", href: "/reports", icon: FileSpreadsheet, perm: "findings.read", group: "Management" },
  { label: "Users", href: "/admin/users", icon: Users, perm: "users.read", group: "Administration" },
  { label: "Access Logs", href: "/admin/access-logs", icon: History, perm: "settings.read", group: "Administration" },
];

const ROUTE_PERMS: Array<{ prefix: string; perm: string }> = [
  { prefix: "/clients", perm: "clients.read" },
  { prefix: "/systems", perm: "systems.read" },
  { prefix: "/events", perm: "audit_events.read" },
  { prefix: "/alerts", perm: "findings.read" },
  { prefix: "/findings", perm: "findings.read" },
  { prefix: "/reports", perm: "findings.read" },
  { prefix: "/admin/users", perm: "users.read" },
  { prefix: "/admin/roles", perm: "roles.read" },
  { prefix: "/admin/access-logs", perm: "settings.read" },
];

const SEGMENT_LABELS: Record<string, string> = {
  clients: "Clients",
  systems: "Connected Systems",
  events: "Audit Events",
  alerts: "Alerts",
  findings: "Findings",
  reports: "Reports",
  profile: "Profile",
  admin: "Administration",
  users: "Users & Access",
  roles: "Roles & Permissions",
  "access-logs": "Access Logs",
  login: "Sign In",
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return name.trim().slice(0, 2).toUpperCase() || "U";
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, authChecked, signOut } = useAuth();
  const { activeClient, isAllClients } = useClientWorkspace();

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const userMenuRef = useRef<HTMLDivElement | null>(null);
  const [dark, setDark] = useState(false);

  const isLoginRoute = pathname === "/login";

  useEffect(() => {
    try {
      if (window.localStorage.getItem("veridox_theme") === "dark") {
        setDark(true);
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  function toggleTheme() {
    setDark((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem("veridox_theme", next ? "dark" : "light");
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }

  // Enforce clean auth redirects without loops.
  useEffect(() => {
    if (!authChecked) return;
    if (!user && !isLoginRoute) {
      const nextParam = pathname && pathname !== "/" ? `?next=${encodeURIComponent(pathname)}` : "";
      router.replace(`/login${nextParam}`);
    } else if (user && isLoginRoute) {
      router.replace("/");
    }
  }, [authChecked, user, isLoginRoute, pathname, router]);

  // If a specific client workspace is selected, hide the global /clients directory route.
  useEffect(() => {
    if (authChecked && user && !isAllClients && pathname === "/clients") {
      router.replace("/");
    }
  }, [authChecked, user, isAllClients, pathname, router]);

  // Reset transient menus on every route transition.
  useEffect(() => {
    setUserMenuOpen(false);
    setSidebarOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!sidebarOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setSidebarOpen(false);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [sidebarOpen]);

  useEffect(() => {
    if (!userMenuOpen) return;
    function onDocClick(e: MouseEvent) {
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) {
        setUserMenuOpen(false);
      }
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setUserMenuOpen(false);
    }
    document.addEventListener("mousedown", onDocClick);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [userMenuOpen]);

  async function handleLogout() {
    setUserMenuOpen(false);
    setSidebarOpen(false);
    await signOut();
    router.replace("/login");
  }

  // Dedicated standalone layout for Sign In — never leak sidebar, top bar, or stale user info.
  if (isLoginRoute) {
    return (
      <div className={dark ? "dark" : ""}>
        <div className="min-h-screen bg-[#F8FAFC] dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
          <div className="fixed top-4 right-4 z-20">
            <button
              type="button"
              onClick={toggleTheme}
              className="p-2 rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 shadow-sm transition-colors"
              aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}
            >
              {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
          <main id="main-content" className="flex-1 flex items-center justify-center p-4 sm:p-6">
            {children}
          </main>
        </div>
      </div>
    );
  }

  // Prevent flickering or flashing protected content while auth initializes or redirects to /login.
  if (!authChecked || !user) {
    return (
      <div className={dark ? "dark" : ""}>
        <div className="min-h-screen bg-[#F8FAFC] dark:bg-slate-950 flex items-center justify-center p-4">
          <div className="flex items-center gap-3 text-sm text-slate-600 dark:text-slate-300">
            <Loader2 className="h-5 w-5 animate-spin text-[#0F766E]" />
            <span>{!authChecked ? "Verifying session..." : "Redirecting to sign in..."}</span>
          </div>
        </div>
      </div>
    );
  }

  const rawSegments = pathname === "/" ? [] : pathname.split("/").filter(Boolean);
  const breadcrumbs =
    rawSegments.length === 0
      ? [{ label: "Dashboard", href: "/" }]
      : rawSegments.map((seg, idx) => ({
          label: SEGMENT_LABELS[seg] ?? (UUID_RE.test(seg) ? "Details" : seg),
          href: seg === "admin" ? null : `/${rawSegments.slice(0, idx + 1).join("/")}`,
        }));

  const visibleNav = NAV_ITEMS.filter(
    (item) => (!item.perm || user.permissions.includes(item.perm)) && (isAllClients || item.href !== "/clients"),
  );
  const requiredPerm = ROUTE_PERMS.find((r) => pathname.startsWith(r.prefix))?.perm;
  const routeDenied = Boolean(requiredPerm && !user.permissions.includes(requiredPerm));

  return (
    <div className={dark ? "dark" : ""}>
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-lg focus:bg-[#102B3F] focus:px-3 focus:py-2 focus:text-xs focus:font-semibold focus:text-white focus:shadow-lg"
      >
        Skip to main content
      </a>
      <div className="min-h-screen bg-[var(--bg)] text-slate-900 dark:bg-slate-950 dark:text-slate-100 flex overflow-x-clip">
        {sidebarOpen && (
          <div
            className="fixed inset-0 z-30 bg-slate-900/40 backdrop-blur-[1px] lg:hidden"
            onClick={() => setSidebarOpen(false)}
            aria-hidden="true"
          />
        )}
        <aside
          aria-label="Primary navigation"
          className={`fixed inset-y-0 left-0 z-40 w-56 flex flex-col transform bg-white dark:bg-slate-900 border-r border-[#E2E8F0] dark:border-slate-800 transition-transform duration-200 ease-out lg:sticky lg:top-0 lg:h-screen lg:shrink-0 lg:translate-x-0 ${
            sidebarOpen ? "translate-x-0" : "-translate-x-full"
          }`}
        >
          <div className="flex h-14 shrink-0 items-center justify-between px-4 border-b border-[#E2E8F0] dark:border-slate-800">
            <Link
              href="/"
              className="flex items-center gap-2 font-semibold tracking-tight text-[15px] text-[#102B3F] dark:text-slate-100"
            >
              <ShieldCheck className="h-5 w-5 text-[#0F766E]" />
              <span>VERIDOX</span>
            </Link>
            <button
              type="button"
              onClick={() => setSidebarOpen(false)}
              className="lg:hidden p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="Close navigation"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <ClientWorkspaceSelector />
          <nav className="p-2.5 space-y-3.5 flex-1 overflow-y-auto">
            {(["Operations", "Management", "Administration"] as const).map((groupName) => {
              const groupItems = visibleNav.filter((item) => item.group === groupName);
              if (groupItems.length === 0) return null;
              return (
                <div key={groupName} className="space-y-0.5">
                  <div className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    {groupName}
                  </div>
                  {groupItems.map((item) => {
                    const Icon = item.icon;
                    const active =
                      item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        aria-current={active ? "page" : undefined}
                        className={`flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13px] font-medium transition-colors ${
                          active
                            ? "bg-[#102B3F] text-white dark:bg-[#0F766E]"
                            : "text-slate-600 dark:text-slate-300 hover:bg-[#F1F5F9] dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white"
                        }`}
                      >
                        <Icon className="h-4 w-4 shrink-0" />
                        <span className="truncate">{item.label}</span>
                      </Link>
                    );
                  })}
                </div>
              );
            })}
          </nav>

          <div
            ref={userMenuRef}
            className="relative shrink-0 border-t border-[#E2E8F0] dark:border-slate-800 p-3"
          >
            {userMenuOpen && (
              <div
                role="menu"
                aria-label="Account actions"
                className="absolute bottom-full left-3 right-3 mb-2 rounded-xl border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-slate-800 shadow-xl py-1.5 z-50"
              >
                <Link
                  href="/profile"
                  role="menuitem"
                  onClick={() => setUserMenuOpen(false)}
                  className="flex items-center gap-2.5 px-3.5 py-2 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700/60"
                >
                  <Settings className="h-4 w-4 text-slate-400" />
                  <span>Profile &amp; Security</span>
                </Link>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    toggleTheme();
                    setUserMenuOpen(false);
                  }}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700/60"
                >
                  {dark ? (
                    <Sun className="h-4 w-4 text-slate-400" />
                  ) : (
                    <Moon className="h-4 w-4 text-slate-400" />
                  )}
                  <span>{dark ? "Light Mode" : "Dark Mode"}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => window.location.reload()}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700/60"
                >
                  <RefreshCw className="h-4 w-4 text-slate-400" />
                  <span>Reload</span>
                </button>
                <div className="my-1 border-t border-slate-200 dark:border-slate-700" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => void handleLogout()}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2 text-sm text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                >
                  <LogOut className="h-4 w-4" />
                  <span>Sign Out</span>
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => setUserMenuOpen((prev) => !prev)}
              className="w-full flex items-center gap-2.5 rounded-lg p-1.5 text-left hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              aria-expanded={userMenuOpen}
              aria-haspopup="menu"
              aria-label="Account menu"
            >
              <span className="h-9 w-9 shrink-0 rounded-full bg-[#102B3F] dark:bg-[#0F766E] text-white text-xs font-semibold flex items-center justify-center">
                {getInitials(user.display_name || user.email)}
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium truncate text-slate-900 dark:text-slate-100">
                  {user.display_name}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  {user.email}
                </div>
              </div>
            </button>
          </div>
        </aside>

        <div className="flex-1 flex flex-col min-w-0">
          <header className="sticky top-0 z-30 h-14 shrink-0 bg-white dark:bg-slate-900 border-b border-[#E2E8F0] dark:border-slate-800 px-3 sm:px-6 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 sm:gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                className="lg:hidden p-1.5 -ml-1 rounded-md text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
                aria-label="Open navigation"
              >
                <Menu className="h-5 w-5" />
              </button>
              <nav
                aria-label="Breadcrumb"
                className="flex items-center gap-1.5 text-[13px] text-slate-500 dark:text-slate-400 min-w-0 overflow-hidden"
              >
                <Link
                  href="/"
                  className="font-semibold text-[#102B3F] dark:text-slate-100 hover:text-[#0F766E] transition-colors shrink-0"
                >
                  VERIDOX
                </Link>
                {activeClient && (
                  <>
                    <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                    <span className="inline-flex items-center rounded bg-[#102B3F]/8 dark:bg-[#0F766E]/20 px-1.5 py-0.5 text-[11px] font-medium text-[#102B3F] dark:text-[#2dd4bf] truncate max-w-[160px]">
                      {activeClient.company_name}
                    </span>
                  </>
                )}
                {breadcrumbs.map((crumb, idx) => {
                  const isLast = idx === breadcrumbs.length - 1;
                  return (
                    <React.Fragment key={`${crumb.label}-${idx}`}>
                      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                      {isLast || !crumb.href ? (
                        <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
                          {crumb.label}
                        </span>
                      ) : (
                        <Link
                          href={crumb.href}
                          className="hover:text-slate-900 dark:hover:text-white transition-colors truncate"
                        >
                          {crumb.label}
                        </Link>
                      )}
                    </React.Fragment>
                  );
                })}
              </nav>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <QuickCreateMenu user={user} />
              <GlobalSearch authenticated={Boolean(user)} />
              <KeyboardShortcuts authenticated={Boolean(user)} />
              <NotificationCenter authenticated={Boolean(user)} />
              <Link
                href="/profile"
                className="hidden sm:inline-flex lg:hidden p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Profile"
              >
                <UserCircle className="h-5 w-5" />
              </Link>
            </div>
          </header>

          <main id="main-content" className="flex-1 min-w-0 p-4 sm:p-5 lg:p-6">
            <div className="mx-auto w-full max-w-[1440px]">
              {routeDenied ? (
                <div
                  className="vx-card-elevated p-6 sm:p-8 max-w-xl mx-auto mt-8 text-center space-y-3"
                  role="alert"
                >
                  <div className="mx-auto h-11 w-11 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 flex items-center justify-center">
                    <Shield className="h-5 w-5 text-amber-700 dark:text-amber-400" />
                  </div>
                  <h1 className="text-lg font-bold text-slate-900 dark:text-slate-50">
                    Access Restricted
                  </h1>
                  <p className="text-sm text-slate-600 dark:text-slate-400">
                    Your current role does not include the{" "}
                    <code className="font-mono text-xs bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">
                      {requiredPerm}
                    </code>{" "}
                    permission required for this view. Access updates automatically if an administrator grants this permission.
                  </p>
                  <div className="pt-2">
                    <Link href="/" className="vx-btn-primary">
                      Return to Dashboard
                    </Link>
                  </div>
                </div>
              ) : (
                <div key={user.id}>{children}</div>
              )}
            </div>
          </main>
        </div>
      </div>
    </div>
  );
}
