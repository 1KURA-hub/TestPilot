import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { useThemeMode, type AccentTone } from './ThemeContext';

const TECH_DETAILS_STORAGE_KEY = 'aitp-pref-tech-details';

export interface PreferencesContextValue {
  /** 是否默认展开 L3「技术信息」折叠区 */
  showTechDetails: boolean;
  setShowTechDetails: (value: boolean) => void;
  toggleTechDetails: () => void;
  /** 重点色偏好（从顶部栏迁入偏好设置，桥接 ThemeContext） */
  accentTone: AccentTone;
  setAccentTone: (tone: AccentTone) => void;
}

const PreferencesContext = createContext<PreferencesContextValue | null>(null);

function readInitialShowTechDetails(): boolean {
  try {
    return window.localStorage.getItem(TECH_DETAILS_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function PreferencesProvider({ children }: { children: ReactNode }) {
  const { tone, setTone } = useThemeMode();
  const [showTechDetails, setShowTechDetailsState] = useState<boolean>(readInitialShowTechDetails);

  useEffect(() => {
    try {
      window.localStorage.setItem(TECH_DETAILS_STORAGE_KEY, showTechDetails ? 'true' : 'false');
    } catch {
      // Ignore storage persistence errors in restricted environments.
    }
  }, [showTechDetails]);

  const setShowTechDetails = useCallback((value: boolean) => {
    setShowTechDetailsState(value);
  }, []);

  const toggleTechDetails = useCallback(() => {
    setShowTechDetailsState((prev) => !prev);
  }, []);

  const value = useMemo<PreferencesContextValue>(
    () => ({
      showTechDetails,
      setShowTechDetails,
      toggleTechDetails,
      accentTone: tone,
      setAccentTone: setTone,
    }),
    [showTechDetails, setShowTechDetails, toggleTechDetails, tone, setTone],
  );

  return <PreferencesContext.Provider value={value}>{children}</PreferencesContext.Provider>;
}

export function usePreferences(): PreferencesContextValue {
  const context = useContext(PreferencesContext);
  if (!context) {
    throw new Error('usePreferences must be used within a PreferencesProvider');
  }
  return context;
}
