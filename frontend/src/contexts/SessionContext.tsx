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
type ProjectView = ApiSchemas['ProjectView'];

const LOGGED_OUT_KEY = 'testpilot_logged_out';

export interface SessionContextValue {
  session: Me | null;
  projects: ProjectView[];
  currentProject: ProjectView | null;
  isGuest: boolean;
  needsProject: boolean;
  projectEpoch: number;
  loading: boolean;
  creating: boolean;
  switching: boolean;
  refreshSession: () => Promise<Me | null>;
  refreshProjects: () => Promise<ProjectView[]>;
  createGuestSession: (options?: { silent?: boolean }) => Promise<Me | null>;
  login: (username: string, password: string) => Promise<{ ok: boolean; error?: string }>;
  logout: () => Promise<void>;
  selectProject: (pid: number) => Promise<boolean>;
  createProject: (name: string) => Promise<Me | null>;
  renameProject: (pid: number, name: string) => Promise<ProjectView | null>;
}

const SessionContext = createContext<SessionContextValue | null>(null);

function emitProjectChanged(pid: number | null) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('testpilot:project-changed', { detail: { pid } }));
  }
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const { message } = AntdApp.useApp();
  const [session, setSession] = useState<Me | null>(null);
  const [projects, setProjects] = useState<ProjectView[]>([]);
  const [projectEpoch, setProjectEpoch] = useState(0);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [switching, setSwitching] = useState(false);
  const requestSeqRef = useRef(0);
  const projectsSeqRef = useRef(0);
  const bootDoneRef = useRef(false);

  const refreshProjects = useCallback(async (): Promise<ProjectView[]> => {
    const seq = ++projectsSeqRef.current;
    try {
      const { data, response } = await silentApiClient.GET('/api/v1/projects');
      if (seq !== projectsSeqRef.current) return [];
      if (response.ok && data) {
        setProjects(data);
        return data;
      }
      if (response.status === 401) {
        setProjects([]);
      }
      return [];
    } catch {
      return [];
    }
  }, []);

  const refreshSession = useCallback(async (): Promise<Me | null> => {
    const seq = ++requestSeqRef.current;
    try {
      const { data, response } = await silentApiClient.GET('/api/v1/me');
      if (seq !== requestSeqRef.current) {
        return null;
      }
      if (response.ok && data) {
        setSession(data);
        void refreshProjects();
        return data;
      }
      if (response.status === 401) {
        setSession(null);
        setProjects([]);
      }
      return null;
    } catch {
      if (seq === requestSeqRef.current) {
        setSession(null);
        setProjects([]);
      }
      return null;
    } finally {
      if (seq === requestSeqRef.current) {
        setLoading(false);
      }
    }
  }, [refreshProjects]);

  const createGuestSession = useCallback(
    async (options?: { silent?: boolean }): Promise<Me | null> => {
      const seq = ++requestSeqRef.current;
      setCreating(true);
      try {
        sessionStorage.removeItem(LOGGED_OUT_KEY);
      } catch {
        // ignore storage errors
      }
      try {
        const { data: guestData, response } = await apiClient.POST('/api/v1/auth/guest');
        if (seq !== requestSeqRef.current) {
          return null;
        }
        if (!response.ok || !guestData) {
          return null;
        }

        const { data: meData, response: meResponse } = await silentApiClient.GET('/api/v1/me');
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
        setProjectEpoch((v) => v + 1);
        emitProjectChanged(resolved.project_id);
        await refreshProjects();
        if (!options?.silent) {
          void message.success('已重置演示数据');
        }
        return resolved;
      } catch {
        return null;
      } finally {
        setCreating(false);
      }
    },
    [message, refreshProjects],
  );

  const login = useCallback(
    async (username: string, password: string): Promise<{ ok: boolean; error?: string }> => {
      const seq = ++requestSeqRef.current;
      setSwitching(true);
      try {
        const { response } = await silentApiClient.POST('/api/v1/auth/login', {
          body: { username, password },
        });
        if (!response.ok) {
          let errMsg = '账号或密码错误';
          try {
            const payload = (await response.clone().json()) as { error?: { message?: string } };
            if (payload?.error?.message) errMsg = payload.error.message;
          } catch {
            // fallback default
          }
          if (response.status === 429) errMsg = '尝试过于频繁，请稍后再试';
          return { ok: false, error: errMsg };
        }
        try {
          sessionStorage.removeItem(LOGGED_OUT_KEY);
        } catch {
          // ignore
        }
        const { data: meData, response: meRes } = await silentApiClient.GET('/api/v1/me');
        if (seq !== requestSeqRef.current) return { ok: true };
        if (meRes.ok && meData) {
          setSession(meData);
          setProjectEpoch((v) => v + 1);
          emitProjectChanged(meData.project_id);
          await refreshProjects();
          void message.success(`已登录：${meData.user.username}`);
          return { ok: true };
        }
        return { ok: false, error: '登录成功但获取用户信息失败' };
      } catch {
        return { ok: false, error: '网络请求失败，请检查服务状态' };
      } finally {
        setSwitching(false);
        setLoading(false);
      }
    },
    [message, refreshProjects],
  );

  const logout = useCallback(async () => {
    ++requestSeqRef.current;
    ++projectsSeqRef.current;
    setSwitching(true);
    try {
      try {
        sessionStorage.setItem(LOGGED_OUT_KEY, '1');
      } catch {
        // ignore
      }
      await silentApiClient.POST('/api/v1/auth/logout');
    } finally {
      setSession(null);
      setProjects([]);
      setProjectEpoch((v) => v + 1);
      emitProjectChanged(null);
      setSwitching(false);
      setLoading(false);
      void message.success('已退出登录');
    }
  }, [message]);

  const selectProject = useCallback(
    async (pid: number): Promise<boolean> => {
      const seq = ++requestSeqRef.current;
      setSwitching(true);
      try {
        const { response } = await apiClient.POST('/api/v1/projects/{pid}/select', {
          params: { path: { pid } },
        });
        if (!response.ok) return false;
        const { data: meData, response: meRes } = await silentApiClient.GET('/api/v1/me');
        if (seq !== requestSeqRef.current) return true;
        if (meRes.ok && meData) {
          setSession(meData);
          setProjectEpoch((v) => v + 1);
          emitProjectChanged(meData.project_id);
          const nextProjects = await refreshProjects();
          const matched = nextProjects.find((p) => p.id === pid);
          void message.success(`已切换项目：${matched?.name ?? `#${pid}`}`);
          return true;
        }
        return false;
      } finally {
        setSwitching(false);
      }
    },
    [message, refreshProjects],
  );

  const createProject = useCallback(
    async (name: string): Promise<Me | null> => {
      const seq = ++requestSeqRef.current;
      setSwitching(true);
      try {
        const { data, response } = await apiClient.POST('/api/v1/projects', {
          body: { name, from_template: false },
        });
        if (!response.ok || !data) return null;
        const { data: meData, response: meRes } = await silentApiClient.GET('/api/v1/me');
        if (seq !== requestSeqRef.current) return null;
        if (meRes.ok && meData) {
          setSession(meData);
          setProjectEpoch((v) => v + 1);
          emitProjectChanged(meData.project_id);
          await refreshProjects();
          void message.success(`已创建项目：${name}`);
          return meData;
        }
        return null;
      } finally {
        setSwitching(false);
      }
    },
    [message, refreshProjects],
  );

  const renameProject = useCallback(
    async (pid: number, name: string): Promise<ProjectView | null> => {
      const { data, response } = await apiClient.PATCH('/api/v1/projects/{pid}', {
        params: { path: { pid } },
        body: { name },
      });
      if (response.ok && data) {
        setProjects((prev) => prev.map((item) => (item.id === pid ? data : item)));
        void message.success('项目名称已更新');
        return data;
      }
      return null;
    },
    [message],
  );

  useEffect(() => {
    if (bootDoneRef.current) return;
    bootDoneRef.current = true;
    void (async () => {
      const existing = await refreshSession();
      if (existing) return;
      let loggedOut = false;
      try {
        loggedOut = sessionStorage.getItem(LOGGED_OUT_KEY) === '1';
      } catch {
        loggedOut = false;
      }
      if (!loggedOut) {
        await createGuestSession({ silent: true });
      }
    })();
  }, [createGuestSession, refreshSession]);

  useEffect(() => {
    const handleQuotaRefresh = () => {
      void refreshSession();
    };
    window.addEventListener('aitp:quota-refresh', handleQuotaRefresh);
    return () => {
      window.removeEventListener('aitp:quota-refresh', handleQuotaRefresh);
    };
  }, [refreshSession]);

  const currentProject = useMemo(() => {
    if (!session || session.project_id === null) return null;
    return projects.find((item) => item.id === session.project_id) ?? null;
  }, [projects, session]);

  const isGuest = session?.user.is_guest ?? false;
  const needsProject = Boolean(session && session.project_id === null);

  const value = useMemo<SessionContextValue>(
    () => ({
      session,
      projects,
      currentProject,
      isGuest,
      needsProject,
      projectEpoch,
      loading,
      creating,
      switching,
      refreshSession,
      refreshProjects,
      createGuestSession,
      login,
      logout,
      selectProject,
      createProject,
      renameProject,
    }),
    [
      session,
      projects,
      currentProject,
      isGuest,
      needsProject,
      projectEpoch,
      loading,
      creating,
      switching,
      refreshSession,
      refreshProjects,
      createGuestSession,
      login,
      logout,
      selectProject,
      createProject,
      renameProject,
    ],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const ctx = useContext(SessionContext);
  if (!ctx) {
    throw new Error('useSession must be used inside <SessionProvider>');
  }
  return ctx;
}
