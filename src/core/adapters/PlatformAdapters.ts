import {
  ROTATE_ALL_ACCOUNTS,
  type ConnectionVerifyResult,
  type DispatchEngineMode,
  type IMessengerAdapter,
  type InboundReply,
  type PlatformType,
  type SendDispatchOptions,
  type SendResult,
} from '../../types';
import { VaultStorage } from '../security/VaultStorage.ts';
import { FacebookLiveAdapter } from './real/FacebookLiveAdapter.ts';
import { GmailLiveAdapter } from './real/GmailLiveAdapter.ts';
import { InstagramLiveAdapter } from './real/InstagramLiveAdapter.ts';
import { drainSimulatedReplies, enqueueSimulatedReply, makeReceipt, sendFailure, sleep } from './real/shared.ts';
import { TikTokLiveAdapter } from './real/TikTokLiveAdapter.ts';
import { WhatsAppLiveAdapter } from './real/WhatsAppLiveAdapter.ts';
import { XLiveAdapter } from './real/XLiveAdapter.ts';
import { YouTubeLiveAdapter } from './real/YouTubeLiveAdapter.ts';
import { BrowserBridge, WebSessionStore, buildDeepLinkUrl } from './web/BrowserBridge.ts';
import { GmailWebAdapter } from './web/GmailWebAdapter.ts';
import { InstagramWebAdapter } from './web/InstagramWebAdapter.ts';
import { MessengerWebAdapter } from './web/MessengerWebAdapter.ts';
import { TikTokWebAdapter } from './web/TikTokWebAdapter.ts';
import { WhatsAppWebAdapter } from './web/WhatsAppWebAdapter.ts';
import { XWebAdapter } from './web/XWebAdapter.ts';
import { YouTubeWebAdapter } from './web/YouTubeWebAdapter.ts';

export {
  FacebookLiveAdapter as FacebookAdapter,
  GmailLiveAdapter as GmailAdapter,
  InstagramLiveAdapter as InstagramAdapter,
  TikTokLiveAdapter as TikTokAdapter,
  WhatsAppLiveAdapter as WhatsAppAdapter,
  XLiveAdapter as XAdapter,
  YouTubeLiveAdapter as YouTubeAdapter,
  enqueueSimulatedReply,
};

const ENGINE_MODE_KEY = 'auto_messenger_engine_mode_v1';

interface MockableAdapter extends IMessengerAdapter {
  readonly receiptPrefix: string;
  readonly sandboxHandle: string;
}

/** Explicit simulated adapter used when Demo Mode is active. */
export class MockAdapter implements IMessengerAdapter {
  readonly platform: PlatformType;
  readonly displayName: string;
  readonly recipientPlaceholder: string;
  private readonly base: MockableAdapter;

  constructor(base: MockableAdapter) {
    this.base = base;
    this.platform = base.platform;
    this.displayName = base.displayName;
    this.recipientPlaceholder = base.recipientPlaceholder;
  }

  validateRecipient(recipient: string) {
    return this.base.validateRecipient(recipient);
  }

  getConnectionState(accountId?: string) {
    if (accountId === ROTATE_ALL_ACCOUNTS) {
      const count = VaultStorage.getAccounts(this.platform).length;
      return {
        connected: true,
        mode: 'SIMULATED' as const,
        status: 'MOCK_ACTIVE' as const,
        handle: `Rotate ${count} ${count === 1 ? 'account' : 'accounts'}`,
        accountLabel: 'Rotate all',
      };
    }
    const acc = VaultStorage.resolveAccount(this.platform, accountId);
    return {
      connected: true,
      mode: 'SIMULATED' as const,
      status: 'MOCK_ACTIVE' as const,
      handle: `${acc.label} · ${this.base.sandboxHandle}`,
      accountLabel: acc.label,
    };
  }

  async testConnection(accountId?: string): Promise<ConnectionVerifyResult> {
    await sleep(120);
    const acc = VaultStorage.resolveAccount(this.platform, accountId);
    return {
      status: 'MOCK_ACTIVE',
      handle: `${acc.label} · ${this.base.sandboxHandle}`,
      detail: 'Demo mode active · simulated delivery enabled',
    };
  }

  async checkInboundReplies(_tracked: string[], sinceTimestamp: number): Promise<InboundReply[]> {
    return drainSimulatedReplies(this.platform, sinceTimestamp);
  }

  async sendMessage(recipient: string, message: string, _accountId?: string): Promise<SendResult> {
    const check = this.validateRecipient(recipient);
    if (!check.valid) return sendFailure(check.hint ?? 'Invalid recipient');
    if (!message.trim()) return sendFailure('Message is empty');
    await sleep(350 + Math.random() * 250);
    return {
      success: true,
      messageId: makeReceipt(this.base.receiptPrefix),
      timestamp: Date.now(),
      simulated: true,
    };
  }
}

/** Click-to-chat / OS protocol + Clipboard adapter for `DEEP_LINK` mode. */
export class DeepLinkAdapter implements IMessengerAdapter {
  readonly platform: PlatformType;
  readonly displayName: string;
  readonly recipientPlaceholder: string;
  private readonly base: MockableAdapter;

  constructor(base: MockableAdapter) {
    this.base = base;
    this.platform = base.platform;
    this.displayName = base.displayName;
    this.recipientPlaceholder = base.recipientPlaceholder;
  }

  validateRecipient(recipient: string) {
    return this.base.validateRecipient(recipient);
  }

  getConnectionState() {
    return {
      connected: true,
      mode: 'LIVE_API' as const,
      status: 'CONNECTED' as const,
      handle: 'Click-to-chat deep link',
      accountLabel: 'Deep link',
    };
  }

  async testConnection(): Promise<ConnectionVerifyResult> {
    const sample = buildDeepLinkUrl(this.platform, this.recipientPlaceholder, 'Ping');
    return {
      status: 'CONNECTED',
      handle: new URL(sample).host,
      detail: 'Click-to-chat protocol + clipboard helper ready',
    };
  }

  async checkInboundReplies(_tracked: string[], sinceTimestamp: number): Promise<InboundReply[]> {
    return drainSimulatedReplies(this.platform, sinceTimestamp);
  }

  async sendMessage(
    recipient: string,
    message: string,
    _accountId?: string,
    opts?: SendDispatchOptions,
  ): Promise<SendResult> {
    const check = this.validateRecipient(recipient);
    if (!check.valid) return sendFailure(check.hint ?? 'Invalid recipient');
    return BrowserBridge.dispatchEmbeddedOrFallback({
      platform: this.platform,
      recipient,
      subject: opts?.subject,
      message,
      targetUrl: buildDeepLinkUrl(this.platform, recipient, message, opts?.subject),
      domScript: '',
      receiptPrefix: 'dl_',
      forceDeepLink: true,
    });
  }
}

export const EmbeddedWebAdapterRegistry = {
  whatsapp: new WhatsAppWebAdapter(),
  instagram: new InstagramWebAdapter(),
  facebook: new MessengerWebAdapter(),
  tiktok: new TikTokWebAdapter(),
  x: new XWebAdapter(),
  gmail: new GmailWebAdapter(),
  youtube: new YouTubeWebAdapter(),
} satisfies Record<PlatformType, MockableAdapter>;

export const LiveAdapterRegistry = {
  whatsapp: new WhatsAppLiveAdapter(),
  instagram: new InstagramLiveAdapter(),
  facebook: new FacebookLiveAdapter(),
  tiktok: new TikTokLiveAdapter(),
  x: new XLiveAdapter(),
  gmail: new GmailLiveAdapter(),
  youtube: new YouTubeLiveAdapter(),
} satisfies Record<PlatformType, MockableAdapter>;

export const PLATFORMS = Object.keys(LiveAdapterRegistry) as PlatformType[];

export const DeepLinkAdapterRegistry: Record<PlatformType, DeepLinkAdapter> = {
  whatsapp: new DeepLinkAdapter(LiveAdapterRegistry.whatsapp),
  instagram: new DeepLinkAdapter(LiveAdapterRegistry.instagram),
  facebook: new DeepLinkAdapter(LiveAdapterRegistry.facebook),
  tiktok: new DeepLinkAdapter(LiveAdapterRegistry.tiktok),
  x: new DeepLinkAdapter(LiveAdapterRegistry.x),
  gmail: new DeepLinkAdapter(LiveAdapterRegistry.gmail),
  youtube: new DeepLinkAdapter(LiveAdapterRegistry.youtube),
};

export const MockAdapterRegistry: Record<PlatformType, MockAdapter> = {
  whatsapp: new MockAdapter(LiveAdapterRegistry.whatsapp),
  instagram: new MockAdapter(LiveAdapterRegistry.instagram),
  facebook: new MockAdapter(LiveAdapterRegistry.facebook),
  tiktok: new MockAdapter(LiveAdapterRegistry.tiktok),
  x: new MockAdapter(LiveAdapterRegistry.x),
  gmail: new MockAdapter(LiveAdapterRegistry.gmail),
  youtube: new MockAdapter(LiveAdapterRegistry.youtube),
};

function loadInitialEngineMode(): DispatchEngineMode {
  if (typeof localStorage === 'undefined') return 'EMBEDDED_WEB';
  const saved = localStorage.getItem(ENGINE_MODE_KEY);
  if (saved === 'EMBEDDED_WEB' || saved === 'DEEP_LINK' || saved === 'DEVELOPER_API') return saved;
  return 'EMBEDDED_WEB';
}

let engineMode: DispatchEngineMode = loadInitialEngineMode();
let demoMode = false;

function activeSourceRegistry(): Record<PlatformType, IMessengerAdapter> {
  if (demoMode) return MockAdapterRegistry;
  if (engineMode === 'DEVELOPER_API') return LiveAdapterRegistry;
  if (engineMode === 'DEEP_LINK') return DeepLinkAdapterRegistry;
  return EmbeddedWebAdapterRegistry;
}

export const AdapterRegistry: Record<PlatformType, IMessengerAdapter> = {
  ...activeSourceRegistry(),
};

function syncRegistry() {
  const source = activeSourceRegistry();
  for (const p of PLATFORMS) {
    AdapterRegistry[p] = source[p];
  }
}

const rotationCursors: Record<PlatformType, number> = {
  whatsapp: 0,
  instagram: 0,
  facebook: 0,
  tiktok: 0,
  x: 0,
  gmail: 0,
  youtube: 0,
};

export function pickSenderAccount(
  platform: PlatformType,
  requestedAccountId?: string,
): { id: string; label: string } {
  if (!requestedAccountId && !demoMode && engineMode === 'EMBEDDED_WEB') {
    const sess = WebSessionStore.get(platform);
    return { id: `web_${platform}`, label: sess.connected ? sess.handle : 'Embedded Web' };
  }
  if (!requestedAccountId && !demoMode && engineMode === 'DEEP_LINK') {
    return { id: `dl_${platform}`, label: 'Deep link' };
  }
  const accounts = VaultStorage.getAccounts(platform);
  if (requestedAccountId === ROTATE_ALL_ACCOUNTS && accounts.length > 0) {
    const idx = rotationCursors[platform] % accounts.length;
    rotationCursors[platform] = (rotationCursors[platform] + 1) % accounts.length;
    const chosen = accounts[idx]!;
    return { id: chosen.id, label: chosen.label };
  }
  const resolved = VaultStorage.resolveAccount(platform, requestedAccountId);
  return { id: resolved.id, label: resolved.label };
}

const modeListeners = new Set<() => void>();
const notify = () => modeListeners.forEach((fn) => fn());

VaultStorage.subscribe(notify);
WebSessionStore.subscribe(notify);

export const getEngineMode = (): DispatchEngineMode => engineMode;

export function setEngineMode(next: DispatchEngineMode): void {
  engineMode = next;
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(ENGINE_MODE_KEY, next);
  }
  syncRegistry();
  notify();
}

export const isDemoMode = () => demoMode;

export function setDemoMode(enabled: boolean) {
  demoMode = enabled;
  syncRegistry();
  notify();
}

export function subscribeDemoMode(listener: () => void) {
  modeListeners.add(listener);
  return () => void modeListeners.delete(listener);
}
