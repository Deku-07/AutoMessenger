import { Check, Layers, RotateCcw, Sparkles, X } from 'lucide-react';
import { useEffect, useSyncExternalStore } from 'react';
import { useGSAPAnimation } from '../../core/hooks/useGSAPAnimation';
import {
  PRESET_THEMES,
  ThemeEngine,
  contrastRatio,
  pickReadableInk,
  type MaterialStyle,
  type ThemePalette,
} from '../../core/theme/ThemeEngine';

interface ThemeCustomizerModalProps {
  onClose: () => void;
}

const iconProps = { size: 16, strokeWidth: 1.5 };

export function ThemeCustomizerModal({ onClose }: ThemeCustomizerModalProps) {
  const active = useSyncExternalStore(ThemeEngine.subscribe, ThemeEngine.getTheme);
  const activeStyle: MaterialStyle = active.style === 'liquid-glass' ? 'liquid-glass' : 'obsidian';
  const activeSecondary = active.secondaryAccent || active.accent;

  const { scopeRef, bouncePress } = useGSAPAnimation<HTMLDivElement>((tl, scope) => {
    const panel = scope.querySelector('.js-theme-panel');
    if (panel) {
      tl.fromTo(panel, { autoAlpha: 0, y: 16 }, { autoAlpha: 1, y: 0, duration: 0.26, ease: 'power2.out' });
    }
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const updateCustomColor = (
    patch: Partial<Pick<ThemePalette, 'obsidian' | 'surfaceTint' | 'accent' | 'secondaryAccent'>>,
  ) => {
    const nextAccent = patch.accent ?? active.accent;
    const nextSecondary = patch.secondaryAccent ?? activeSecondary;
    ThemeEngine.setTheme(
      {
        id: 'custom',
        name: 'Custom dual-tone',
        description: 'Custom surface & dual accents',
        obsidian: patch.obsidian ?? active.obsidian,
        surfaceTint: patch.surfaceTint ?? active.surfaceTint,
        accent: nextAccent,
        secondaryAccent: nextSecondary,
        gradient: `linear-gradient(135deg, ${nextAccent} 0%, ${nextSecondary} 100%)`,
        style: activeStyle,
      },
      false,
    );
  };

  const fgContrast = contrastRatio('#e6e9ef', active.obsidian);
  const featuredPresets = PRESET_THEMES.slice(0, 8);
  const classicPresets = PRESET_THEMES.slice(8);

  const renderPresetCard = (preset: ThemePalette) => {
    const selected = active.id === preset.id;
    const secondary = preset.secondaryAccent ?? preset.accent;
    const ratio = contrastRatio('#e6e9ef', preset.obsidian).toFixed(1);
    const badgeInk = pickReadableInk(secondary);

    return (
      <button
        key={preset.id}
        type="button"
        onClick={(e) => {
          bouncePress(e.currentTarget);
          ThemeEngine.setTheme(preset, true);
        }}
        className={`neu-btn h-auto flex-col items-stretch gap-2 p-3.5 text-left ${
          selected ? 'neu-btn--active' : ''
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="flex min-w-0 items-center gap-2.5">
            {/* Dual-Tone Split Swatch Pill inside Tinted Glass Tile */}
            <span
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-white/15"
              style={{
                background: `linear-gradient(135deg, ${preset.surfaceTint}, ${preset.obsidian})`,
              }}
            >
              <span
                className="h-3.5 w-3.5 rounded-full border border-white/25"
                style={{
                  background: preset.prismatic
                    ? preset.gradient
                    : `linear-gradient(135deg, ${preset.accent} 50%, ${secondary} 50%)`,
                }}
              />
            </span>
            <span className="truncate text-xs font-medium text-fg">{preset.name}</span>
          </span>

          <div className="flex shrink-0 items-center gap-1.5">
            {preset.prismatic && (
              <span
                className="rounded-full px-2 py-0.5 font-mono text-[10px] font-medium"
                style={{
                  background: preset.gradient,
                  color: badgeInk,
                }}
              >
                {preset.style === 'liquid-glass' ? 'Liquid' : 'Prismatic'}
              </span>
            )}
            {selected ? (
              <Check size={14} strokeWidth={1.7} className="text-fg" />
            ) : (
              <span className="font-mono text-[10px] tabular-nums text-fg-3">{ratio}:1</span>
            )}
          </div>
        </div>

        <span className="text-[11px] font-normal text-fg-3">{preset.description}</span>
      </button>
    );
  };

  return (
    <div
      ref={scopeRef}
      role="dialog"
      aria-modal="true"
      aria-label="Themes and colors"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`js-theme-panel glass-neu-panel bg-glass shadow-neu flex max-h-[90dvh] w-full max-w-2xl flex-col justify-between overflow-y-auto p-5 sm:p-6 ${
          activeStyle === 'liquid-glass' ? 'apple-liquid-glass' : ''
        }`}
      >
        <div className="flex items-start justify-between gap-4 border-b border-hairline pb-4">
          <div className="space-y-0.5">
            <h2 className="text-base font-medium text-fg">Themes, dual-tone & liquid glass</h2>
            <p className="text-xs text-fg-2">
              Switch between tactile Obsidian neumorphism and Apple VisionOS Liquid Glass materials
            </p>
          </div>
          <button
            type="button"
            aria-label="Close theme customizer"
            onClick={(e) => {
              bouncePress(e.currentTarget);
              onClose();
            }}
            className="neu-btn h-8 w-8 shrink-0 px-0"
          >
            <X {...iconProps} />
          </button>
        </div>

        <div className="my-5 space-y-5">
          {/* Material Style Switcher: Obsidian Dark vs. Apple Liquid Glass */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-fg-2">Material style</span>
              <span className="font-mono text-[11px] text-fg-3">
                {activeStyle === 'liquid-glass'
                  ? '24px blur · 190% saturation · specular rim'
                  : 'Tactile extruded graphite'}
              </span>
            </div>

            <div
              role="radiogroup"
              aria-label="Material style"
              className="neu-inset shadow-neu-inset grid grid-cols-2 gap-1.5 p-1.5"
            >
              <button
                type="button"
                role="radio"
                aria-checked={activeStyle === 'obsidian'}
                onClick={(e) => {
                  bouncePress(e.currentTarget);
                  ThemeEngine.setMaterialStyle('obsidian');
                }}
                className={`neu-btn h-9 gap-2 text-xs ${
                  activeStyle === 'obsidian'
                    ? 'neu-btn--active text-fg'
                    : 'border-transparent bg-transparent text-fg-2 shadow-none'
                }`}
              >
                <Layers size={15} strokeWidth={1.5} />
                <span>Obsidian Dark</span>
              </button>

              <button
                type="button"
                role="radio"
                aria-checked={activeStyle === 'liquid-glass'}
                onClick={(e) => {
                  bouncePress(e.currentTarget);
                  ThemeEngine.setMaterialStyle('liquid-glass');
                }}
                className={`neu-btn h-9 gap-2 text-xs ${
                  activeStyle === 'liquid-glass'
                    ? 'neu-btn--active text-fg'
                    : 'border-transparent bg-transparent text-fg-2 shadow-none'
                }`}
              >
                <Sparkles size={15} strokeWidth={1.5} />
                <span>Apple Liquid Glass</span>
              </button>
            </div>
          </div>

          {/* Curated Dual-Tone & Multicolored Prismatic Presets */}
          <div className="space-y-2">
            <span className="block text-xs font-medium text-fg-2">
              Dual-colored & prismatic aurora presets
            </span>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {featuredPresets.map(renderPresetCard)}
            </div>
          </div>

          {/* Classic Studio Monochrome Presets */}
          <div className="space-y-2">
            <span className="block text-xs font-medium text-fg-2">Classic studio palettes</span>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {classicPresets.map(renderPresetCard)}
            </div>
          </div>

          {/* Custom Dual-Color Token Pickers */}
          <div className="neu-inset shadow-neu-inset space-y-3 p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-fg">Custom dual-color tokens</span>
              <span
                className={`font-mono text-[11px] tabular-nums ${
                  fgContrast >= 4.5 ? 'text-accent-whatsapp' : 'text-accent-instagram-2'
                }`}
              >
                Text contrast {fgContrast.toFixed(1)}:1 {fgContrast >= 4.5 ? '(WCAG AA)' : '(Low)'}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <label className="space-y-1.5 text-xs text-fg-2">
                <span className="block truncate">Base surface</span>
                <div className="neu-inset flex h-10 items-center gap-2 px-2.5">
                  <input
                    type="color"
                    aria-label="Base surface color"
                    value={active.obsidian}
                    onChange={(e) => updateCustomColor({ obsidian: e.target.value })}
                    className="h-6 w-7 cursor-pointer rounded border-0 bg-transparent p-0"
                  />
                  <span className="font-mono text-[11px] text-fg-3">{active.obsidian}</span>
                </div>
              </label>

              <label className="space-y-1.5 text-xs text-fg-2">
                <span className="block truncate">Glass tint</span>
                <div className="neu-inset flex h-10 items-center gap-2 px-2.5">
                  <input
                    type="color"
                    aria-label="Glass panel tint"
                    value={active.surfaceTint}
                    onChange={(e) => updateCustomColor({ surfaceTint: e.target.value })}
                    className="h-6 w-7 cursor-pointer rounded border-0 bg-transparent p-0"
                  />
                  <span className="font-mono text-[11px] text-fg-3">{active.surfaceTint}</span>
                </div>
              </label>

              <label className="space-y-1.5 text-xs text-fg-2">
                <span className="block truncate">Primary accent</span>
                <div className="neu-inset flex h-10 items-center gap-2 px-2.5">
                  <input
                    type="color"
                    aria-label="Primary accent color"
                    value={active.accent}
                    onChange={(e) => updateCustomColor({ accent: e.target.value })}
                    className="h-6 w-7 cursor-pointer rounded border-0 bg-transparent p-0"
                  />
                  <span className="font-mono text-[11px] text-fg-3">{active.accent}</span>
                </div>
              </label>

              <label className="space-y-1.5 text-xs text-fg-2">
                <span className="block truncate">Secondary glow</span>
                <div className="neu-inset flex h-10 items-center gap-2 px-2.5">
                  <input
                    type="color"
                    aria-label="Secondary accent color"
                    value={activeSecondary}
                    onChange={(e) => updateCustomColor({ secondaryAccent: e.target.value })}
                    className="h-6 w-7 cursor-pointer rounded border-0 bg-transparent p-0"
                  />
                  <span className="font-mono text-[11px] text-fg-3">{activeSecondary}</span>
                </div>
              </label>
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-hairline pt-4">
          <button
            type="button"
            onClick={(e) => {
              bouncePress(e.currentTarget);
              ThemeEngine.reset();
            }}
            className="neu-btn h-9 px-3.5 text-xs"
          >
            <RotateCcw {...iconProps} />
            <span>Reset default</span>
          </button>

          <button
            type="button"
            onClick={(e) => {
              bouncePress(e.currentTarget);
              onClose();
            }}
            className="neu-btn neu-btn--primary h-9 px-5 text-xs"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
