"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Building2,
  ChevronRight,
  FileSearch,
  FolderKanban,
  LayoutDashboard,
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
import { fetchCurrentUser, getStoredTokens, logoutUser, type UserProfile } from "@/services/api";

const NAV_ITEMS = [
  { label: "Dashboard", href: "/", icon: LayoutDashboard },
  { label: "Clients", href: "/clients", icon: Building2 },
  { label: "Engagements", href: "/engagements", icon: FolderKanban },
  { label: "Connected Systems", href: "/systems", icon: Server },
  { label: "Audit Events", href: "/events", icon: FileSearch },
  { label: "Users", href: "/admin/users", icon: Users, perm: "users.read" },
  { label: "Roles", href: "/admin/roles", icon: Shield, perm: "roles.read" },
];

const PUBLIC_PATHS = new Set(["/", "/login"]);

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const userMenuRef = useRef<HTMLDivElement | null>(null);
  const [dark, setDark] = useState(false);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [authChecked, setAuthChecked] = useState(false);

  useEffect(() => {
    let active = true;
    async function syncUser() {
      const { access } = getStoredTokens();
      if (!access) {
        if (active) {
          setUser(null);
          setAuthChecked(true);
        }
        return;
      }
      try {
        const profile = await fetchCurrentUser();
        if (active) setUser(profile);
      } catch {
        if (active) setUser(null);
      } finally {
        if (active) setAuthChecked(true);
      }
    }

    void syncUser();
    const onAuthChange = () => {
      void syncUser();
    };
    window.addEventListener("veridox-auth-changed", onAuthChange);
    return () => {
      active = false;
      window.removeEventListener("veridox-auth-changed", onAuthChange);
    };
  }, []);

  useEffect(() => {
    if (authChecked && !user && !PUBLIC_PATHS.has(pathname)) {
      router.replace("/login");
    }
  }, [authChecked, user, pathname, router]);

  async function handleLogout() {
    setUserMenuOpen(false);
    await logoutUser();
    setUser(null);
    router.push("/login");
  }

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
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [userMenuOpen]);

  function getInitials(name: string): string {
    const parts = name.trim().split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
    }
    return name.trim().slice(0, 2).toUpperCase() || "U";
  }

  const segments = pathname === "/" ? ["Dashboard"] : pathname.split("/").filter(Boolean);
  const visibleNav = NAV_ITEMS.filter((item) => !item.perm || user?.permissions.includes(item.perm));

  return (
    <div className={dark ? "dark" : ""}>
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-lg focus:bg-indigo-600 focus:px-3 focus:py-2 focus:text-xs focus:font-semibold focus:text-white focus:shadow-lg"
      >
        Skip to main content
      </a>
      <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100 flex overflow-x-clip">
        {sidebarOpen && (
          <div
            className="fixed inset-0 z-30 bg-slate-900/40 backdrop-blur-[1px] lg:hidden"
            onClick={() => setSidebarOpen(false)}
            aria-hidden="true"
          />
        )}
        <aside
          aria-label="Primary navigation"
          className={`fixed inset-y-0 left-0 z-40 w-64 flex flex-col transform bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 transition-transform duration-200 ease-out lg:sticky lg:top-0 lg:h-screen lg:shrink-0 lg:translate-x-0 ${
            sidebarOpen ? "translate-x-0" : "-translate-x-full"
          }`}
        >
          <div className="flex h-16 shrink-0 items-center justify-between px-4 border-b border-slate-200 dark:border-slate-800">
            <Link href="/" className="flex items-center gap-2 font-bold tracking-tight text-lg">
              <ShieldCheck className="h-6 w-6 text-indigo-500" />
              <span>VERIDOX</span>
            </Link>
            <button
              type="button"
              onClick={() => setSidebarOpen(false)}
              className="lg:hidden p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="Close navigation"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
          <nav className="p-3 space-y-1 flex-1 overflow-y-auto">
            {visibleNav.map((item) => {
              const Icon = item.icon;
              const active = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                    active
                      ? "bg-indigo-600 text-white shadow-sm"
                      : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white"
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>

          <div ref={userMenuRef} className="relative shrink-0 border-t border-slate-200 dark:border-slate-800 p-3">
            {user && userMenuOpen && (
              <div className="absolute bottom-full left-3 right-3 mb-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-xl py-1.5 z-50">
                <Link
                  href="/profile"
                  onClick={() => setUserMenuOpen(false)}
                  className="flex items-center gap-2.5 px-3.5 py-2 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700/60"
                >
                  <Settings className="h-4 w-4 text-slate-400" />
                  <span>Settings</span>
                </Link>
                <button
                  type="button"
                  onClick={() => {
                    setDark((prev) => !prev);
                    setUserMenuOpen(false);
                  }}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700/60"
                >
                  {dark ? <Sun className="h-4 w-4 text-slate-400" /> : <Moon className="h-4 w-4 text-slate-400" />}
                  <span>{dark ? "Light Mode" : "Dark Mode"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700/60"
                >
                  <RefreshCw className="h-4 w-4 text-slate-400" />
                  <span>Reload</span>
                </button>
                <div className="my-1 border-t border-slate-200 dark:border-slate-700" />
                <button
                  type="button"
                  onClick={() => void handleLogout()}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700/60"
                >
                  <LogOut className="h-4 w-4 text-slate-400" />
                  <span>Logout</span>
                </button>
              </div>
            )}

            {user ? (
              <button
                type="button"
                onClick={() => setUserMenuOpen((prev) => !prev)}
                className="w-full flex items-center gap-2.5 rounded-lg p-1.5 text-left hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                aria-expanded={userMenuOpen}
                aria-label="Account menu"
              >
                <span className="h-9 w-9 shrink-0 rounded-full bg-indigo-600 text-white text-xs font-semibold flex items-center justify-center">
                  {getInitials(user.display_name)}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium truncate">{user.display_name}</div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">{user.email}</div>
                </div>
              </button>
            ) : (
              <div className="flex items-center gap-2">
                <Link
                  href="/login"
                  className="flex-1 flex items-center justify-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 text-sm hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <UserCircle className="h-4 w-4" />
                  <span>Sign In</span>
                </Link>
                <button
                  type="button"
                  onClick={() => setDark((prev) => !prev)}
                  className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                  aria-label="Toggle theme"
                >
                  {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
                </button>
              </div>
            )}
          </div>
        </aside>

        <div className="flex-1 flex flex-col min-w-0">
          <header className="sticky top-0 z-30 h-16 shrink-0 bg-white/95 dark:bg-slate-900/95 backdrop-blur-sm border-b border-slate-200 dark:border-slate-800 px-4 sm:px-6 flex items-center justify-between">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                className="lg:hidden p-2 -ml-1 rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Open navigation"
              >
                <Menu className="h-5 w-5" />
              </button>
              <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-sm text-slate-500 dark:text-slate-400 min-w-0 truncate">
                <span className="font-semibold text-slate-700 dark:text-slate-300">VERIDOX</span>
                {segments.map((seg) => (
                  <React.Fragment key={seg}>
                    <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
                    <span className="capitalize font-medium text-slate-900 dark:text-slate-100 truncate">{seg}</span>
                  </React.Fragment>
                ))}
              </nav>
            </div>

            <div className="flex items-center gap-3" />
          </header>

          <main id="main-content" className="flex-1 min-w-0 p-4 sm:p-6 lg:p-8">
            <div className="mx-auto w-full max-w-7xl">{children}</div>
          </main>
        </div>
      </div>
    </div>
  );
}
