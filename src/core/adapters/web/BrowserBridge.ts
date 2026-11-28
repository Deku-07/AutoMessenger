import type { PlatformType, SendResult, WebSessionRecord } from '../../../types';
import { makeReceipt, sendFailure } from '../real/shared.ts';
import { REPLIED_SENTINEL } from './domScripts.ts';

const WEB_SESSIONS_KEY = 'auto_messenger_web_sessions_v1';

export const PLATFORM_WEB_PORTALS: Record<PlatformType, string> = {
  whatsapp: 'https://web.whatsapp.com',
  instagram: 'https://www.instagram.com/accounts/login/',
  facebook: 'https://www.messenger.com/login/',
  tiktok: 'https://www.tiktok.com/login',
  x: 'https://x.com/i/flow/login',
  gmail: 'https://mail.google.com',
  youtube: 'https://www.youtube.com',
};

export interface BridgeToast {
  id: string;
  platform: PlatformType;
  recipient: string;
  deepLinkUrl: string;
  copiedToClipboard: boolean;
  createdAt: number;
}

interface TauriInternals {
  invoke: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
}

export const getTauriBridge = (): TauriInternals | null => {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    __TAURI_INTERNALS__?: { invoke?: TauriInternals['invoke'] };
    __TAURI__?: {
      core?: { invoke?: TauriInternals['invoke'] };
      invoke?: TauriInternals['invoke'];
    };
  };
  if (typeof win.__TAURI__?.core?.invoke === 'function') {
    return { invoke: win.__TAURI__.core.invoke.bind(win.__TAURI__.core) };
  }
  if (typeof win.__TAURI_INTERNALS__?.invoke === 'function') {
    return { invoke: win.__TAURI_INTERNALS__.invoke.bind(win.__TAURI_INTERNALS__) };
  }
  if (typeof win.__TAURI__?.invoke === 'function') {
    return { invoke: win.__TAURI__.invoke.bind(win.__TAURI__) };
  }
  return null;
};

export const isTauriDesktop = (): boolean => getTauriBridge() !== null;

const defaultSessions = (): Record<PlatformType, WebSessionRecord> => ({
  whatsapp: { connected: false, handle: 'WhatsApp Web' },
  instagram: { connected: false, handle: 'Instagram Direct' },
  facebook: { connected: false, handle: 'Messenger Web' },
  tiktok: { connected: false, handle: 'TikTok Messages' },
  x: { connected: false, handle: 'X Messages' },
  gmail: { connected: false, handle: 'Gmail Web' },
  youtube: { connected: false, handle: 'YouTube Web' },
});

function loadSessions(): Record<PlatformType, WebSessionRecord> {
  if (typeof localStorage === 'undefined') return defaultSessions();
  const raw = localStorage.getItem(WEB_SESSIONS_KEY);
  if (!raw) return defaultSessions();
  try {
    const parsed = JSON.parse(raw) as Partial<Record<PlatformType, WebSessionRecord>>;
    return { ...defaultSessions(), ...parsed };
  } catch {
    return defaultSessions();
  }
}

let sessionStore: Record<PlatformType, WebSessionRecord> = loadSessions();
let toasts: BridgeToast[] = [];
const sessionListeners = new Set<() => void>();
const toastListeners = new Set<() => void>();

function persistSessions() {
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(WEB_SESSIONS_KEY, JSON.stringify(sessionStore));
  }
  sessionListeners.forEach((fn) => fn());
}

/** Builds official click-to-chat / web deep-link URLs for zero-API browser fallback. */
export function buildDeepLinkUrl(
  platform: PlatformType,
  recipient: string,
  message: string,
  subject?: string,
): string {
  const clean = recipient.trim();
  const encodedText = encodeURIComponent(message);

  switch (platform) {
    case 'whatsapp': {
      const digits = clean.replace(/[^\d]/g, '');
      return `https://wa.me/${digits}?text=${encodedText}`;
    }
    case 'instagram': {
      const handle = clean.replace(/^@/, '');
      // If handle is a placeholder or empty, open direct inbox; otherwise open recipient profile or inbox
      return handle && handle !== 'studio_test'
        ? `https://www.instagram.com/${encodeURIComponent(handle)}/`
        : 'https://www.instagram.com/direct/inbox/';
    }
    case 'facebook': {
      const target = clean.replace(/^@/, '');
      // Stay on messenger.com so cookies and session state from web login are preserved
      return target && target !== 'messenger.test'
        ? `https://www.messenger.com/t/${encodeURIComponent(target)}`
        : 'https://www.messenger.com';
    }
    case 'x': {
      const handle = clean.replace(/^@/, '');
      return `https://x.com/messages/compose?recipient_id=${encodeURIComponent(handle)}&text=${encodedText}`;
    }
    case 'tiktok': {
      const handle = clean.replace(/^@/, '');
      return `https://www.tiktok.com/@${encodeURIComponent(handle)}`;
    }
    case 'gmail': {
      return `https://mail.google.com/mail/u/0/?view=cm&fs=1&to=${encodeURIComponent(clean)}&su=${encodeURIComponent(subject ?? '')}&body=${encodedText}`;
    }
    case 'youtube': {
      if (/^https?:\/\//i.test(clean)) return clean;
      return `https://www.youtube.com/watch?v=${encodeURIComponent(clean)}`;
    }
  }
}

export const WebSessionStore = {
  getAll: (): Record<PlatformType, WebSessionRecord> => sessionStore,

  get: (platform: PlatformType): WebSessionRecord => sessionStore[platform],

  setSession(platform: PlatformType, record: WebSessionRecord): void {
    sessionStore = { ...sessionStore, [platform]: record };
    persistSessions();
  },

  reset(): void {
    sessionStore = defaultSessions();
    persistSessions();
  },

  subscribe(fn: () => void): () => void {
    sessionListeners.add(fn);
    return () => void sessionListeners.delete(fn);
  },

  async openLoginWindow(platform: PlatformType, handleHint?: string): Promise<WebSessionRecord> {
    const tauri = getTauriBridge();
    if (tauri) {
      await tauri.invoke('open_platform_login', { platform });
    } else if (typeof window !== 'undefined') {
      window.open(
        PLATFORM_WEB_PORTALS[platform],
        `automsg_session_${platform}`,
        'noopener,noreferrer,width=1040,height=740',
      );
    }
    const next: WebSessionRecord = {
      connected: true,
      handle: handleHint?.trim() || `${sessionStore[platform].handle} (Logged in)`,
      connectedAt: Date.now(),
    };
    WebSessionStore.setSession(platform, next);
    return next;
  },

  async refreshStatus(platform: PlatformType): Promise<boolean> {
    const tauri = getTauriBridge();
    if (tauri) {
      try {
        const ok = await tauri.invoke<boolean>('check_session_status', { platform });
        WebSessionStore.setSession(platform, {
          ...sessionStore[platform],
          connected: Boolean(ok),
        });
        return Boolean(ok);
      } catch {
        return sessionStore[platform].connected;
      }
    }
    return sessionStore[platform].connected;
  },

  async closeLoginWindow(platform: PlatformType): Promise<boolean> {
    return BrowserBridge.closeSessionWindow(platform);
  },
};

export const BrowserBridge = {
  getToasts: (): BridgeToast[] => toasts,

  async openExternalUrl(url: string): Promise<void> {
    const tauri = getTauriBridge();
    if (tauri) {
      try {
        await tauri.invoke('open_external_browser', { url });
        return;
      } catch {
        // fall through to window.open
      }
    }
    if (typeof window !== 'undefined' && typeof window.open === 'function') {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
  },

  async closeSessionWindow(platform: PlatformType): Promise<boolean> {
    const tauri = getTauriBridge();
    if (tauri) {
      try {
        return await tauri.invoke<boolean>('close_platform_session', { platform });
      } catch {
        return false;
      }
    }
    return false;
  },

  dismissToast(id: string): void {
    toasts = toasts.filter((t) => t.id !== id);
    toastListeners.forEach((fn) => fn());
  },

  clearToasts(): void {
    toasts = [];
    toastListeners.forEach((fn) => fn());
  },

  subscribeToasts(fn: () => void): () => void {
    toastListeners.add(fn);
    return () => void toastListeners.delete(fn);
  },

  /**
   * Dispatches via native Tauri multi-webview DOM automation when inside the desktop app,
   * or falls back to Clipboard + Deep-Link helper with visual toast in browser/PWA mode.
   */
  async dispatchEmbeddedOrFallback(opts: {
    platform: PlatformType;
    recipient: string;
    subject?: string;
    message: string;
    targetUrl: string;
    domScript: string;
    receiptPrefix: string;
    forceDeepLink?: boolean;
  }): Promise<SendResult> {
    if (!opts.message.trim()) return sendFailure('Message is empty');

    const tauri = getTauriBridge();
    if (tauri && !opts.forceDeepLink) {
      try {
        const receiptId = await tauri.invoke<string>('dispatch_dom_message', {
          platform: opts.platform,
          recipient: opts.recipient.trim(),
          message: opts.message,
          targetUrl: opts.targetUrl,
          script: opts.domScript,
        });
        if (receiptId === REPLIED_SENTINEL) {
          return {
            success: true,
            replied: true,
            messageId: 'replied_in_chat',
            timestamp: Date.now(),
            tag: '[REPLIED_IN_CHAT]',
          };
        }
        return {
          success: true,
          messageId: receiptId || makeReceipt(opts.receiptPrefix),
          timestamp: Date.now(),
          tag: '[EMBEDDED_WEB]',
        };
      } catch (err) {
        return sendFailure(err instanceof Error ? err.message : String(err));
      }
    }

    // PWA / Pure Web Browser Fallback: Clipboard + Deep-Link helper
    const deepLinkUrl = buildDeepLinkUrl(opts.platform, opts.recipient, opts.message, opts.subject);
    let copied = false;

    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(opts.message);
        copied = true;
      } catch {
        copied = false;
      }
    }

    if (typeof window !== 'undefined' && typeof window.open === 'function') {
      try {
        window.open(deepLinkUrl, '_blank', 'noopener,noreferrer');
      } catch {
        /* popup blocked; user can click toast link */
      }
    }

    const toast: BridgeToast = {
      id: crypto.randomUUID(),
      platform: opts.platform,
      recipient: opts.recipient.trim(),
      deepLinkUrl,
      copiedToClipboard: copied,
      createdAt: Date.now(),
    };
    toasts = [toast, ...toasts].slice(0, 4);
    toastListeners.forEach((fn) => fn());

    return {
      success: true,
      messageId: makeReceipt(opts.receiptPrefix),
      timestamp: Date.now(),
      simulated: !tauri,
      tag: opts.forceDeepLink ? '[DEEP_LINK]' : '[WEB_BRIDGE]',
    };
  },
};
