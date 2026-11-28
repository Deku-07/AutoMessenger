import gsap from 'gsap';
import { prefersReducedMotion } from '../hooks/useGSAPAnimation.ts';

const THEME_STORAGE_KEY = 'auto_messenger_theme_v1';

export type ThemePresetId =
  | 'obsidian'
  | 'sapphire'
  | 'amethyst'
  | 'emerald'
  | 'crimson'
  | 'solar'
  | 'custom';

export interface ThemePalette {
  id: ThemePresetId;
  name: string;
  description: string;
  obsidian: string;     // Base ground hex, e.g. #0c1017
  surfaceTint: string;  // Frosted glass upper-left tint hex, e.g. #1a2130
  accent: string;       // Primary interactive accent hex
}

export const PRESET_THEMES: readonly ThemePalette[] = [
  {
    id: 'obsidian',
    name: 'Obsidian Dark',
    description: 'Default studio graphite',
    obsidian: '#0c1017',
    surfaceTint: '#1a2130',
    accent: '#e6e9ef',
  },
  {
    id: 'sapphire',
    name: 'Sapphire Drift',
    description: 'Deep navy & electric cyan',
    obsidian: '#0a1128',
    surfaceTint: '#132248',
    accent: '#00f2fe',
  },
  {
    id: 'amethyst',
    name: 'Amethyst Neon',
    description: 'Deep violet & vivid orchid',
    obsidian: '#120924',
    surfaceTint: '#241442',
    accent: '#d946ef',
  },
  {
    id: 'emerald',
    name: 'Emerald Matrix',
    description: 'Deep forest & vibrant mint',
    obsidian: '#081a12',
    surfaceTint: '#103123',
    accent: '#10b981',
  },
  {
    id: 'crimson',
    name: 'Crimson Ember',
    description: 'Pitch black & scarlet flame',
    obsidian: '#140a0c',
    surfaceTint: '#2b141a',
    accent: '#f43f5e',
  },
  {
    id: 'solar',
    name: 'Solar Gold',
    description: 'Dark bronze & warm amber',
    obsidian: '#181308',
    surfaceTint: '#2f2410',
    accent: '#f59e0b',
  },
] as const;

export function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.trim().replace(/^#/, '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const num = Number.parseInt(full, 16);
  if (Number.isNaN(num)) return [12, 16, 23];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

export function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((v) => v.toString(16).padStart(2, '0'))
      .join('')
  );
}

export function mixHex(hexA: string, hexB: string, weightB: number): string {
  const [r1, g1, b1] = hexToRgb(hexA);
  const [r2, g2, b2] = hexToRgb(hexB);
  const w = Math.max(0, Math.min(1, weightB));
  return rgbToHex(r1 + (r2 - r1) * w, g1 + (g2 - g1) * w, b1 + (b2 - b1) * w);
}

function channelLuminance(c: number): number {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

export function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex);
  return 0.2126 * channelLuminance(r) + 0.7152 * channelLuminance(g) + 0.0722 * channelLuminance(b);
}

/** Computes WCAG 2.1 contrast ratio (1..21) between two hex colors. */
export function contrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

/** Picks high-contrast button ink (#0c1017 or #ffffff) meeting WCAG AA (>= 4.5:1) against accent. */
export function pickReadableInk(accentHex: string): string {
  const darkInk = '#0c1017';
  const lightInk = '#ffffff';
  return contrastRatio(accentHex, darkInk) >= contrastRatio(accentHex, lightInk) ? darkInk : lightInk;
}

export function deriveCssVariables(theme: ThemePalette): Record<string, string> {
  const [tr, tg, tb] = hexToRgb(theme.surfaceTint);
  const [loR, loG, loB] = hexToRgb(mixHex(theme.obsidian, theme.surfaceTint, 0.38));
  const [wellR, wellG, wellB] = hexToRgb(mixHex('#05070b', theme.obsidian, 0.75));

  return {
    '--obsidian': theme.obsidian,
    '--surface-glow': mixHex(theme.obsidian, theme.surfaceTint, 0.62),
    '--well': `rgba(${wellR}, ${wellG}, ${wellB}, 0.78)`,
    '--key-hi': mixHex(theme.obsidian, theme.surfaceTint, 0.72),
    '--key-lo': mixHex(theme.obsidian, theme.surfaceTint, 0.32),
    '--theme-accent': theme.accent,
    '--theme-accent-ink': pickReadableInk(theme.accent),
    '--bg-glass': `linear-gradient(145deg, rgba(${tr}, ${tg}, ${tb}, 0.74), rgba(${loR}, ${loG}, ${loB}, 0.86))`,
  };
}

function loadSavedTheme(): ThemePalette {
  if (typeof localStorage === 'undefined') return PRESET_THEMES[0]!;
  const raw = localStorage.getItem(THEME_STORAGE_KEY);
  if (!raw) return PRESET_THEMES[0]!;
  try {
    const parsed = JSON.parse(raw) as Partial<ThemePalette>;
    if (parsed.obsidian && parsed.surfaceTint && parsed.accent) {
      return {
        id: parsed.id ?? 'custom',
        name: parsed.name ?? 'Custom theme',
        description: parsed.description ?? 'User palette',
        obsidian: parsed.obsidian,
        surfaceTint: parsed.surfaceTint,
        accent: parsed.accent,
      };
    }
  } catch {
    /* fallback to default obsidian */
  }
  return PRESET_THEMES[0]!;
}

let activeTheme: ThemePalette = loadSavedTheme();
const listeners = new Set<() => void>();

function applyVariablesToDom(theme: ThemePalette, animate: boolean) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const vars = deriveCssVariables(theme);

  // Gradient strings cannot be interpolated numerically by GSAP; apply immediately
  root.style.setProperty('--bg-glass', vars['--bg-glass']!);
  root.style.setProperty('--well', vars['--well']!);
  root.style.setProperty('--theme-accent-ink', vars['--theme-accent-ink']!);

  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) metaTheme.setAttribute('content', theme.obsidian);

  if (animate && !prefersReducedMotion()) {
    gsap.to(root, {
      '--obsidian': vars['--obsidian'],
      '--surface-glow': vars['--surface-glow'],
      '--key-hi': vars['--key-hi'],
      '--key-lo': vars['--key-lo'],
      '--theme-accent': vars['--theme-accent'],
      duration: 0.36,
      ease: 'power2.out',
      overwrite: 'auto',
    });
  } else {
    for (const [k, v] of Object.entries(vars)) {
      root.style.setProperty(k, v);
    }
  }
}

export const ThemeEngine = {
  getTheme: (): ThemePalette => activeTheme,

  init(): void {
    activeTheme = loadSavedTheme();
    applyVariablesToDom(activeTheme, false);
  },

  setTheme(next: ThemePalette, animate = true): void {
    activeTheme = next;
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify(next));
    }
    applyVariablesToDom(next, animate);
    listeners.forEach((fn) => fn());
  },

  reset(): void {
    ThemeEngine.setTheme(PRESET_THEMES[0]!, true);
  },

  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => void listeners.delete(fn);
  },
};
