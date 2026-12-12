'use client';

import type { AuthUser } from '@virallens/shared';
import * as React from 'react';
import { getCurrentUser, logout as apiLogout, type AuthClientOptions } from '@/lib/auth-client';

export type AuthStatus = 'loading' | 'authenticated' | 'unauthenticated';

export interface AuthContextValue {
  user: AuthUser | null;
  status: AuthStatus;
  setAuthenticatedUser: (user: AuthUser | null) => void;
  refreshUser: () => Promise<AuthUser | null>;
  logout: () => Promise<void>;
}

const AuthContext = React.createContext<AuthContextValue | null>(null);

export interface AuthProviderProps {
  children: React.ReactNode;
  initialUser?: AuthUser | null;
  skipInitialFetch?: boolean;
  clientOptions?: AuthClientOptions;
}

export function AuthProvider({
  children,
  initialUser,
  skipInitialFetch = false,
  clientOptions,
}: AuthProviderProps) {
  const hasInitialUser = initialUser !== undefined;
  const [user, setUser] = React.useState<AuthUser | null>(initialUser ?? null);
  const [status, setStatus] = React.useState<AuthStatus>(() => {
    if (hasInitialUser) {
      return initialUser ? 'authenticated' : 'unauthenticated';
    }
    return skipInitialFetch ? 'unauthenticated' : 'loading';
  });

  const setAuthenticatedUser = React.useCallback((nextUser: AuthUser | null) => {
    setUser(nextUser);
    setStatus(nextUser ? 'authenticated' : 'unauthenticated');
  }, []);

  const refreshUser = React.useCallback(async (): Promise<AuthUser | null> => {
    try {
      const currentUser = await getCurrentUser(clientOptions);
      setAuthenticatedUser(currentUser);
      return currentUser;
    } catch {
      setAuthenticatedUser(null);
      return null;
    }
  }, [clientOptions, setAuthenticatedUser]);

  React.useEffect(() => {
    if (skipInitialFetch || hasInitialUser) {
      return;
    }

    let cancelled = false;
    void (async () => {
      try {
        const currentUser = await getCurrentUser(clientOptions);
        if (!cancelled) {
          setAuthenticatedUser(currentUser);
        }
      } catch {
        if (!cancelled) {
          setAuthenticatedUser(null);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [clientOptions, hasInitialUser, setAuthenticatedUser, skipInitialFetch]);

  const logout = React.useCallback(async () => {
    try {
      await apiLogout(clientOptions);
    } finally {
      setAuthenticatedUser(null);
    }
  }, [clientOptions, setAuthenticatedUser]);

  const value = React.useMemo<AuthContextValue>(
    () => ({
      user,
      status,
      setAuthenticatedUser,
      refreshUser,
      logout,
    }),
    [logout, refreshUser, setAuthenticatedUser, status, user],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = React.useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
