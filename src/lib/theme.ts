/**
 * Themes: an appearance mode plus an accent colour.
 * The resolved mode is set as <html data-mode="light|dark|black"> and the accent
 * as data-accent; styles.css keys off both. The choice is mirrored to
 * localStorage so index.html can apply it before the first paint (no flash).
 */
import { Capacitor, SystemBars, SystemBarsStyle } from '@capacitor/core';

export type ThemeMode = 'system' | 'light' | 'dark' | 'black';
export type Accent = 'blue' | 'green' | 'purple' | 'orange' | 'rose' | 'teal';

export const THEME_MODES: { value: ThemeMode; label: string }[] = [
  { value: 'system', label: 'Match phone' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'black', label: 'Black (OLED)' },
];

/** Accent swatches. Each keeps white text readable on buttons. */
export const ACCENTS: { value: Accent; label: string; color: string }[] = [
  { value: 'blue', label: 'Blue', color: '#3b7cf0' },
  { value: 'green', label: 'Green', color: '#14905a' },
  { value: 'purple', label: 'Purple', color: '#7c4ddb' },
  { value: 'orange', label: 'Orange', color: '#d9620b' },
  { value: 'rose', label: 'Rose', color: '#d63a6c' },
  { value: 'teal', label: 'Teal', color: '#0b8584' },
];

const KEY = 'et-theme';
const media = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: light)') : null;
let current: { mode: ThemeMode; accent: Accent } = { mode: 'system', accent: 'blue' };

const resolve = (mode: ThemeMode): 'light' | 'dark' | 'black' =>
  mode === 'system' ? (media?.matches ? 'light' : 'dark') : mode;

export function applyTheme(mode: ThemeMode, accent: Accent) {
  current = { mode, accent };
  const resolved = resolve(mode);
  const root = document.documentElement;
  root.dataset.mode = resolved;
  root.dataset.accent = accent;
  const bg = getComputedStyle(root).getPropertyValue('--bg').trim();
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', bg || '#0f1115');
  try { localStorage.setItem(KEY, JSON.stringify(current)); } catch { /* private mode */ }
  if (Capacitor.isNativePlatform()) {
    // Status bar icons: dark on the light theme, light on the dark ones.
    void SystemBars.setStyle({ style: resolved === 'light' ? SystemBarsStyle.Light : SystemBarsStyle.Dark }).catch(() => {});
  }
}

// Follow the phone's light/dark switch while "Match phone" is selected.
media?.addEventListener?.('change', () => { if (current.mode === 'system') applyTheme('system', current.accent); });
