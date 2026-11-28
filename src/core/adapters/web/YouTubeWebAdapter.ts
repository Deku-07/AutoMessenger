import type {
  ConnectionVerifyResult,
  IMessengerAdapter,
  InboundReply,
  SendDispatchOptions,
  SendResult,
} from '../../../types';
import { drainSimulatedReplies, sendFailure } from '../real/shared.ts';
import { BrowserBridge, WebSessionStore, isTauriDesktop } from './BrowserBridge.ts';
import { buildWebviewDomScript, type DomAutomationSpec } from './domScripts.ts';

const YT_VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;

/** Extracts an 11-character YouTube video ID from a raw ID, `watch?v=`, `youtu.be/`, or `shorts/` URL. */
export function extractYouTubeVideoId(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (YT_VIDEO_ID_RE.test(trimmed)) return trimmed;

  try {
    const parsed = new URL(trimmed.startsWith('http') ? trimmed : `https://${trimmed}`);
    const host = parsed.hostname.toLowerCase();
    if (host === 'youtu.be' || host.endsWith('.youtu.be')) {
      const seg = parsed.pathname.split('/').filter(Boolean)[0] ?? '';
      return YT_VIDEO_ID_RE.test(seg) ? seg : null;
    }
    if (host.includes('youtube.com')) {
      const vParam = parsed.searchParams.get('v');
      if (vParam && YT_VIDEO_ID_RE.test(vParam)) return vParam;
      const parts = parsed.pathname.split('/').filter(Boolean);
      if ((parts[0] === 'shorts' || parts[0] === 'embed' || parts[0] === 'live') && parts[1]) {
        return YT_VIDEO_ID_RE.test(parts[1]) ? parts[1] : null;
      }
    }
  } catch {
    /* invalid URL */
  }
  return null;
}

export class YouTubeWebAdapter implements IMessengerAdapter {
  readonly platform = 'youtube' as const;
  readonly displayName = 'YouTube';
  readonly recipientPlaceholder = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
  readonly receiptPrefix = 'ytweb.';
  readonly sandboxHandle = 'YouTube Web';

  validateRecipient(recipient: string) {
    return extractYouTubeVideoId(recipient) !== null
      ? { valid: true }
      : {
          valid: false,
          hint: 'Enter an 11-char YouTube video ID or https://www.youtube.com/watch?v=... URL',
        };
  }

  buildDomSpec(recipient: string, message: string): { url: string; spec: DomAutomationSpec } {
    const videoId = extractYouTubeVideoId(recipient) ?? recipient.trim();
    return {
      url: `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`,
      spec: {
        platform: 'youtube',
        composeButtonSelectors: [
          '#comments #simplebox-placeholder',
          'ytd-comment-simplebox-renderer',
        ],
        composerSelectors: [
          '#comments #contenteditable-root',
          'ytd-commentbox #contenteditable-root',
        ],
        sendButtonSelectors: [
          '#comments #submit-button',
          'ytd-commentbox #submit-button',
        ],
        scrollBeforeLocateY: 520,
        pauseMediaBeforeSend: true,
        message,
      },
    };
  }

  getConnectionState() {
    const sess = WebSessionStore.get('youtube');
    return {
      connected: true,
      mode: sess.connected || isTauriDesktop() ? ('LIVE_API' as const) : ('SIMULATED' as const),
      status: sess.connected ? ('CONNECTED' as const) : ('MOCK_ACTIVE' as const),
      handle: sess.connected ? sess.handle : 'YouTube Web (Click to log in)',
      accountLabel: 'Embedded Web',
    };
  }

  async testConnection(): Promise<ConnectionVerifyResult> {
    const active = await WebSessionStore.refreshStatus('youtube');
    const sess = WebSessionStore.get('youtube');
    return active
      ? { status: 'CONNECTED', handle: sess.handle, detail: 'YouTube Web session authenticated' }
      : {
          status: 'MOCK_ACTIVE',
          handle: 'YouTube Web',
          detail: 'Not signed in yet · open Web Login to sign in with Google',
        };
  }

  async checkInboundReplies(_tracked: string[], sinceTimestamp: number): Promise<InboundReply[]> {
    return drainSimulatedReplies('youtube', sinceTimestamp);
  }

  async sendMessage(
    recipient: string,
    message: string,
    _accountId?: string,
    opts?: SendDispatchOptions,
  ): Promise<SendResult> {
    const videoId = extractYouTubeVideoId(recipient);
    if (!videoId) {
      return sendFailure('Enter an 11-char YouTube video ID or https://www.youtube.com/watch?v=... URL');
    }
    const { url, spec } = this.buildDomSpec(videoId, message);
    return BrowserBridge.dispatchEmbeddedOrFallback({
      platform: 'youtube',
      recipient: videoId,
      subject: opts?.subject,
      message,
      targetUrl: url,
      domScript: buildWebviewDomScript({
        ...spec,
        platform: 'youtube',
        checkReplyBeforeSend: opts?.checkReplyBeforeSend,
        jobCreatedAt: opts?.jobCreatedAt,
        hasSentPriorRun: opts?.hasSentPriorRun,
      }),
      receiptPrefix: this.receiptPrefix,
    });
  }
}
