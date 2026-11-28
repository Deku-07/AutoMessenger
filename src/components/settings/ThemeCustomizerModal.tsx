import { Check, RotateCcw, X } from 'lucide-react';
import { useEffect, useSyncExternalStore } from 'react';
import { useGSAPAnimation } from '../../core/hooks/useGSAPAnimation';
import {
  PRESET_THEMES,
  ThemeEngine,
  contrastRatio,
  type ThemePalette,
} from '../../core/theme/ThemeEngine';

interface ThemeCustomizerModalProps {
  onClose: () => void;
}

const iconProps = { size: 16, strokeWidth: 1.5 };

export function ThemeCustomizerModal({ onClose }: ThemeCustomizerModalProps) {
  const active = useSyncExternalStore(ThemeEngine.subscribe, ThemeEngine.getTheme);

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

  const updateCustomColor = (patch: Partial<Pick<ThemePalette, 'obsidian' | 'surfaceTint' | 'accent'>>) => {
    ThemeEngine.setTheme(
      {
        id: 'custom',
        name: 'Custom palette',
        description: 'Custom surface & accent',
        obsidian: patch.obsidian ?? active.obsidian,
        surfaceTint: patch.surfaceTint ?? active.surfaceTint,
        accent: patch.accent ?? active.accent,
      },
      false,
    );
  };

  const fgContrast = contrastRatio('#e6e9ef', active.obsidian);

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
      <div className="js-theme-panel glass-neu-panel bg-glass shadow-neu flex max-h-[90dvh] w-full max-w-xl flex-col justify-between overflow-y-auto p-5 sm:p-6">
        <div className="flex items-start justify-between gap-4 border-b border-hairline pb-4">
          <div className="space-y-0.5">
            <h2 className="text-base font-medium text-fg">Themes and colors</h2>
            <p className="text-xs text-fg-2">
              Choose a studio preset or tune custom surface and accent tokens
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
          {/* Preset Palettes */}
          <div className="space-y-2">
            <span className="block text-xs font-medium text-fg-2">Preset palettes</span>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {PRESET_THEMES.map((preset) => {
                const selected = active.id === preset.id;
                const ratio = contrastRatio('#e6e9ef', preset.obsidian).toFixed(1);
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
                      <span className="flex items-center gap-2.5">
                        <span
                          className="flex h-6 w-6 items-center justify-center rounded-md border border-white/15"
                          style={{ background: `linear-gradient(135deg, ${preset.surfaceTint}, ${preset.obsidian})` }}
                        >
                          <span
                            className="h-2.5 w-2.5 rounded-full"
                            style={{ backgroundColor: preset.accent }}
                          />
                        </span>
                        <span className="text-xs font-medium text-fg">{preset.name}</span>
                      </span>
                      {selected ? (
                        <Check size={14} strokeWidth={1.7} className="text-fg" />
                      ) : (
                        <span className="font-mono text-[10px] tabular-nums text-fg-3">{ratio}:1</span>
                      )}
                    </div>
                    <span className="text-[11px] font-normal text-fg-3">{preset.description}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Custom Color Pickers */}
          <div className="neu-inset shadow-neu-inset space-y-3 p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-fg">Custom color tokens</span>
              <span
                className={`font-mono text-[11px] tabular-nums ${
                  fgContrast >= 4.5 ? 'text-accent-whatsapp' : 'text-accent-instagram-2'
                }`}
              >
                Text contrast {fgContrast.toFixed(1)}:1 {fgContrast >= 4.5 ? '(WCAG AA)' : '(Low)'}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-3">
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
                <span className="block truncate">Theme accent</span>
                <div className="neu-inset flex h-10 items-center gap-2 px-2.5">
                  <input
                    type="color"
                    aria-label="Theme accent color"
                    value={active.accent}
                    onChange={(e) => updateCustomColor({ accent: e.target.value })}
                    className="h-6 w-7 cursor-pointer rounded border-0 bg-transparent p-0"
                  />
                  <span className="font-mono text-[11px] text-fg-3">{active.accent}</span>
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
