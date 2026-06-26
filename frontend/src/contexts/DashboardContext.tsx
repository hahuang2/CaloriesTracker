import { createContext, useContext, useCallback, useRef, type ReactNode } from 'react';

interface DashboardContextValue {
  /** Call this to signal that the dashboard should refresh its data */
  triggerRefresh: () => void;
  /** Subscribe to refresh events; returns unsubscribe function */
  onRefresh: (callback: () => void) => () => void;
}

const DashboardContext = createContext<DashboardContextValue | null>(null);

export function DashboardProvider({ children }: { children: ReactNode }) {
  const listenersRef = useRef<Set<() => void>>(new Set());

  const triggerRefresh = useCallback(() => {
    listenersRef.current.forEach((cb) => cb());
  }, []);

  const onRefresh = useCallback((callback: () => void) => {
    listenersRef.current.add(callback);
    return () => {
      listenersRef.current.delete(callback);
    };
  }, []);

  return (
    <DashboardContext.Provider value={{ triggerRefresh, onRefresh }}>
      {children}
    </DashboardContext.Provider>
  );
}

export function useDashboardRefresh(): DashboardContextValue {
  const context = useContext(DashboardContext);
  if (!context) {
    throw new Error('useDashboardRefresh must be used within a DashboardProvider');
  }
  return context;
}

export default DashboardContext;
