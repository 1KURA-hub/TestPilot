const rawHome = import.meta.env.VITE_HOME_PATH?.trim() || '/';
export const HOME_PATH = rawHome.startsWith('/') ? rawHome : `/${rawHome}`;

/** 测试任务（原 /build-groups） */
export const TASKS_PATH = '/tasks';
/** AI 用例设计（原 /scenarios） */
export const DESIGN_PATH = '/design';
export const KNOWLEDGE_PATH = '/knowledge';
export const CASES_PATH = '/cases';
export const REGRESSION_PATH = '/regression';
/** 最近一份测试报告 */
export const LATEST_REPORT_PATH = '/runs/latest/report';
/** 项目设置 → 系统统计 */
export const SYSTEM_STATS_PATH = '/settings?tab=stats';
/** DevFlow 示例项目的公开评测报告，由网关返回静态页面，只能用普通链接打开，不能走前端路由 */
export const DEVFLOW_REPORT_URL = '/aitp?view=demo';

/** 项目设置 → 仓库接入，并打开指定仓库的同步记录 */
export function repoSyncsPath(repoId: number | null | undefined): string {
  return `/settings?tab=repositories${repoId ? `&syncs=${repoId}` : ''}`;
}
