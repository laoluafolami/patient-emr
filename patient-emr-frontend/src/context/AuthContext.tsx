import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { authService, isMfaChallenge, User } from '../services/authService';
import { TOKEN_KEY, SESSION_EXPIRES_KEY } from '../services/apiClient';

const USER_KEY = 'emr_user';
const LAST_LOGIN_KEY = 'emr_last_login';
const LAST_LOGIN_DISMISSED_KEY = 'emr_last_login_dismissed';

export interface SecondFactor {
  challengeToken: string;
  mfaCode?: string;
  recoveryCode?: string;
}

/** 'mfa-required' means the password was right but a 6-digit code (or recovery code) is still needed. */
export type LoginOutcome = { mfaRequired: false } | { mfaRequired: true; challengeToken: string };

interface AuthContextType {
  user: User | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  login: (email: string, password: string, secondFactor?: SecondFactor) => Promise<LoginOutcome>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  // Initialize auth state from localStorage
  useEffect(() => {
    const initAuth = async () => {
      const token = localStorage.getItem(TOKEN_KEY);
      const savedUser = localStorage.getItem(USER_KEY);

      if (token && savedUser) {
        try {
          setUser(JSON.parse(savedUser));
          // Verify token is still valid
          const response = await authService.getMe();
          setUser(response.data.user);
          localStorage.setItem(USER_KEY, JSON.stringify(response.data.user));
        } catch {
          // Token invalid — clear everything
          localStorage.removeItem(TOKEN_KEY);
          localStorage.removeItem(USER_KEY);
          setUser(null);
        }
      }

      setIsLoading(false);
    };

    initAuth();
  }, []);

  // Listen for session expiry events
  useEffect(() => {
    const handleExpiry = () => {
      setUser(null);
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(USER_KEY);
    };

    window.addEventListener('auth:expired', handleExpiry);
    return () => window.removeEventListener('auth:expired', handleExpiry);
  }, []);

  const login = useCallback(async (email: string, password: string, secondFactor?: SecondFactor): Promise<LoginOutcome> => {
    const response = await authService.login({ email, password, ...secondFactor });
    if (isMfaChallenge(response.data)) {
      return { mfaRequired: true, challengeToken: response.data.challengeToken };
    }
    const { token, user: userData, expiresAt, lastLogin } = response.data;
    const signedIn = response.data.organisation ? { ...userData, organisation: response.data.organisation } : userData;

    localStorage.setItem(TOKEN_KEY, token);
    localStorage.setItem(USER_KEY, JSON.stringify(signedIn));
    // Remember which device signed in previously so the portal can show the "last sign-in" notice once.
    try {
      sessionStorage.setItem(SESSION_EXPIRES_KEY, expiresAt);
      sessionStorage.removeItem(LAST_LOGIN_DISMISSED_KEY);
      if (lastLogin) sessionStorage.setItem(LAST_LOGIN_KEY, JSON.stringify(lastLogin));
      else sessionStorage.removeItem(LAST_LOGIN_KEY);
    } catch {
      // Session storage unavailable — the notice and countdown simply do not persist across reloads.
    }
    setUser(signedIn);
    return { mfaRequired: false };
  }, []);

  const logout = useCallback(async () => {
    try {
      await authService.logout();
    } catch {
      // Ignore logout errors
    } finally {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(USER_KEY);
      setUser(null);
    }
  }, []);

  const refreshUser = useCallback(async () => {
    try {
      const response = await authService.getMe();
      setUser(response.data.user);
      localStorage.setItem(USER_KEY, JSON.stringify(response.data.user));
    } catch {
      // Ignore refresh errors
    }
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        isAuthenticated: !!user,
        isLoading,
        login,
        logout,
        refreshUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = (): AuthContextType => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
