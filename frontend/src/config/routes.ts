const rawHome = import.meta.env.VITE_HOME_PATH?.trim() || '/';
export const HOME_PATH = rawHome.startsWith('/') ? rawHome : `/${rawHome}`;
