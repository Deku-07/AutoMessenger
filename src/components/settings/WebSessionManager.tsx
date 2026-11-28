import { Check, ExternalLink, Globe, LogIn, RotateCcw, Send, Sparkles, X } from 'lucide-react';
import { useEffect, useState, useSyncExternalStore } from 'react';
import {
  EmbeddedWebAdapterRegistry,
  PLATFORMS,
  getEngineMode,
  isDemoMode,
  setDemoMode,
  setEngineMode,
} from '../../core/adapters/PlatformAdapters';
import {
  BrowserBridge,
  PLATFORM_WEB_PORTALS,
  WebSessionStore,
  isTauriDesktop,
} from '../../core/adapters/web/BrowserBridge';
import { useGSAPAnimation } from '../../core/hooks/useGSAPAnimation';
import type { PlatformType } from '../../types';

interface WebSessionManagerProps {
  onClose?: () => void;
  embedded?: boolean;
}

const iconProps = { size: 15, strokeWidth: 1.5 };

const PLATFORM_LABELS: Record<PlatformType, string> = {
  whatsapp: 'WhatsApp Web',
  instagram: 'Instagram Direct',
  facebook: 'Facebook Messenger',
  tiktok: 'TikTok Messages',
  x: 'X Messages',
  gmail: 'Gmail',
  youtube: 'YouTube',
};

const QUICK_TEST_TARGETS: Record<PlatformType, string> = {
  whatsapp: '+14155550123',
  instagram: '@studio_test',
  facebook: 'messenger.test',
  tiktok: '@creator_test',
  x: '@handle_test',
  gmail: 'contact@example.com',
  youtube: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
};

export function WebSessionManager({ onClose, embedded = false }: WebSessionManagerProps) {
  const sessions = useSyncExternalStore(WebSessionStore.subscribe, WebSessionStore.getAll);
  const desktopRuntime = isTauriDesktop();

  const [handles, setHandles] = useState<Record<PlatformType, string>>(() => ({
    whatsapp: sessions.whatsapp.connected ? sessions.whatsapp.handle : '',
    instagram: sessions.instagram.connected ? sessions.instagram.handle : '',
    facebook: sessions.facebook.connected ? sessions.facebook.handle : '',
    tiktok: sessions.tiktok.connected ? sessions.tiktok.handle : '',
    x: sessions.x.connected ? sessions.x.handle : '',
    gmail: sessions.gmail.connected ? sessions.gmail.handle : '',
    youtube: sessions.youtube.connected ? sessions.youtube.handle : '',
  }));
  const [testRecipients, setTestRecipients] = useState<Record<PlatformType, string>>(() => ({
    whatsapp: '',
    instagram: '',
    facebook: '',
    tiktok: '',
    x: '',
    gmail: '',
    youtube: '',
  }));
  const [busyPlatform, setBusyPlatform] = useState<PlatformType | null>(null);
  const [testNotice, setTestNotice] = useState<Partial<Record<PlatformType, string>>>({});

  const { scopeRef, bouncePress } = useGSAPAnimation<HTMLDivElement>((tl, scope) => {
    if (embedded) return;
    const card = scope.querySelector('.js-websession-modal');
    if (card) {
      tl.fromTo(card, { autoAlpha: 0, y: 16, scale: 0.98 }, { autoAlpha: 1, y: 0, scale: 1, duration: 0.24 });
    }
  });

  useEffect(() => {
    if (embedded || !onClose) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [embedded, onClose]);

  const handleOpenLogin = async (platform: PlatformType) => {
    setBusyPlatform(platform);
    try {
      if (isDemoMode()) setDemoMode(false);
      if (getEngineMode() !== 'EMBEDDED_WEB') setEngineMode('EMBEDDED_WEB');
      const hint = handles[platform]?.trim();
      const updated = await WebSessionStore.openLoginWindow(platform, hint || undefined);
      setHandles((prev) => ({ ...prev, [platform]: updated.handle }));
      setTestNotice((prev) => ({
        ...prev,
        [platform]: desktopRuntime
          ? 'Persistent WebView opened · session cookies saved in %LOCALAPPDATA%'
          : `Opened ${new URL(PLATFORM_WEB_PORTALS[platform]).host} · session marked active`,
      }));
    } catch (err) {
      setTestNotice((prev) => ({
        ...prev,
        [platform]: `Unable to open session window: ${err instanceof Error ? err.message : String(err)}`,
      }));
    } finally {
      setBusyPlatform(null);
    }
  };

  const handleQuickDispatch = async (platform: PlatformType) => {
    setBusyPlatform(platform);
    try {
      if (isDemoMode()) setDemoMode(false);
      if (getEngineMode() !== 'EMBEDDED_WEB') setEngineMode('EMBEDDED_WEB');
      const target = testRecipients[platform]?.trim() || QUICK_TEST_TARGETS[platform];
      const res = await EmbeddedWebAdapterRegistry[platform].sendMessage(
        target,
        'Quick session verification from Auto Messenger',
      );
      setTestNotice((prev) => ({
        ...prev,
        [platform]: res.success
          ? `Dispatched to ${target} (${res.tag ?? 'OK'}) · ${res.messageId ?? 'verified'}`
          : `Failed: ${res.error ?? 'Unknown error'}`,
      }));
    } finally {
      setBusyPlatform(null);
    }
  };

  const handleDisconnect = (platform: PlatformType) => {
    WebSessionStore.setSession(platform, {
      connected: false,
      handle: PLATFORM_LABELS[platform],
    });
    setHandles((prev) => ({ ...prev, [platform]: '' }));
    setTestNotice((prev) => ({ ...prev, [platform]: 'Session cleared' }));
  };

  const handleCloseLoginWindow = async (platform: PlatformType) => {
    try {
      const closed = await WebSessionStore.closeLoginWindow(platform);
      setTestNotice((prev) => ({
        ...prev,
        [platform]: closed ? 'Session window closed cleanly' : 'No active window open for this platform',
      }));
    } catch (err) {
      setTestNotice((prev) => ({
        ...prev,
        [platform]: `Close error: ${err instanceof Error ? err.message : String(err)}`,
      }));
    }
  };

  const connectedCount = PLATFORMS.filter((p) => sessions[p].connected).length;

  const content = (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            <Globe {...iconProps} className="text-fg-2" />
            <h3 className="text-sm font-medium text-fg">
              Embedded personal web sessions ({connectedCount}/{PLATFORMS.length} active)
            </h3>
          </div>
          <p className="text-xs text-fg-2">
            Sign into your personal accounts once — sessions persist locally with zero developer API keys.
          </p>
        </div>

        {!embedded && onClose && (
          <button
            type="button"
            aria-label="Close web session manager"
            onClick={(e) => {
              bouncePress(e.currentTarget);
              onClose();
            }}
            className="neu-btn h-8 w-8 shrink-0 px-0"
          >
            <X {...iconProps} />
          </button>
        )}
      </div>

      {desktopRuntime ? (
        <div className="neu-inset shadow-neu-inset flex flex-wrap items-center justify-between gap-2.5 px-3.5 py-2.5 text-xs text-fg-2">
          <div className="flex items-center gap-2">
            <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
            <span className="font-medium text-fg">Desktop Engine Active</span>
            <span className="text-fg-3">· 100% hands-free background automation enabled</span>
          </div>
          <span className="font-mono text-[11px] text-fg-3">Tauri Native Bridge</span>
        </div>
      ) : (
        <div className="neu-inset shadow-neu-inset flex items-start gap-2.5 px-3.5 py-2.5 text-xs text-fg-2">
          <Sparkles {...iconProps} className="mt-0.5 shrink-0 text-fg-3" />
          <span>
            Browser/PWA mode uses Clipboard + Click-to-Chat links when a schedule fires.{' '}
            <strong className="font-medium text-fg">
              To enable 100% hands-free background sending without clicking Send, run the desktop app.
            </strong>
          </span>
        </div>
      )}

      <div className="space-y-2.5">
        {PLATFORMS.map((p) => {
          const sess = sessions[p];
          const isBusy = busyPlatform === p;
          const notice = testNotice[p];

          return (
            <div
              key={p}
              className={`neu-inset shadow-neu-inset platform-${p} space-y-2.5 p-3.5`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="platform-dot" />
                  <span className="text-xs font-medium text-fg">{PLATFORM_LABELS[p]}</span>
                  <button
                    type="button"
                    onClick={(e) => {
                      bouncePress(e.currentTarget);
                      void BrowserBridge.openExternalUrl(PLATFORM_WEB_PORTALS[p]);
                    }}
                    className="inline-flex items-center gap-1 font-mono text-[11px] text-fg-3 transition-colors hover:text-fg"
                    title={`Open ${PLATFORM_LABELS[p]} in default browser (Chrome/Brave/Edge)`}
                    aria-label={`Open ${PLATFORM_LABELS[p]} in default browser`}
                  >
                    <span>({new URL(PLATFORM_WEB_PORTALS[p]).host})</span>
                    <ExternalLink size={12} strokeWidth={1.5} />
                  </button>
                </div>

                <span className="flex items-center gap-1.5 font-mono text-[11px]">
                  <span
                    className={`h-2 w-2 rounded-full ${
                      sess.connected ? 'bg-accent-whatsapp' : 'bg-fg-3'
                    }`}
                  />
                  <span className={sess.connected ? 'text-fg' : 'text-fg-3'}>
                    {sess.connected ? 'Active session: Logged in' : 'Not connected: Click to log in'}
                  </span>
                </span>
              </div>

              <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto_auto] sm:items-center">
                <input
                  type="text"
                  value={handles[p]}
                  onChange={(e) => setHandles((prev) => ({ ...prev, [p]: e.target.value }))}
                  placeholder={`My account (e.g. ${sess.handle || '@my_handle'})`}
                  aria-label={`${PLATFORM_LABELS[p]} account label`}
                  className="h-8 rounded-lg border border-hairline bg-obsidian/55 px-2.5 font-mono text-xs text-fg outline-none placeholder:text-fg-3"
                />

                <input
                  type="text"
                  value={testRecipients[p]}
                  onChange={(e) => setTestRecipients((prev) => ({ ...prev, [p]: e.target.value }))}
                  placeholder={
                    p === 'whatsapp'
                      ? 'Recipient phone (e.g. +14155550123)'
                      : `Send to (default: ${QUICK_TEST_TARGETS[p]})`
                  }
                  aria-label={`${PLATFORM_LABELS[p]} test recipient`}
                  className="h-8 rounded-lg border border-hairline bg-obsidian/55 px-2.5 font-mono text-xs text-fg outline-none placeholder:text-fg-3"
                />

                <div className="flex flex-wrap items-center gap-1.5 sm:col-span-2 sm:justify-end">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={(e) => {
                      bouncePress(e.currentTarget);
                      void handleOpenLogin(p);
                    }}
                    className={`neu-btn h-8 gap-1.5 px-3 text-xs ${
                      sess.connected ? '' : 'neu-btn--primary'
                    }`}
                  >
                    {sess.connected ? <Check {...iconProps} /> : <LogIn {...iconProps} />}
                    <span>{sess.connected ? 'Re-open web login' : 'Open web login'}</span>
                  </button>

                  {desktopRuntime && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={(e) => {
                        bouncePress(e.currentTarget);
                        void handleCloseLoginWindow(p);
                      }}
                      className="neu-btn h-8 px-2 text-xs text-fg-3"
                      title="Close active session window"
                    >
                      <span>Close window</span>
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={(e) => {
                      bouncePress(e.currentTarget);
                      void handleQuickDispatch(p);
                    }}
                    className="neu-btn h-8 gap-1.5 px-3 text-xs"
                    title={`Send test dispatch to ${QUICK_TEST_TARGETS[p]}`}
                  >
                    {desktopRuntime ? <Send {...iconProps} /> : <ExternalLink {...iconProps} />}
                    <span>Test quick dispatch</span>
                  </button>

                  {sess.connected && (
                    <button
                      type="button"
                      onClick={(e) => {
                        bouncePress(e.currentTarget);
                        handleDisconnect(p);
                      }}
                      className="neu-btn h-8 px-2 text-xs text-fg-3"
                      title="Clear saved session flag"
                      aria-label={`Disconnect ${PLATFORM_LABELS[p]}`}
                    >
                      <RotateCcw size={13} strokeWidth={1.5} />
                    </button>
                  )}
                </div>
              </div>

              {notice && <p className="font-mono text-[11px] text-fg-2">{notice}</p>}
            </div>
          );
        })}
      </div>
    </div>
  );

  if (embedded) {
    return (
      <div ref={scopeRef} className="neu-inset shadow-neu-inset p-4">
        {content}
      </div>
    );
  }

  return (
    <div
      ref={scopeRef}
      role="dialog"
      aria-modal="true"
      aria-label="Embedded web session manager"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget && onClose) onClose();
      }}
    >
      <div className="js-websession-modal glass-neu-panel bg-glass shadow-neu max-h-[90vh] w-full max-w-2xl overflow-y-auto p-5 sm:p-6">
        {content}
      </div>
    </div>
  );
}
