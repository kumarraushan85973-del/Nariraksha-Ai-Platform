import React, { createContext, useContext, useEffect, useState } from 'react';
import { api } from '../services/api';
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
    return raw ? (JSON.parse(raw) as UserInfo) : null;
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

  const persistAuth = (nextToken: string, nextUser: UserInfo) => {
    localStorage.setItem('nariraksha_token', nextToken);
    localStorage.setItem('nariraksha_user', JSON.stringify(nextUser));
    setToken(nextToken);
    setUser(nextUser);
  };

  const login = async (email: string, password: string) => {
    setLoading(true);
    try {
      const res = await api.login(email, password);
      persistAuth(res.token, res.user);
    } finally {
      setLoading(false);
    }
  };

  const register = async (name: string, email: string, password: string) => {
    setLoading(true);
    try {
      const res = await api.register(name, email, password);
      persistAuth(res.token, res.user);
    } finally {
      setLoading(false);
    }
  };

  const loginDemo = async () => {
    await login('demo@nariraksha.ai', 'DemoSafe@2026');
  };

  const logout = () => {
    localStorage.removeItem('nariraksha_token');
    localStorage.removeItem('nariraksha_user');
    setToken(null);
    setUser(null);
    disconnectSocket();
  };

  return (
    <AuthContext.Provider value={{ user, token, loading, login, register, loginDemo, logout }}>
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
