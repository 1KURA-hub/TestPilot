import { App as AntdApp } from 'antd';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { apiClient, silentApiClient, type ApiSchemas } from '../api/client';

type Me = ApiSchemas['Me'];

export interface SessionContextValue {
  session: Me | null;
  loading: boolean;
  creating: boolean;
  refreshSession: () => Promise<Me | null>;
  createGuestSession: () => Promise<Me | null>;
}

const SessionContext = createContext<SessionContextValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const { message } = AntdApp.useApp();
  const [session, setSession] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const requestSeqRef = useRef(0);

  const refreshSession = useCallback(async (): Promise<Me | null> => {
    const seq = ++requestSeqRef.current;
    try {
      const { data, response } = await silentApiClient.GET('/api/v1/me');
      if (seq !== requestSeqRef.current) {
        return null;
      }
      if (response.ok && data) {
        setSession(data);
        return data;
      }
      if (response.status === 401) {
        setSession(null);
      }
      return null;
    } catch {
      if (seq === requestSeqRef.current) {
        setSession(null);
      }
      return null;
    } finally {
      if (seq === requestSeqRef.current) {
        setLoading(false);
      }
    }
  }, []);

  const createGuestSession = useCallback(async (): Promise<Me | null> => {
    const seq = ++requestSeqRef.current;
    setCreating(true);
    try {
      const { data: guestData, response } = await apiClient.POST('/api/v1/auth/guest');
      if (seq !== requestSeqRef.current) {
        return null;
      }
      if (!response.ok || !guestData) {
        return null;
      }

      const { data: meData, response: meResponse } =
        await silentApiClient.GET('/api/v1/me');
      if (seq !== requestSeqRef.current) {
        return null;
      }

      const resolved: Me =
        meResponse.ok && meData
          ? meData
          : {
              ...guestData,
              quota: { ai_remaining: 20, runs_remaining: 10 },
              llm_mode: 'live',
            };

      setSession(resolved);
      setLoading(false);
      void message.success(`体验沙箱已就绪：${guestData.sandbox_id}`);
      return resolved;
    } catch {
      return null;
    } finally {
      setCreating(false);
    }
  }, [message]);

  useEffect(() => {
    void refreshSession();
  }, [refreshSession]);

  const value = useMemo<SessionContextValue>(
    () => ({
      session,
      loading,
      creating,
      refreshSession,
      createGuestSession,
    }),
    [session, loading, creating, refreshSession, createGuestSession],
  );

  return (
    <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
  );
}

export function useSession(): SessionContextValue {
  const context = useContext(SessionContext);
  if (!context) {
    throw new Error('useSession must be used within a SessionProvider');
  }
  return context;
}
