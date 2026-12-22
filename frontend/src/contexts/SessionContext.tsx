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
import { apiClient, createApiClient, silentApiClient, type ApiSchemas } from '../api/client';
import { describeSubmitFailure, type ErrorMessages } from '../api/requestErrors';

type Me = ApiSchemas['Me'];
type ProjectView = ApiSchemas['ProjectView'];

const LOGGED_OUT_KEY = 'testpilot_logged_out';

/** 登录失败的原因显示在登录窗口内，不再另外弹出提示；限流时仍由全局提示说明等待时间 */
const loginClient = createApiClient({ silentStatuses: [401, 403, 404, 422, 500, 502, 503, 504] });

const LOGIN_ERRORS: ErrorMessages = [
  [/Invalid credentials/i, '账号或密码错误'],
  [/Rate limit exceeded/i, '尝试过于频繁，请稍后再试'],
  [/^422 body\.(username|password)/i, '用户名或密码的格式不正确，请检查后重试'],
];

export interface SessionContextValue {
  session: Me | null;
  projects: ProjectView[];
  currentProject: ProjectView | null;
  isReadOnly: boolean;
  needsProject: boolean;
  projectEpoch: number;
  loading: boolean;
  switching: boolean;
  refreshSession: () => Promise<Me | null>;
  refreshProjects: () => Promise<ProjectView[]>;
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
        if (data.user.is_guest) {
          setSession(null);
          setProjects([]);
          return null;
        }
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
      // 网络中断不代表登录失效，保留当前会话
      return null;
    } finally {
      if (seq === requestSeqRef.current) {
        setLoading(false);
      }
    }
  }, [refreshProjects]);

  const login = useCallback(
    async (username: string, password: string): Promise<{ ok: boolean; error?: string }> => {
      const seq = ++requestSeqRef.current;
      setSwitching(true);
      try {
        const { error, response } = await loginClient.POST('/api/v1/auth/login', {
          body: { username, password },
        });
        if (!response.ok) {
          const fallback = response.status === 401 ? '账号或密码错误' : '登录没有成功，请稍后重试';
          return {
            ok: false,
            error: describeSubmitFailure(error, response.status, fallback, LOGIN_ERRORS),
          };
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
      await refreshSession();
      void message.success('已退出登录');
    }
  }, [message, refreshSession]);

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
    void refreshSession();
  }, [refreshSession]);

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

  const isReadOnly = Boolean(session?.readonly);
  const needsProject = Boolean(session && session.project_id === null);

  const value = useMemo<SessionContextValue>(
    () => ({
      session,
      projects,
      currentProject,
      isReadOnly,
      needsProject,
      projectEpoch,
      loading,
      switching,
      refreshSession,
      refreshProjects,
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
      isReadOnly,
      needsProject,
      projectEpoch,
      loading,
      switching,
      refreshSession,
      refreshProjects,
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
