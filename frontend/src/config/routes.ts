const rawHome = import.meta.env.VITE_HOME_PATH?.trim() || '/';
export const HOME_PATH = rawHome.startsWith('/') ? rawHome : `/${rawHome}`;

/** 测试任务（原 /build-groups） */
export const TASKS_PATH = '/tasks';
/** AI 用例设计（原 /scenarios） */
export const DESIGN_PATH = '/design';
