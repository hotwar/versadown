import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type SystemTheme = {
  setDark: (matches: boolean) => void;
};

function installSystemTheme(initiallyDark: boolean): SystemTheme {
  const listeners = new Set<(event: MediaQueryListEvent) => void>();
  let matches = initiallyDark;
  const mediaQuery = {
    get matches() {
      return matches;
    },
    media: '(prefers-color-scheme: dark)',
    onchange: null,
    addEventListener: (type: string, listener: (event: MediaQueryListEvent) => void) => {
      if (type === 'change') listeners.add(listener);
    },
    removeEventListener: (type: string, listener: (event: MediaQueryListEvent) => void) => {
      if (type === 'change') listeners.delete(listener);
    }
  } as MediaQueryList;

  vi.stubGlobal('matchMedia', vi.fn(() => mediaQuery));

  return {
    setDark(nextMatches) {
      matches = nextMatches;
      const event = { matches, media: mediaQuery.media } as MediaQueryListEvent;
      listeners.forEach((listener) => listener(event));
    }
  };
}

describe('theme state', () => {
  const disposers: Array<() => void> = [];

  async function loadTheme() {
    const theme = await import('./theme');
    disposers.push(theme.disposeTheme);
    return theme;
  }

  beforeEach(() => {
    vi.resetModules();
    localStorage.clear();
    delete document.documentElement.dataset.theme;
    delete document.documentElement.dataset.themeMode;
  });

  afterEach(() => {
    disposers.splice(0).forEach((dispose) => dispose());
    vi.unstubAllGlobals();
  });

  it('restores a saved color theme and applies its light appearance', async () => {
    installSystemTheme(true);
    localStorage.setItem('theme-mode', 'orange');

    const theme = await loadTheme();

    expect(theme.loadThemeMode()).toBe('orange');
    expect(theme.getThemeMode()).toBe('orange');
    expect(theme.getResolvedTheme()).toBe('light');
    expect(document.documentElement.dataset.themeMode).toBe('orange');
    expect(document.documentElement.dataset.theme).toBe('orange');
  });

  it('offers the ten prototype palettes with six light and four dark themes', async () => {
    installSystemTheme(false);

    const theme = await loadTheme();

    expect(theme.themeOptions.map(({ id, appearance }) => [id, appearance])).toEqual([
      ['porcelain', 'light'], ['silver', 'light'], ['snow', 'light'], ['mint', 'light'], ['orange', 'light'], ['red', 'light'],
      ['emerald', 'dark'], ['graphite', 'dark'], ['forest', 'dark'], ['black', 'dark']
    ]);
  });

  it('falls back to auto for an invalid saved value', async () => {
    installSystemTheme(true);
    localStorage.setItem('theme-mode', 'sepia');

    const theme = await loadTheme();

    expect(theme.loadThemeMode()).toBe('auto');
    expect(theme.getThemeMode()).toBe('auto');
    expect(document.documentElement.dataset.themeMode).toBe('auto');
    expect(document.documentElement.dataset.theme).toBe('graphite');
  });

  it('persists explicit changes and exposes a React-compatible subscription', async () => {
    installSystemTheme(false);
    const theme = await loadTheme();
    const onChange = vi.fn();
    const unsubscribe = theme.subscribeTheme(onChange);

    theme.setThemeMode('forest');

    expect(theme.getThemeMode()).toBe('forest');
    expect(theme.getResolvedTheme()).toBe('dark');
    expect(localStorage.getItem('theme-mode')).toBe('forest');
    expect(document.documentElement.dataset.themeMode).toBe('forest');
    expect(document.documentElement.dataset.theme).toBe('forest');
    expect(onChange).toHaveBeenCalledTimes(1);

    unsubscribe();
    theme.setThemeMode('silver');
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('tracks system changes only while mode is auto', async () => {
    const systemTheme = installSystemTheme(false);
    const theme = await loadTheme();
    const onChange = vi.fn();
    theme.subscribeTheme(onChange);

    systemTheme.setDark(true);

    expect(document.documentElement.dataset.theme).toBe('graphite');
    expect(onChange).toHaveBeenCalledTimes(1);

    theme.setThemeMode('red');
    onChange.mockClear();
    systemTheme.setDark(false);
    systemTheme.setDark(true);

    expect(document.documentElement.dataset.theme).toBe('red');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('synchronizes a theme change made by another application window', async () => {
    installSystemTheme(false);
    const theme = await loadTheme();
    const onChange = vi.fn();
    theme.subscribeTheme(onChange);

    localStorage.setItem('theme-mode', 'porcelain');
    window.dispatchEvent(new StorageEvent('storage', { key: 'theme-mode', newValue: 'porcelain' }));

    expect(theme.getThemeMode()).toBe('porcelain');
    expect(document.documentElement.dataset.themeMode).toBe('porcelain');
    expect(document.documentElement.dataset.theme).toBe('porcelain');
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});
