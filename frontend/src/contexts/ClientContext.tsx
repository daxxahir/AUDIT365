"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useAuth } from "@/contexts/AuthContext";
import { apiFetch } from "@/services/api";

export interface WorkspaceClient {
  id: string;
  client_code: string;
  company_name: string;
  legal_name: string | null;
  industry: string | null;
  status: string;
  risk_classification: string;
  created_at: string;
}

export const ALL_CLIENTS_ID = "all";

interface ClientContextValue {
  clients: WorkspaceClient[];
  activeClientId: string;
  activeClient: WorkspaceClient | null;
  isAllClients: boolean;
  workspaceVersion: number;
  loading: boolean;
  error: string | null;
  recentClients: WorkspaceClient[];
  canCreateClient: boolean;
  canEditClient: boolean;
  selectClient: (clientId: string) => void;
  refreshClients: (preferClientId?: string) => Promise<WorkspaceClient[]>;
}

const ClientContext = createContext<ClientContextValue | null>(null);

function storageKeyForUser(userId: string): string {
  return `veridox_active_client:${userId}`;
}

function recentKeyForUser(userId: string): string {
  return `veridox_recent_clients:${userId}`;
}

export function ClientProvider({ children }: { children: React.ReactNode }) {
  const { user, authChecked, hasPermission } = useAuth();
  const [clients, setClients] = useState<WorkspaceClient[]>([]);
  const [activeClientId, setActiveClientId] = useState<string>(ALL_CLIENTS_ID);
  const [recentIds, setRecentIds] = useState<string[]>([]);
  const [workspaceVersion, setWorkspaceVersion] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reqIdRef = useRef(0);
  const mountedRef = useRef(true);

  const canReadClients = hasPermission("clients.read");
  const canCreateClient = hasPermission("clients.create");
  const canEditClient = hasPermission("clients.update");

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const persistActiveId = useCallback((userId: string, clientId: string) => {
    try {
      window.localStorage.setItem(storageKeyForUser(userId), clientId);
    } catch {
      // ignore storage quota errors
    }
  }, []);

  const pushRecentId = useCallback((userId: string, clientId: string) => {
    if (clientId === ALL_CLIENTS_ID) return;
    setRecentIds((prev) => {
      const next = [clientId, ...prev.filter((id) => id !== clientId)].slice(0, 5);
      try {
        window.localStorage.setItem(recentKeyForUser(userId), JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

  const refreshClients = useCallback(
    async (preferClientId?: string): Promise<WorkspaceClient[]> => {
      if (!user || !canReadClients) {
        setClients([]);
        setActiveClientId(ALL_CLIENTS_ID);
        setRecentIds([]);
        setError(null);
        setLoading(false);
        return [];
      }

      const reqId = ++reqIdRef.current;
      setLoading(true);
      setError(null);

      try {
        const list = await apiFetch<WorkspaceClient[]>("/clients");
        if (!mountedRef.current || reqId !== reqIdRef.current) return list;

        const sorted = [...list].sort((a, b) => a.company_name.localeCompare(b.company_name));
        setClients(sorted);

        let savedId: string | null = null;
        let savedRecent: string[] = [];
        try {
          savedId = window.localStorage.getItem(storageKeyForUser(user.id));
          const rawRecent = window.localStorage.getItem(recentKeyForUser(user.id));
          if (rawRecent) {
            const parsed = JSON.parse(rawRecent);
            if (Array.isArray(parsed)) {
              savedRecent = parsed.filter((x): x is string => typeof x === "string");
            }
          }
        } catch {
          // ignore storage errors
        }

        const validIds = new Set(sorted.map((c) => c.id));
        setRecentIds(savedRecent.filter((id) => validIds.has(id)));

        // Validate preferred/persisted workspace against live backend-authorized client list.
        let resolvedId = ALL_CLIENTS_ID;
        if (preferClientId && (preferClientId === ALL_CLIENTS_ID || validIds.has(preferClientId))) {
          resolvedId = preferClientId;
        } else if (savedId && (savedId === ALL_CLIENTS_ID || validIds.has(savedId))) {
          resolvedId = savedId;
        } else if (sorted.length === 1) {
          resolvedId = sorted[0].id;
        }

        setActiveClientId((prev) => {
          if (prev !== resolvedId) {
            setWorkspaceVersion((v) => v + 1);
          }
          return resolvedId;
        });
        persistActiveId(user.id, resolvedId);
        if (resolvedId !== ALL_CLIENTS_ID) {
          pushRecentId(user.id, resolvedId);
        }
        return sorted;
      } catch (err) {
        if (!mountedRef.current || reqId !== reqIdRef.current) return [];
        setError(err instanceof Error ? err.message : "Failed to load client workspaces");
        return [];
      } finally {
        if (mountedRef.current && reqId === reqIdRef.current) {
          setLoading(false);
        }
      }
    },
    [user, canReadClients, persistActiveId, pushRecentId],
  );

  // Reset and reload authorized clients whenever authenticated user changes.
  useEffect(() => {
    if (!authChecked) return;
    if (!user) {
      reqIdRef.current += 1;
      setClients([]);
      setActiveClientId(ALL_CLIENTS_ID);
      setRecentIds([]);
      setError(null);
      setLoading(false);
      setWorkspaceVersion((v) => v + 1);
      return;
    }
    void refreshClients();
  }, [authChecked, user?.id, refreshClients]); // eslint-disable-line react-hooks/exhaustive-deps

  const selectClient = useCallback(
    (clientId: string) => {
      if (!user) return;
      const valid = clientId === ALL_CLIENTS_ID || clients.some((c) => c.id === clientId);
      if (!valid) return;
      setActiveClientId((prev) => {
        if (prev === clientId) return prev;
        setWorkspaceVersion((v) => v + 1);
        return clientId;
      });
      persistActiveId(user.id, clientId);
      pushRecentId(user.id, clientId);
    },
    [user, clients, persistActiveId, pushRecentId],
  );

  const activeClient = useMemo(
    () => (activeClientId === ALL_CLIENTS_ID ? null : clients.find((c) => c.id === activeClientId) || null),
    [clients, activeClientId],
  );

  const recentClients = useMemo(() => {
    const map = new Map(clients.map((c) => [c.id, c]));
    return recentIds.map((id) => map.get(id)).filter((c): c is WorkspaceClient => Boolean(c));
  }, [clients, recentIds]);

  const value = useMemo<ClientContextValue>(
    () => ({
      clients,
      activeClientId,
      activeClient,
      isAllClients: activeClientId === ALL_CLIENTS_ID,
      workspaceVersion,
      loading,
      error,
      recentClients,
      canCreateClient,
      canEditClient,
      selectClient,
      refreshClients,
    }),
    [
      clients,
      activeClientId,
      activeClient,
      workspaceVersion,
      loading,
      error,
      recentClients,
      canCreateClient,
      canEditClient,
      selectClient,
      refreshClients,
    ],
  );

  return <ClientContext.Provider value={value}>{children}</ClientContext.Provider>;
}

export function useClientWorkspace(): ClientContextValue {
  const ctx = useContext(ClientContext);
  if (!ctx) {
    throw new Error("useClientWorkspace must be used inside ClientProvider");
  }
  return ctx;
}
