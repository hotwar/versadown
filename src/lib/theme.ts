export type ThemeId = 'porcelain' | 'silver' | 'snow' | 'mint' | 'orange' | 'red' | 'emerald' | 'graphite' | 'forest' | 'black';
export type ThemeMode = 'auto' | ThemeId;
export type ResolvedTheme = 'light' | 'dark';

export interface ThemeOption {
  id: ThemeId;
  labelKey: `ui.theme.${ThemeId}`;
  appearance: ResolvedTheme;
  preview: readonly [canvas: string, sidebar: string, accent: string];
}

type ThemeListener = () => void;

export const themeOptions: readonly ThemeOption[] = [
  { id: 'porcelain', labelKey: 'ui.theme.porcelain', appearance: 'light', preview: ['#edf1ef', '#e4ebe7', '#e9eeeb'] },
  { id: 'silver', labelKey: 'ui.theme.silver', appearance: 'light', preview: ['#eaf0f4', '#e1e8ed', '#c6d6e2'] },
  {
    id: 'snow', labelKey: 'ui.theme.snow', appearance: 'light',
    preview: ['#e3f1fb', '#dfebf4', 'linear-gradient(140deg,#6cb3d7 24%,#d0f1ff 49%,#fff 50% 58%,#e74736 59%,#be2622)'],
  },
  { id: 'mint', labelKey: 'ui.theme.mint', appearance: 'light', preview: ['#e9f2ed', '#dcebe3', '#a9dac1'] },
  { id: 'orange', labelKey: 'ui.theme.orange', appearance: 'light', preview: ['#f2efed', '#fff6ee', '#f87329'] },
  { id: 'red', labelKey: 'ui.theme.red', appearance: 'light', preview: ['#f7f2f0', '#fff2ed', '#d83e4d'] },
  { id: 'emerald', labelKey: 'ui.theme.emerald', appearance: 'dark', preview: ['#1b3428', '#284738', '#247c4e'] },
  { id: 'graphite', labelKey: 'ui.theme.graphite', appearance: 'dark', preview: ['#3f444a', '#494f56', '#565d65'] },
  { id: 'forest', labelKey: 'ui.theme.forest', appearance: 'dark', preview: ['#10221e', '#203b34', '#163f31'] },
  { id: 'black', labelKey: 'ui.theme.black', appearance: 'dark', preview: ['#181b1f', '#2b3035', '#202428'] }
] as const;

const STORAGE_KEY = 'theme-mode';
const DARK_MODE_QUERY = '(prefers-color-scheme: dark)';
const AUTO_LIGHT_THEME: ThemeId = 'silver';
const AUTO_DARK_THEME: ThemeId = 'graphite';
const themeAppearances = new Map<ThemeId, ResolvedTheme>(themeOptions.map(({ id, appearance }) => [id, appearance]));
const listeners = new Set<ThemeListener>();

let autoMediaQuery: MediaQueryList | null = null;

function normalizeThemeMode(value: string | null): ThemeMode | null {
  if (value === 'auto') return 'auto';
  return themeAppearances.has(value as ThemeId) ? value as ThemeId : null;
}

export function loadThemeMode(): ThemeMode {
  try {
    return normalizeThemeMode(window.localStorage.getItem(STORAGE_KEY)) ?? 'auto';
  } catch {
    return 'auto';
  }
}

let currentMode: ThemeMode = loadThemeMode();

function resolvedThemeId(): ThemeId {
  if (currentMode !== 'auto') return currentMode;
  return autoMediaQuery?.matches ? AUTO_DARK_THEME : AUTO_LIGHT_THEME;
}

function resolvedTheme(): ResolvedTheme {
  return themeAppearances.get(resolvedThemeId()) ?? 'light';
}

function applyCurrentTheme(): void {
  document.documentElement.dataset.themeMode = currentMode;
  document.documentElement.dataset.theme = resolvedThemeId();
}

function notifyListeners(): void {
  listeners.forEach((listener) => listener());
}

function handleSystemThemeChange(): void {
  if (currentMode !== 'auto') return;
  applyCurrentTheme();
  notifyListeners();
}

function stopTrackingSystemTheme(): void {
  if (!autoMediaQuery) return;
  autoMediaQuery.removeEventListener('change', handleSystemThemeChange);
  autoMediaQuery = null;
}

function syncSystemThemeTracking(): void {
  if (currentMode !== 'auto') {
    stopTrackingSystemTheme();
    return;
  }

  const nextMediaQuery = window.matchMedia?.(DARK_MODE_QUERY) ?? null;
  if (nextMediaQuery === autoMediaQuery) return;

  stopTrackingSystemTheme();
  autoMediaQuery = nextMediaQuery;
  autoMediaQuery?.addEventListener('change', handleSystemThemeChange);
}

export function getThemeMode(): ThemeMode {
  return currentMode;
}

export function getResolvedTheme(): ResolvedTheme {
  return resolvedTheme();
}

/** The concrete palette currently applied to every window. */
export function getResolvedThemeId(): ThemeId {
  return resolvedThemeId();
}

export function setThemeMode(mode: ThemeMode): void {
  currentMode = mode;
  try {
    window.localStorage.setItem(STORAGE_KEY, mode);
  } catch {
    // The selected mode still applies when storage is unavailable.
  }
  syncSystemThemeTracking();
  applyCurrentTheme();
  notifyListeners();
}

export function subscribeTheme(listener: ThemeListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function handleStoredThemeChange(event: StorageEvent): void {
  if (event.key !== STORAGE_KEY) return;
  const nextMode = normalizeThemeMode(event.newValue) ?? 'auto';
  if (nextMode === currentMode) return;
  currentMode = nextMode;
  syncSystemThemeTracking();
  applyCurrentTheme();
  notifyListeners();
}

export function disposeTheme(): void {
  window.removeEventListener('storage', handleStoredThemeChange);
  stopTrackingSystemTheme();
  listeners.clear();
}

syncSystemThemeTracking();
applyCurrentTheme();
window.addEventListener('storage', handleStoredThemeChange);

const hot = (import.meta as ImportMeta & { hot?: { dispose(callback: () => void): void } }).hot;
hot?.dispose(disposeTheme);
