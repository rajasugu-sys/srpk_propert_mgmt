import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { Monitor, Smartphone } from 'lucide-react';

export type LayoutViewOverride = 'auto' | 'desktop' | 'mobile';
export type EffectiveLayoutMode = 'desktop' | 'mobile';

const VIEW_OVERRIDE_STORAGE_KEY = 'srkp_layout_view_override_v1';
const LG_MEDIA_QUERY = '(min-width: 1024px)';

interface LayoutModeContextValue {
  isLgScreen: boolean;
  viewOverride: LayoutViewOverride;
  layoutMode: EffectiveLayoutMode;
  isDesktopLayout: boolean;
  setViewOverride: (next: LayoutViewOverride) => void;
  setDesktopView: () => void;
  setMobileView: () => void;
  resetAutoView: () => void;
}

const LayoutModeContext = createContext<LayoutModeContextValue | null>(null);

function readInitialViewOverride(): LayoutViewOverride {
  try {
    const saved = sessionStorage.getItem(VIEW_OVERRIDE_STORAGE_KEY);
    if (saved === 'desktop' || saved === 'mobile' || saved === 'auto') {
      return saved;
    }
  } catch {
    // ignore storage errors
  }
  return 'auto';
}

function getInitialIsLg(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia(LG_MEDIA_QUERY).matches;
}

export const LayoutModeProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [isLgScreen, setIsLgScreen] = useState<boolean>(getInitialIsLg);
  const [viewOverride, setViewOverrideState] = useState<LayoutViewOverride>(
    readInitialViewOverride
  );

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mql = window.matchMedia(LG_MEDIA_QUERY);
    setIsLgScreen(mql.matches);
    const handler = (event: MediaQueryListEvent) => {
      setIsLgScreen(event.matches);
    };
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', handler);
      return () => mql.removeEventListener('change', handler);
    }
    // Fallback for older Safari
    mql.addListener(handler);
    return () => mql.removeListener(handler);
  }, []);

  const setViewOverride = useCallback((next: LayoutViewOverride) => {
    setViewOverrideState(next);
    try {
      sessionStorage.setItem(VIEW_OVERRIDE_STORAGE_KEY, next);
    } catch {
      // ignore storage errors
    }
  }, []);

  const layoutMode: EffectiveLayoutMode = useMemo(() => {
    if (viewOverride === 'desktop') return 'desktop';
    if (viewOverride === 'mobile') return 'mobile';
    return isLgScreen ? 'desktop' : 'mobile';
  }, [viewOverride, isLgScreen]);

  const setDesktopView = useCallback(() => {
    setViewOverride(isLgScreen ? 'auto' : 'desktop');
  }, [isLgScreen, setViewOverride]);

  const setMobileView = useCallback(() => {
    setViewOverride(!isLgScreen ? 'auto' : 'mobile');
  }, [isLgScreen, setViewOverride]);

  const resetAutoView = useCallback(() => {
    setViewOverride('auto');
  }, [setViewOverride]);

  const value = useMemo<LayoutModeContextValue>(
    () => ({
      isLgScreen,
      viewOverride,
      layoutMode,
      isDesktopLayout: layoutMode === 'desktop',
      setViewOverride,
      setDesktopView,
      setMobileView,
      resetAutoView,
    }),
    [
      isLgScreen,
      viewOverride,
      layoutMode,
      setViewOverride,
      setDesktopView,
      setMobileView,
      resetAutoView,
    ]
  );

  return (
    <LayoutModeContext.Provider value={value}>
      {children}
    </LayoutModeContext.Provider>
  );
};

export function useLayoutMode(): LayoutModeContextValue {
  const ctx = useContext(LayoutModeContext);
  if (!ctx) {
    return {
      isLgScreen: false,
      viewOverride: 'auto',
      layoutMode: 'mobile',
      isDesktopLayout: false,
      setViewOverride: () => {},
      setDesktopView: () => {},
      setMobileView: () => {},
      resetAutoView: () => {},
    };
  }
  return ctx;
}

interface ViewModeSwitchProps {
  variant?: 'light' | 'emerald';
  compact?: boolean;
}

export const ViewModeSwitch: React.FC<ViewModeSwitchProps> = ({
  variant = 'light',
  compact = false,
}) => {
  const { isDesktopLayout, setDesktopView, setMobileView } = useLayoutMode();

  if (variant === 'emerald') {
    return (
      <div
        className="inline-flex items-center rounded-xl bg-white/15 border border-white/25 p-0.5 shrink-0"
        role="group"
        aria-label="Interface layout mode"
      >
        <button
          type="button"
          onClick={setDesktopView}
          aria-pressed={isDesktopLayout}
          title="Switch to Desktop View"
          className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[10px] font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
            isDesktopLayout
              ? 'bg-white text-[#3E8E41] shadow-2xs'
              : 'text-white/90 hover:bg-white/10'
          }`}
        >
          <Monitor className="w-3 h-3 shrink-0" />
          {!compact && <span>Desktop</span>}
        </button>
        <button
          type="button"
          onClick={setMobileView}
          aria-pressed={!isDesktopLayout}
          title="Switch to Mobile View"
          className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[10px] font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
            !isDesktopLayout
              ? 'bg-white text-[#3E8E41] shadow-2xs'
              : 'text-white/90 hover:bg-white/10'
          }`}
        >
          <Smartphone className="w-3 h-3 shrink-0" />
          {!compact && <span>Mobile</span>}
        </button>
      </div>
    );
  }

  return (
    <div
      className="inline-flex items-center rounded-xl border border-slate-200 bg-slate-100 p-0.5 shrink-0"
      role="group"
      aria-label="Interface layout mode"
    >
      <button
        type="button"
        onClick={setDesktopView}
        aria-pressed={isDesktopLayout}
        className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
          isDesktopLayout
            ? 'bg-white text-[#3E8E41] shadow-2xs border border-slate-200/80'
            : 'text-slate-600 hover:text-slate-900'
        }`}
      >
        <Monitor className="w-3.5 h-3.5 shrink-0" />
        <span>Desktop View</span>
      </button>
      <button
        type="button"
        onClick={setMobileView}
        aria-pressed={!isDesktopLayout}
        className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
          !isDesktopLayout
            ? 'bg-white text-[#3E8E41] shadow-2xs border border-slate-200/80'
            : 'text-slate-600 hover:text-slate-900'
        }`}
      >
        <Smartphone className="w-3.5 h-3.5 shrink-0" />
        <span>Mobile View</span>
      </button>
    </div>
  );
};
