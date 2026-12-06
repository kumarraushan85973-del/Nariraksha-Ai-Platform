import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, setUnauthorizedHandler } from '../services/api';
import { connectSocket, disconnectSocket } from '../services/socket';
import type { UserInfo } from '../types';

interface AuthContextValue {
  user: UserInfo | null;
  token: string | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (name: string, email: string, password: string) => Promise<void>;
  loginDemo: () => Promise<void>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<UserInfo | null>(() => {
    const raw = localStorage.getItem('nariraksha_user');
    if (!raw) return null;
    try {
      return JSON.parse(raw) as UserInfo;
    } catch {
      localStorage.removeItem('nariraksha_user');
      return null;
    }
  });
  const [token, setToken] = useState<string | null>(() => localStorage.getItem('nariraksha_token'));
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (token) {
      connectSocket(token);
    } else {
      disconnectSocket();
    }
  }, [token]);

  const persistAuth = useCallback((nextToken: string, nextUser: UserInfo) => {
    localStorage.setItem('nariraksha_token', nextToken);
    localStorage.setItem('nariraksha_user', JSON.stringify(nextUser));
    setToken(nextToken);
    setUser(nextUser);
  }, []);

  const login = useCallback(
    async (email: string, password: string) => {
      setLoading(true);
      try {
        const res = await api.login(email, password);
        persistAuth(res.token, res.user);
      } finally {
        setLoading(false);
      }
    },
    [persistAuth]
  );

  const register = useCallback(
    async (name: string, email: string, password: string) => {
      setLoading(true);
      try {
        const res = await api.register(name, email, password);
        persistAuth(res.token, res.user);
      } finally {
        setLoading(false);
      }
    },
    [persistAuth]
  );

  const loginDemo = useCallback(async () => {
    await login('demo@nariraksha.ai', 'DemoSafe@2026');
  }, [login]);

  const logout = useCallback(() => {
    localStorage.removeItem('nariraksha_token');
    localStorage.removeItem('nariraksha_user');
    setToken(null);
    setUser(null);
    disconnectSocket();
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      logout();
    });
    return () => {
      setUnauthorizedHandler(null);
    };
  }, [logout]);

  const value = useMemo(
    () => ({ user, token, loading, login, register, loginDemo, logout }),
    [user, token, loading, login, register, loginDemo, logout]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
