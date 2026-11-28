import { ExternalLink, Globe, LogIn, Mail, RefreshCw, Users, Video } from 'lucide-react';
import { useSyncExternalStore } from 'react';
import {
  AdapterRegistry,
  PLATFORMS,
  getEngineMode,
  subscribeDemoMode,
} from '../../core/adapters/PlatformAdapters';
import { WebSessionStore } from '../../core/adapters/web/BrowserBridge';
import { useGSAPAnimation } from '../../core/hooks/useGSAPAnimation';
import { VaultStorage } from '../../core/security/VaultStorage';
import { ROTATE_ALL_ACCOUNTS, type PlatformType } from '../../types';

interface PlatformSelectorProps {
  value: PlatformType;
  accountId: string;
  onChange: (platform: PlatformType) => void;
  onAccountChange: (accountId: string) => void;
  onOpenVault: () => void;
  onOpenWebSessions?: () => void;
  demoMode: boolean;
}

const iconProps = { size: 16, strokeWidth: 1.5 };

export function PlatformSelector({
  value,
  accountId,
  onChange,
  onAccountChange,
  onOpenVault,
  onOpenWebSessions,
  demoMode,
}: PlatformSelectorProps) {
  const { scopeRef, bouncePress } = useGSAPAnimation<HTMLDivElement>();
  const vault = useSyncExternalStore(VaultStorage.subscribe, VaultStorage.getAll);
  const engineMode = useSyncExternalStore(subscribeDemoMode, getEngineMode);
  const webSessions = useSyncExternalStore(WebSessionStore.subscribe, WebSessionStore.getAll);

  const accounts = vault[value];
  const current = AdapterRegistry[value];
  const conn = current.getConnectionState(accountId || undefined);
  const activeWebSession = webSessions[value];

  const selectedValue =
    accountId === ROTATE_ALL_ACCOUNTS
      ? ROTATE_ALL_ACCOUNTS
      : (accounts.find((a) => a.id === accountId)?.id ??
        accounts.find((a) => a.isDefault)?.id ??
        accounts[0]?.id ??
        '');

  return (
    <div ref={scopeRef} className="space-y-3" data-demo={demoMode ? '1' : '0'}>
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-fg-2">Platform</span>
          <span className="flex items-center gap-1.5 font-mono text-xs text-fg-3">
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                demoMode
                  ? 'bg-accent-instagram-2'
                  : engineMode === 'EMBEDDED_WEB'
                    ? activeWebSession.connected
                      ? 'bg-accent-whatsapp'
                      : 'bg-fg-3'
                    : conn.connected
                      ? 'bg-accent-whatsapp'
                      : 'bg-accent-tiktok-2'
              }`}
            />
            {demoMode
              ? 'Simulated'
              : engineMode === 'EMBEDDED_WEB'
                ? 'Embedded Web'
                : engineMode === 'DEEP_LINK'
                  ? 'Deep Link'
                  : conn.mode === 'SIMULATED'
                    ? 'Simulated'
                    : 'Live API'}{' '}
            · {conn.handle}
          </span>
        </div>

        <div role="radiogroup" aria-label="Target platform" className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {PLATFORMS.map((p) => {
            const adapter = AdapterRegistry[p];
            const active = p === value;
            return (
              <button
                key={p}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={(e) => {
                  bouncePress(e.currentTarget);
                  onChange(p);
                }}
                className={`neu-btn platform-${p} h-9 justify-start gap-2 px-3 ${
                  active ? 'neu-btn--active' : 'text-fg-2'
                }`}
              >
                <span className="platform-dot" />
                {p === 'gmail' && <Mail size={14} strokeWidth={1.5} className="shrink-0 text-fg-2" />}
                {p === 'youtube' && <Video size={14} strokeWidth={1.5} className="shrink-0 text-fg-2" />}
                <span className="truncate text-xs font-medium">{adapter.displayName}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Mode-Aware Sender Account / Personal Session Strip */}
      {!demoMode && engineMode === 'EMBEDDED_WEB' ? (
        <div className="neu-inset shadow-neu-inset flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
          <div className="flex items-center gap-2 text-xs">
            <Globe size={15} strokeWidth={1.5} className="shrink-0 text-fg-2" />
            <span
              className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                activeWebSession.connected ? 'bg-accent-whatsapp' : 'bg-fg-3'
              }`}
            />
            <span className={activeWebSession.connected ? 'text-fg' : 'text-fg-2'}>
              {activeWebSession.connected
                ? `Active session: ${activeWebSession.handle}`
                : 'Not connected: Click to log in'}
            </span>
          </div>

          <button
            type="button"
            onClick={(e) => {
              bouncePress(e.currentTarget);
              (onOpenWebSessions ?? onOpenVault)();
            }}
            className="neu-btn h-7 gap-1.5 px-2.5 text-xs"
          >
            <LogIn size={13} strokeWidth={1.5} />
            <span>{activeWebSession.connected ? 'Manage session' : 'Open web login'}</span>
          </button>
        </div>
      ) : !demoMode && engineMode === 'DEEP_LINK' ? (
        <div className="neu-inset shadow-neu-inset flex items-center justify-between gap-2 px-3.5 py-2.5 text-xs text-fg-2">
          <span className="flex items-center gap-2">
            <ExternalLink size={15} strokeWidth={1.5} className="shrink-0 text-fg-3" />
            <span>Opens pre-filled official chat link + copies message to clipboard</span>
          </span>
        </div>
      ) : (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="sender-account-select" className="text-xs font-medium text-fg-2">
              Sender account ({accounts.length})
            </label>
            <button
              type="button"
              onClick={(e) => {
                bouncePress(e.currentTarget);
                onOpenVault();
              }}
              className="font-mono text-xs text-fg-3 transition-colors hover:text-fg"
            >
              + Manage accounts
            </button>
          </div>

          <div className="neu-inset shadow-neu-inset flex h-10 items-center gap-2.5 px-3.5">
            {selectedValue === ROTATE_ALL_ACCOUNTS ? (
              <RefreshCw {...iconProps} className="shrink-0 text-fg-2" />
            ) : (
              <Users {...iconProps} className="shrink-0 text-fg-3" />
            )}
            <select
              id="sender-account-select"
              value={selectedValue}
              onChange={(e) => onAccountChange(e.target.value)}
              className="w-full cursor-pointer bg-obsidian/0 text-xs text-fg outline-none [&>option]:bg-obsidian [&>option]:text-fg"
            >
              {accounts.map((acc) => {
                const state = AdapterRegistry[value].getConnectionState(acc.id);
                return (
                  <option key={acc.id} value={acc.id}>
                    {acc.isDefault ? `[Default: ${acc.label}]` : `[${acc.label}]`} · {state.handle}
                  </option>
                );
              })}
              <option value={ROTATE_ALL_ACCOUNTS}>
                Round-Robin / Rotate All Accounts ({accounts.length} active)
              </option>
            </select>
          </div>
        </div>
      )}
    </div>
  );
}
