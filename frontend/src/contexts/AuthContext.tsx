import { createContext, useContext, useState, useEffect, useCallback, type ReactNode } from 'react';
import { apiClient, type Session } from '../api/client';

interface AuthState {
  isAuthenticated: boolean;
  userId: string | null;
  isLoading: boolean;
}

interface AuthContextValue extends AuthState {
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({
    isAuthenticated: false,
    userId: null,
    isLoading: true,
  });

  useEffect(() => {
    // Check for existing session token on mount
    const token = apiClient.getToken();
    if (token) {
      setState({
        isAuthenticated: true,
        userId: null, // We don't store userId separately; it's in the token context
        isLoading: false,
      });
    } else {
      setState({
        isAuthenticated: false,
        userId: null,
        isLoading: false,
      });
    }
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const session: Session = await apiClient.login(email, password);
    setState({
      isAuthenticated: true,
      userId: session.userId,
      isLoading: false,
    });
  }, []);

  const register = useCallback(async (email: string, password: string) => {
    await apiClient.register(email, password);
  }, []);

  const logout = useCallback(async () => {
    try {
      await apiClient.logout();
    } finally {
      apiClient.clearToken();
      setState({
        isAuthenticated: false,
        userId: null,
        isLoading: false,
      });
    }
  }, []);

  return (
    <AuthContext.Provider value={{ ...state, login, register, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}

export default AuthContext;
