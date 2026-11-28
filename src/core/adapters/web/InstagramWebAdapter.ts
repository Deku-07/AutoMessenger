import type { ConnectionVerifyResult, IMessengerAdapter, InboundReply, SendResult } from '../../../types';
import { drainSimulatedReplies, sendFailure } from '../real/shared.ts';
import { BrowserBridge, WebSessionStore, isTauriDesktop } from './BrowserBridge.ts';
import { buildWebviewDomScript, type DomAutomationSpec } from './domScripts.ts';

const IG_RECIPIENT_RE = /^(@(?!.*\.\.)(?!.*\.$)[A-Za-z0-9._]{1,30}|\d{5,25})$/;

export class InstagramWebAdapter implements IMessengerAdapter {
  readonly platform = 'instagram' as const;
  readonly displayName = 'Instagram';
  readonly recipientPlaceholder = '@username or thread ID';
  readonly receiptPrefix = 'igweb.';
  readonly sandboxHandle = 'Instagram Web';

  validateRecipient(recipient: string) {
    return IG_RECIPIENT_RE.test(recipient.trim())
      ? { valid: true }
      : { valid: false, hint: 'Use @username (up to 30 chars) or thread ID' };
  }

  buildDomSpec(recipient: string, message: string): { url: string; spec: DomAutomationSpec } {
    const target = recipient.trim().replace(/^@/, '');
    const isNumericThread = /^\d{5,25}$/.test(target);
    return {
      url: isNumericThread
        ? `https://www.instagram.com/direct/t/${target}/`
        : target && target !== 'studio_test'
          ? `https://www.instagram.com/${encodeURIComponent(target)}/`
          : 'https://www.instagram.com/direct/inbox/',
      spec: {
        composerSelectors: [
          'div[role="textbox"][contenteditable="true"]',
          'div[aria-label="Message"][contenteditable="true"]',
        ],
        sendButtonSelectors: [
          'div[role="button"][tabindex="0"]:has(svg[aria-label="Send"])',
          'div[role="button"]:has(svg[aria-label="Send"])',
          'button[type="submit"]',
        ],
        preComposerClickText: isNumericThread ? undefined : 'Message',
        message,
      },
    };
  }

  getConnectionState() {
    const sess = WebSessionStore.get('instagram');
    return {
      connected: true,
      mode: sess.connected || isTauriDesktop() ? ('LIVE_API' as const) : ('SIMULATED' as const),
      status: sess.connected ? ('CONNECTED' as const) : ('MOCK_ACTIVE' as const),
      handle: sess.connected ? sess.handle : 'Instagram Web (Click to log in)',
      accountLabel: 'Embedded Web',
    };
  }

  async testConnection(): Promise<ConnectionVerifyResult> {
    const active = await WebSessionStore.refreshStatus('instagram');
    const sess = WebSessionStore.get('instagram');
    return active
      ? { status: 'CONNECTED', handle: sess.handle, detail: 'Instagram Direct web session active' }
      : { status: 'MOCK_ACTIVE', handle: 'Instagram Web', detail: 'Open Web Login to sign into Instagram' };
  }

  async checkInboundReplies(_tracked: string[], sinceTimestamp: number): Promise<InboundReply[]> {
    return drainSimulatedReplies('instagram', sinceTimestamp);
  }

  async sendMessage(
    recipient: string,
    message: string,
    _accountId?: string,
    opts?: import('../../../types').SendDispatchOptions,
  ): Promise<SendResult> {
    const check = this.validateRecipient(recipient);
    if (!check.valid) return sendFailure(check.hint ?? 'Invalid recipient');
    const { url, spec } = this.buildDomSpec(recipient, message);
    return BrowserBridge.dispatchEmbeddedOrFallback({
      platform: 'instagram',
      recipient,
      message,
      targetUrl: url,
      domScript: buildWebviewDomScript({
        ...spec,
        platform: 'instagram',
        checkReplyBeforeSend: opts?.checkReplyBeforeSend,
        jobCreatedAt: opts?.jobCreatedAt,
        hasSentPriorRun: opts?.hasSentPriorRun,
      }),
      receiptPrefix: this.receiptPrefix,
    });
  }
}
