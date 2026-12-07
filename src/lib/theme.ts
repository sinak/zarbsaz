import { useCallback, useEffect, useState } from 'react';

export type ThemePreference = 'system' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';

export const COLOR_SCHEME_STORAGE_KEY = 'color-scheme';

export function getSystemTheme(): ResolvedTheme {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return 'light';
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function getStoredThemePreference(): ThemePreference {
  if (typeof window === 'undefined') return 'system';
  try {
    const raw = window.localStorage.getItem(COLOR_SCHEME_STORAGE_KEY);
    if (raw === 'light' || raw === 'dark') return raw;
  } catch {
    // ignore storage errors
  }
  return 'system';
}

export function resolveTheme(pref: ThemePreference, systemTheme: ResolvedTheme): ResolvedTheme {
  return pref === 'system' ? systemTheme : pref;
}

export function syncColorSchemeMeta(pref: ThemePreference): void {
  if (typeof document === 'undefined') return;
  const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  if (meta) {
    meta.content = pref === 'system' ? 'light dark' : pref;
  }
}

export function applyThemePreference(pref: ThemePreference): void {
  if (typeof window !== 'undefined') {
    try {
      if (pref === 'system') {
        window.localStorage.removeItem(COLOR_SCHEME_STORAGE_KEY);
      } else {
        window.localStorage.setItem(COLOR_SCHEME_STORAGE_KEY, pref);
      }
    } catch {
      // ignore storage errors
    }
  }
  syncColorSchemeMeta(pref);
}

/**
 * 2-state quick toggle: flips the currently rendered scheme to its opposite.
 * If the flipped scheme matches the OS preference, removes the stored override
 * so the app follows future OS changes automatically.
 */
export function computeToggledPreference(
  currentPref: ThemePreference,
  systemTheme: ResolvedTheme
): ThemePreference {
  const rendered = resolveTheme(currentPref, systemTheme);
  const next: ResolvedTheme = rendered === 'dark' ? 'light' : 'dark';
  return next === systemTheme ? 'system' : next;
}

export function useTheme(): {
  preference: ThemePreference;
  systemTheme: ResolvedTheme;
  resolvedTheme: ResolvedTheme;
  setPreference: (pref: ThemePreference) => void;
  toggleTheme: () => void;
} {
  const [preference, setPreferenceState] = useState<ThemePreference>(() => getStoredThemePreference());
  const [systemTheme, setSystemTheme] = useState<ResolvedTheme>(() => getSystemTheme());

  useEffect(() => {
    syncColorSchemeMeta(preference);
  }, [preference]);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const mq =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-color-scheme: dark)')
        : null;

    const onSystemChange = (e: MediaQueryListEvent) => {
      setSystemTheme(e.matches ? 'dark' : 'light');
    };

    const onStorage = (e: StorageEvent) => {
      if (e.key === COLOR_SCHEME_STORAGE_KEY || e.key === null) {
        const next = getStoredThemePreference();
        setPreferenceState(next);
        syncColorSchemeMeta(next);
      }
    };

    mq?.addEventListener('change', onSystemChange);
    window.addEventListener('storage', onStorage);
    return () => {
      mq?.removeEventListener('change', onSystemChange);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const setPreference = useCallback((pref: ThemePreference) => {
    applyThemePreference(pref);
    setPreferenceState(pref);
  }, []);

  const toggleTheme = useCallback(() => {
    const sys = getSystemTheme();
    setSystemTheme(sys);
    setPreferenceState((prev) => {
      const next = computeToggledPreference(prev, sys);
      applyThemePreference(next);
      return next;
    });
  }, []);

  return {
    preference,
    systemTheme,
    resolvedTheme: resolveTheme(preference, systemTheme),
    setPreference,
    toggleTheme,
  };
}
