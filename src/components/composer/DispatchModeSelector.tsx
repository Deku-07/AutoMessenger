import { ExternalLink, Globe, KeyRound } from 'lucide-react';
import { useSyncExternalStore } from 'react';
import {
  getEngineMode,
  isDemoMode,
  setDemoMode,
  setEngineMode,
  subscribeDemoMode,
} from '../../core/adapters/PlatformAdapters';
import { useGSAPAnimation } from '../../core/hooks/useGSAPAnimation';
import type { DispatchEngineMode } from '../../types';

const iconProps = { size: 15, strokeWidth: 1.5 };

const MODES: {
  id: DispatchEngineMode;
  label: string;
  badge?: string;
  description: string;
  Icon: typeof Globe;
}[] = [
  {
    id: 'EMBEDDED_WEB',
    label: 'Embedded Web',
    badge: 'Default',
    description: 'Personal account WebView session · zero API keys required',
    Icon: Globe,
  },
  {
    id: 'DEEP_LINK',
    label: 'Deep Link',
    description: 'Click-to-chat URL + clipboard helper in your browser',
    Icon: ExternalLink,
  },
  {
    id: 'DEVELOPER_API',
    label: 'Developer API',
    description: 'Official Meta Graph, TikTok Business & X v2 tokens',
    Icon: KeyRound,
  },
];

export function DispatchModeSelector() {
  const { scopeRef, bouncePress } = useGSAPAnimation<HTMLDivElement>();
  const engineMode = useSyncExternalStore(subscribeDemoMode, getEngineMode);
  const demoMode = useSyncExternalStore(subscribeDemoMode, isDemoMode);

  const activeMeta = MODES.find((m) => m.id === engineMode) ?? MODES[0]!;

  return (
    <div ref={scopeRef} className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-fg-2">Dispatch engine</span>
        <span className="font-mono text-[11px] text-fg-3">
          {demoMode ? 'Demo override active' : activeMeta.id === 'EMBEDDED_WEB' ? 'Zero-API personal' : activeMeta.label}
        </span>
      </div>

      <div
        role="radiogroup"
        aria-label="Dispatch engine mode"
        className="neu-inset shadow-neu-inset grid grid-cols-3 gap-1.5 p-1.5"
      >
        {MODES.map(({ id, label, badge, Icon }) => {
          const active = !demoMode && engineMode === id;
          return (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={(e) => {
                bouncePress(e.currentTarget);
                if (isDemoMode()) setDemoMode(false);
                setEngineMode(id);
              }}
              className={`neu-btn h-9 gap-1.5 px-2.5 text-xs ${
                active ? 'neu-btn--active text-fg' : 'border-transparent bg-transparent text-fg-2 shadow-none'
              }`}
            >
              <Icon {...iconProps} className="shrink-0" />
              <span className="truncate font-medium">{label}</span>
              {badge && (
                <span className="hidden rounded bg-white/6 px-1 py-0.5 font-mono text-[10px] text-fg-3 xl:inline">
                  {badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <p className="text-[11px] text-fg-3">{activeMeta.description}</p>
    </div>
  );
}
