import type { Settings } from './types';

export function posterSize(settings: Settings): 'small' | 'medium' | 'large' {
  return settings.posterSize ?? (settings.compactCards ? 'small' : 'medium');
}

export function resolveTheme(theme: Settings['theme'], deviceDark: boolean): 'dark' | 'light' | 'oled' {
  return theme === 'system' ? (deviceDark ? 'dark' : 'light') : theme;
}

/** Device changes apply even with the settings dialog closed. */
export function applyAppearance(settings: Settings): () => void {
  const device = window.matchMedia('(prefers-color-scheme: dark)');
  const update = () => { document.documentElement.dataset.theme = resolveTheme(settings.theme, device.matches); };
  update();
  document.documentElement.dataset.accent = settings.accent ?? 'violet';
  document.documentElement.dataset.reducedMotion = String(settings.reducedMotion ?? false);
  device.addEventListener('change', update);
  return () => device.removeEventListener('change', update);
}
