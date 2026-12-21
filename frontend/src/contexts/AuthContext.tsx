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
import {
  clearTokens,
  fetchCurrentUser,
  getStoredTokens,
  loginUser,
  logoutUser,
  type UserProfile,
} from "@/services/api";

interface AuthContextValue {
  user: UserProfile | null;
  authChecked: boolean;
  authLoading: boolean;
  authVersion: number;
  refreshUser: () => Promise<UserProfile | null>;
  signIn: (email: string, password: string) => Promise<UserProfile>;
  signOut: () => Promise<void>;
  hasPermission: (perm: string) => boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [authLoading, setAuthLoading] = useState(true);
  const [authVersion, setAuthVersion] = useState(0);

  // Monotonically increasing request ID to guarantee stale async responses never overwrite current state.
  const reqIdRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const syncUser = useCallback(async (): Promise<UserProfile | null> => {
    const requestId = ++reqIdRef.current;
    const { access } = getStoredTokens();

    if (!access) {
      if (mountedRef.current && requestId === reqIdRef.current) {
        setUser(null);
        setAuthChecked(true);
        setAuthLoading(false);
      }
      return null;
    }

    try {
      const profile = await fetchCurrentUser();
      if (!mountedRef.current || requestId !== reqIdRef.current) return null;
      setUser(profile);
      setAuthChecked(true);
      setAuthLoading(false);
      return profile;
    } catch {
      if (!mountedRef.current || requestId !== reqIdRef.current) return null;
      clearTokens({ silent: true });
      setUser(null);
      setAuthChecked(true);
      setAuthLoading(false);
      return null;
    }
  }, []);

  useEffect(() => {
    void syncUser();
    const onAuthChange = () => {
      setAuthVersion((v) => v + 1);
      void syncUser();
    };
    window.addEventListener("veridox-auth-changed", onAuthChange);
    return () => {
      window.removeEventListener("veridox-auth-changed", onAuthChange);
    };
  }, [syncUser]);

  const signIn = useCallback(async (email: string, password: string): Promise<UserProfile> => {
    // Invalidate any in-flight profile fetch from a previous session before creating a new one.
    const requestId = ++reqIdRef.current;
    setUser(null);
    setAuthLoading(true);
    try {
      await loginUser(email, password);
      const profile = await fetchCurrentUser();
      if (mountedRef.current && requestId === reqIdRef.current) {
        setUser(profile);
        setAuthChecked(true);
        setAuthLoading(false);
        setAuthVersion((v) => v + 1);
      }
      return profile;
    } catch (err) {
      if (mountedRef.current && requestId === reqIdRef.current) {
        setUser(null);
        setAuthChecked(true);
        setAuthLoading(false);
      }
      throw err;
    }
  }, []);

  const signOut = useCallback(async (): Promise<void> => {
    // Immediately invalidate any in-flight requests and clear React state before network call finishes.
    reqIdRef.current += 1;
    setUser(null);
    setAuthChecked(true);
    setAuthLoading(false);
    setAuthVersion((v) => v + 1);
    await logoutUser();
  }, []);

  const hasPermission = useCallback(
    (perm: string) => Boolean(user?.permissions.includes(perm)),
    [user],
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      authChecked,
      authLoading,
      authVersion,
      refreshUser: syncUser,
      signIn,
      signOut,
      hasPermission,
    }),
    [user, authChecked, authLoading, authVersion, syncUser, signIn, signOut, hasPermission],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used inside AuthProvider");
  }
  return ctx;
}
