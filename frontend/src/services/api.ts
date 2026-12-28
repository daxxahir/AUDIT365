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
let refreshPromise: Promise<boolean> | null = null;

function notifyAuthChanged(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("veridox-auth-changed"));
  }
}

export function getStoredTokens(): { access: string | null; refresh: string | null } {
  return { access: null, refresh: null };
}

export function storeTokens(_access: string, _refresh: string, opts?: { silent?: boolean }): void {
  if (!opts?.silent) {
    notifyAuthChanged();
  }
}

export function clearTokens(opts?: { silent?: boolean }): void {
  if (!opts?.silent) {
    notifyAuthChanged();
  }
}

async function tryRefreshTokens(): Promise<boolean> {
  if (refreshPromise) return refreshPromise;

  refreshPromise = (async () => {
    try {
      const res = await fetch(`${API_BASE}/auth/refresh`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: "{}",
        cache: "no-store",
      });
      if (!res.ok) {
        clearTokens();
        return false;
      }
      notifyAuthChanged();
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
  const headers = new Headers(init.headers || {});
  if (!headers.has("Content-Type") && init.body) {
    headers.set("Content-Type", "application/json");
  }
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers,
    credentials: "include",
    cache: "no-store",
  });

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
  if (typeof window === "undefined") return null;
  const params = new URLSearchParams();
  if (since) params.set("since", since);
  const qs = params.toString();
  return qs ? `${API_BASE}/notifications/stream?${qs}` : `${API_BASE}/notifications/stream`;
}

export async function logoutUser(): Promise<void> {
  clearTokens({ silent: true });
  await fetch(`${API_BASE}/auth/logout`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: "{}",
    cache: "no-store",
  }).catch(() => undefined);
  notifyAuthChanged();
}
