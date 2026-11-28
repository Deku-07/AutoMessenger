import gsap from 'gsap';
import { prefersReducedMotion } from '../hooks/useGSAPAnimation.ts';

const THEME_STORAGE_KEY = 'auto_messenger_theme_v1';

export type ThemePresetId =
  | 'obsidian'
  | 'cyberpunk'
  | 'synthwave'
  | 'aurora'
  | 'eclipse'
  | 'velvet'
  | 'visionos'
  | 'nebula'
  | 'sapphire'
  | 'amethyst'
  | 'emerald'
  | 'crimson'
  | 'solar'
  | 'custom';

export type MaterialStyle = 'obsidian' | 'liquid-glass';

export interface ThemePalette {
  id: ThemePresetId;
  name: string;
  description: string;
  obsidian: string;          // Base canvas ground
  surfaceTint: string;       // Upper panel frosted tint
  accent: string;            // Primary interactive accent
  secondaryAccent?: string;  // Secondary contrasting accent for glows/badges
  gradient?: string;         // Multicolored gradient for active borders/buttons
  prismatic?: boolean;       // True for 3-stop multicolored aurora/prismatic presets
  style?: MaterialStyle;     // 'obsidian' | 'liquid-glass'
}

export const PRESET_THEMES: readonly ThemePalette[] = [
  {
    id: 'obsidian',
    name: 'Obsidian Dark',
    description: 'Default studio graphite',
    obsidian: '#0c1017',
    surfaceTint: '#1a2130',
    accent: '#e6e9ef',
    secondaryAccent: '#9aa3b2',
    gradient: 'linear-gradient(135deg, #f3f5f9 0%, #c8d0de 100%)',
    style: 'obsidian',
  },
  {
    id: 'cyberpunk',
    name: 'Cyberpunk Neon',
    description: 'Electric Cyan & Hot Magenta',
    obsidian: '#0b0c10',
    surfaceTint: '#1f1c2c',
    accent: '#00f5d4',
    secondaryAccent: '#f72585',
    gradient: 'linear-gradient(135deg, #00f5d4 0%, #f72585 100%)',
    style: 'obsidian',
  },
  {
    id: 'synthwave',
    name: 'Tokyo Synthwave',
    description: 'Deep Violet & Sunset Coral',
    obsidian: '#0d0b18',
    surfaceTint: '#211838',
    accent: '#8b5cf6',
    secondaryAccent: '#ff5400',
    gradient: 'linear-gradient(135deg, #8b5cf6 0%, #ff5400 100%)',
    style: 'obsidian',
  },
  {
    id: 'aurora',
    name: 'Hyper Aurora',
    description: 'Electric Mint & Glacier Ice',
    obsidian: '#061211',
    surfaceTint: '#0d2925',
    accent: '#10b981',
    secondaryAccent: '#06b6d4',
    gradient: 'linear-gradient(135deg, #10b981 0%, #06b6d4 100%)',
    style: 'obsidian',
  },
  {
    id: 'eclipse',
    name: 'Solar Eclipse',
    description: 'Amber Gold & Crimson Flame',
    obsidian: '#140d0a',
    surfaceTint: '#2b1710',
    accent: '#f59e0b',
    secondaryAccent: '#f43f5e',
    gradient: 'linear-gradient(135deg, #f59e0b 0%, #f43f5e 100%)',
    style: 'obsidian',
  },
  {
    id: 'velvet',
    name: 'Royal Velvet',
    description: 'Deep Amethyst & Champagne Gold',
    obsidian: '#0f0919',
    surfaceTint: '#25143a',
    accent: '#a855f7',
    secondaryAccent: '#fbbf24',
    gradient: 'linear-gradient(135deg, #a855f7 0%, #fbbf24 100%)',
    style: 'obsidian',
  },
  {
    id: 'visionos',
    name: 'VisionOS Liquid Glass',
    description: 'Apple spatial computing frosted glass & rainbow refraction',
    obsidian: '#0c1017',
    surfaceTint: '#161f2e',
    accent: '#38bdf8',
    secondaryAccent: '#ec4899',
    gradient: 'linear-gradient(135deg, #ec4899 0%, #8b5cf6 50%, #06b6d4 100%)',
    prismatic: true,
    style: 'liquid-glass',
  },
  {
    id: 'nebula',
    name: 'Cosmic Nebula',
    description: 'Interstellar Indigo, Orchid & Starlight Teal',
    obsidian: '#080816',
    surfaceTint: '#191838',
    accent: '#6366f1',
    secondaryAccent: '#d946ef',
    gradient: 'linear-gradient(135deg, #6366f1 0%, #d946ef 50%, #14b8a6 100%)',
    prismatic: true,
    style: 'liquid-glass',
  },
  {
    id: 'sapphire',
    name: 'Sapphire Drift',
    description: 'Deep navy & electric cyan',
    obsidian: '#0a1128',
    surfaceTint: '#132248',
    accent: '#00f2fe',
    secondaryAccent: '#4facfe',
    gradient: 'linear-gradient(135deg, #00f2fe 0%, #4facfe 100%)',
    style: 'obsidian',
  },
  {
    id: 'amethyst',
    name: 'Amethyst Neon',
    description: 'Deep violet & vivid orchid',
    obsidian: '#120924',
    surfaceTint: '#241442',
    accent: '#d946ef',
    secondaryAccent: '#8b5cf6',
    gradient: 'linear-gradient(135deg, #d946ef 0%, #8b5cf6 100%)',
    style: 'obsidian',
  },
  {
    id: 'emerald',
    name: 'Emerald Matrix',
    description: 'Deep forest & vibrant mint',
    obsidian: '#081a12',
    surfaceTint: '#103123',
    accent: '#10b981',
    secondaryAccent: '#34d399',
    gradient: 'linear-gradient(135deg, #10b981 0%, #34d399 100%)',
    style: 'obsidian',
  },
  {
    id: 'crimson',
    name: 'Crimson Ember',
    description: 'Pitch black & scarlet flame',
    obsidian: '#140a0c',
    surfaceTint: '#2b141a',
    accent: '#f43f5e',
    secondaryAccent: '#fb7185',
    gradient: 'linear-gradient(135deg, #f43f5e 0%, #fb7185 100%)',
    style: 'obsidian',
  },
  {
    id: 'solar',
    name: 'Solar Gold',
    description: 'Dark bronze & warm amber',
    obsidian: '#181308',
    surfaceTint: '#2f2410',
    accent: '#f59e0b',
    secondaryAccent: '#fbbf24',
    gradient: 'linear-gradient(135deg, #f59e0b 0%, #fbbf24 100%)',
    style: 'obsidian',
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

/**
 * Picks high-contrast button ink (#05070b or #ffffff) meeting WCAG AA (>= 4.5:1)
 * across the entire luminance spectrum (including mid-tone violets, pinks, and emeralds).
 */
export function pickReadableInk(accentHex: string): string {
  const darkInk = '#05070b';
  const lightInk = '#ffffff';
  return contrastRatio(accentHex, darkInk) >= contrastRatio(accentHex, lightInk) ? darkInk : lightInk;
}

export function deriveCssVariables(theme: ThemePalette): Record<string, string> {
  const secondary = theme.secondaryAccent || theme.accent;
  const gradient =
    theme.gradient || `linear-gradient(135deg, ${theme.accent} 0%, ${secondary} 100%)`;
  const midpoint = mixHex(theme.accent, secondary, 0.45);

  const [tr, tg, tb] = hexToRgb(theme.surfaceTint);
  const [loR, loG, loB] = hexToRgb(mixHex(theme.obsidian, theme.surfaceTint, 0.38));
  const [wellR, wellG, wellB] = hexToRgb(mixHex('#05070b', theme.obsidian, 0.75));
  const [liqR, liqG, liqB] = hexToRgb(mixHex(theme.surfaceTint, theme.accent, 0.08));

  return {
    '--obsidian': theme.obsidian,
    '--surface-glow': mixHex(theme.obsidian, theme.surfaceTint, 0.65),
    '--surface-glow-2': mixHex(theme.obsidian, secondary, 0.24),
    '--well': `rgba(${wellR}, ${wellG}, ${wellB}, 0.78)`,
    '--key-hi': mixHex(theme.obsidian, theme.surfaceTint, 0.72),
    '--key-lo': mixHex(theme.obsidian, theme.surfaceTint, 0.32),
    '--theme-accent': theme.accent,
    '--theme-accent-2': secondary,
    '--theme-accent-ink': pickReadableInk(theme.accent),
    '--theme-gradient': gradient,
    '--theme-gradient-ink': pickReadableInk(midpoint),
    '--bg-glass': `linear-gradient(145deg, rgba(${tr}, ${tg}, ${tb}, 0.74), rgba(${loR}, ${loG}, ${loB}, 0.86))`,
    '--bg-liquid-glass': `linear-gradient(145deg, rgba(${liqR}, ${liqG}, ${liqB}, 0.64), rgba(${loR}, ${loG}, ${loB}, 0.48))`,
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
        secondaryAccent: parsed.secondaryAccent ?? parsed.accent,
        gradient: parsed.gradient,
        prismatic: parsed.prismatic,
        style: parsed.style === 'liquid-glass' ? 'liquid-glass' : 'obsidian',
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

  root.dataset.material = theme.style === 'liquid-glass' ? 'liquid-glass' : 'obsidian';

  // Complex CSS functions/gradients cannot be interpolated numerically by GSAP; apply immediately
  root.style.setProperty('--bg-glass', vars['--bg-glass']!);
  root.style.setProperty('--bg-liquid-glass', vars['--bg-liquid-glass']!);
  root.style.setProperty('--well', vars['--well']!);
  root.style.setProperty('--theme-gradient', vars['--theme-gradient']!);
  root.style.setProperty('--theme-accent-ink', vars['--theme-accent-ink']!);
  root.style.setProperty('--theme-gradient-ink', vars['--theme-gradient-ink']!);

  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) metaTheme.setAttribute('content', theme.obsidian);

  if (animate && !prefersReducedMotion()) {
    gsap.to(root, {
      '--obsidian': vars['--obsidian'],
      '--surface-glow': vars['--surface-glow'],
      '--surface-glow-2': vars['--surface-glow-2'],
      '--key-hi': vars['--key-hi'],
      '--key-lo': vars['--key-lo'],
      '--theme-accent': vars['--theme-accent'],
      '--theme-accent-2': vars['--theme-accent-2'],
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

  setMaterialStyle(style: MaterialStyle): void {
    ThemeEngine.setTheme({ ...activeTheme, style }, true);
  },

  reset(): void {
    ThemeEngine.setTheme(PRESET_THEMES[0]!, true);
  },

  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => void listeners.delete(fn);
  },
};
