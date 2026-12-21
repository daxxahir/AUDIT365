export interface HealthResponse {
  status: string;
  service: string;
  version: string;
  environment: string;
  timestamp: string;
  checks: {
    database: string;
    redis: string;
  };
}

export interface TokenResponse {
  access_token: string;
  refresh_token: string;
  token_type: string;
  expires_in: number;
}

export interface UserProfile {
  id: string;
  email: string;
  display_name: string;
  status: string;
  must_change_password: boolean;
  roles: string[];
  permissions: string[];
  created_at: string;
}

const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL || "/api/v1";
const ACCESS_KEY = "veridox_access_token";
const REFRESH_KEY = "veridox_refresh_token";
let refreshPromise: Promise<boolean> | null = null;

function notifyAuthChanged(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("veridox-auth-changed"));
  }
}

export function getStoredTokens(): { access: string | null; refresh: string | null } {
  if (typeof window === "undefined") return { access: null, refresh: null };
  return {
    access: window.sessionStorage.getItem(ACCESS_KEY),
    refresh: window.sessionStorage.getItem(REFRESH_KEY),
  };
}

export function storeTokens(access: string, refresh: string, opts?: { silent?: boolean }): void {
  if (typeof window === "undefined") return;
  window.sessionStorage.setItem(ACCESS_KEY, access);
  window.sessionStorage.setItem(REFRESH_KEY, refresh);
  if (!opts?.silent) {
    notifyAuthChanged();
  }
}

export function clearTokens(opts?: { silent?: boolean }): void {
  if (typeof window === "undefined") return;
  window.sessionStorage.removeItem(ACCESS_KEY);
  window.sessionStorage.removeItem(REFRESH_KEY);
  if (!opts?.silent) {
    notifyAuthChanged();
  }
}

async function tryRefreshTokens(): Promise<boolean> {
  if (refreshPromise) return refreshPromise;
  const { refresh } = getStoredTokens();
  if (!refresh) return false;

  refreshPromise = (async () => {
    try {
      const res = await fetch(`${API_BASE}/auth/refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refresh_token: refresh }),
        cache: "no-store",
      });
      if (!res.ok) {
        clearTokens();
        return false;
      }
      const tokens = (await res.json()) as TokenResponse;
      storeTokens(tokens.access_token, tokens.refresh_token);
      return true;
    } catch {
      clearTokens();
      return false;
    } finally {
      refreshPromise = null;
    }
  })();

  return refreshPromise;
}

export async function apiFetch<T>(path: string, init: RequestInit = {}, allowRefresh = true): Promise<T> {
  const { access } = getStoredTokens();
  const headers = new Headers(init.headers || {});
  if (!headers.has("Content-Type") && init.body) {
    headers.set("Content-Type", "application/json");
  }
  if (access && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${access}`);
  }
  const res = await fetch(`${API_BASE}${path}`, { ...init, headers, cache: "no-store" });

  if (res.status === 401 && allowRefresh && !path.startsWith("/auth/login") && !path.startsWith("/auth/refresh")) {
    const refreshed = await tryRefreshTokens();
    if (refreshed) {
      return apiFetch<T>(path, init, false);
    }
  }

  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: `HTTP ${res.status}` }));
    const msg = Array.isArray(err.detail)
      ? err.detail.map((d: { msg?: string }) => d.msg || "Validation error").join("; ")
      : err.detail || `Request failed (${res.status})`;
    throw new Error(msg);
  }
  return res.json() as Promise<T>;
}

export async function fetchPlatformHealth(): Promise<HealthResponse> {
  return apiFetch<HealthResponse>("/health", {}, false);
}

export async function loginUser(email: string, password: string): Promise<TokenResponse> {
  const tokens = await apiFetch<TokenResponse>(
    "/auth/login",
    {
      method: "POST",
      body: JSON.stringify({ email: email.trim().toLowerCase(), password }),
    },
    false,
  );
  storeTokens(tokens.access_token, tokens.refresh_token, { silent: true });
  return tokens;
}

export async function fetchCurrentUser(): Promise<UserProfile> {
  return apiFetch<UserProfile>("/auth/me");
}

export interface NotificationItem {
  id: string;
  user_id: string;
  alert_id: string | null;
  system_id: string | null;
  category: string;
  severity: "critical" | "high" | "medium" | "low" | "info" | string;
  title: string;
  message: string;
  link_url: string | null;
  metadata: Record<string, unknown>;
  is_read: boolean;
  read_at: string | null;
  created_at: string;
}

export interface NotificationListResponse {
  items: NotificationItem[];
  unread_count: number;
}

export async function fetchNotifications(unreadOnly = false): Promise<NotificationListResponse> {
  return apiFetch<NotificationListResponse>(`/notifications?unread_only=${unreadOnly ? "true" : "false"}&limit=50`);
}

export async function markNotificationRead(id: string): Promise<NotificationItem> {
  return apiFetch<NotificationItem>(`/notifications/${id}/read`, { method: "PATCH" });
}

export async function markAllNotificationsRead(): Promise<{ marked_read: number }> {
  return apiFetch<{ marked_read: number }>("/notifications/read-all", { method: "POST" });
}

export async function updateAlertStatus(
  alertId: string,
  status: "open" | "acknowledged" | "resolved",
): Promise<{ id: string; status: string; acknowledged_by_id: string | null; acknowledged_at: string | null }> {
  return apiFetch(`/alerts/${alertId}`, {
    method: "PATCH",
    body: JSON.stringify({ status }),
  });
}

export function getNotificationStreamUrl(since?: string | null): string | null {
  const { access } = getStoredTokens();
  if (!access) return null;
  const params = new URLSearchParams({ token: access });
  if (since) params.set("since", since);
  return `${API_BASE}/notifications/stream?${params.toString()}`;
}

export async function logoutUser(): Promise<void> {
  const { refresh } = getStoredTokens();
  // Clear client tokens first so concurrent requests or listeners never reuse stale credentials.
  clearTokens({ silent: true });
  if (refresh) {
    await fetch(`${API_BASE}/auth/logout`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: refresh }),
      cache: "no-store",
    }).catch(() => undefined);
  }
  notifyAuthChanged();
}
