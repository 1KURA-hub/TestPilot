import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import type { AccentTone, ThemeMode } from '../theme/themes';

const THEME_STORAGE_KEY = 'aitp-theme';
const TONE_STORAGE_KEY = 'aitp-tone';

const VALID_TONES: readonly AccentTone[] = ['indigo', 'sea', 'petrol', 'graphite'];

export type { AccentTone, ThemeMode };

export interface ThemeContextValue {
  mode: ThemeMode;
  isDark: boolean;
  tone: AccentTone;
  setMode: (mode: ThemeMode) => void;
  setTone: (tone: AccentTone) => void;
  toggleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

function isAccentTone(value: string | null | undefined): value is AccentTone {
  return value !== null && value !== undefined && (VALID_TONES as readonly string[]).includes(value);
}

function readInitialTheme(): ThemeMode {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === 'light' || stored === 'dark') {
      return stored;
    }
  } catch {
    // Ignore storage access errors in restricted environments.
  }
  if (typeof document !== 'undefined') {
    const attr = document.documentElement.dataset.theme;
    if (attr === 'light' || attr === 'dark') {
      return attr;
    }
  }
  return 'dark';
}

function readInitialTone(): AccentTone {
  try {
    const stored = window.localStorage.getItem(TONE_STORAGE_KEY);
    if (isAccentTone(stored)) {
      return stored;
    }
  } catch {
    // Ignore storage access errors in restricted environments.
  }
  if (typeof document !== 'undefined') {
    const attr = document.documentElement.dataset.tone;
    if (isAccentTone(attr)) {
      return attr;
    }
  }
  return 'indigo';
}

function applyThemeToDocument(mode: ThemeMode, tone: AccentTone): void {
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.theme = mode;
    document.documentElement.dataset.tone = tone;
  }
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<ThemeMode>(readInitialTheme);
  const [tone, setToneState] = useState<AccentTone>(readInitialTone);

  useLayoutEffect(() => {
    applyThemeToDocument(mode, tone);
  }, [mode, tone]);

  useEffect(() => {
    applyThemeToDocument(mode, tone);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, mode);
    } catch {
      // Ignore storage persistence errors.
    }
  }, [mode, tone]);

  useEffect(() => {
    try {
      window.localStorage.setItem(TONE_STORAGE_KEY, tone);
    } catch {
      // Ignore storage persistence errors.
    }
  }, [tone]);

  const setMode = useCallback((nextMode: ThemeMode) => {
    setModeState(nextMode);
  }, []);

  const setTone = useCallback((nextTone: AccentTone) => {
    setToneState(nextTone);
  }, []);

  const toggleTheme = useCallback(() => {
    setModeState((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  const value = useMemo<ThemeContextValue>(
    () => ({
      mode,
      isDark: mode === 'dark',
      tone,
      setMode,
      setTone,
      toggleTheme,
    }),
    [mode, tone, setMode, setTone, toggleTheme],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useThemeMode(): ThemeContextValue {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error('useThemeMode must be used within a ThemeProvider');
  }
  return context;
}
