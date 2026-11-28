import type { ConnectionVerifyResult, IMessengerAdapter, InboundReply, SendResult } from '../../../types';
import { drainSimulatedReplies, sendFailure } from '../real/shared.ts';
import { BrowserBridge, WebSessionStore, isTauriDesktop } from './BrowserBridge.ts';
import { buildWebviewDomScript, type DomAutomationSpec } from './domScripts.ts';

const TIKTOK_HANDLE_RE = /^@(?!.*\.$)[A-Za-z0-9._]{2,24}$/;

export class TikTokWebAdapter implements IMessengerAdapter {
  readonly platform = 'tiktok' as const;
  readonly displayName = 'TikTok';
  readonly recipientPlaceholder = '@username';
  readonly receiptPrefix = 'ttweb.';
  readonly sandboxHandle = 'TikTok Web';

  validateRecipient(recipient: string) {
    return TIKTOK_HANDLE_RE.test(recipient.trim())
      ? { valid: true }
      : { valid: false, hint: 'TikTok handles are @ plus 2–24 letters, digits, dots or underscores' };
  }

  buildDomSpec(_recipient: string, message: string): { url: string; spec: DomAutomationSpec } {
    return {
      url: 'https://www.tiktok.com/messages',
      spec: {
        composerSelectors: [
          '[data-e2e="message-input-area"] [contenteditable="true"]',
          'div[role="textbox"][contenteditable="true"]',
        ],
        sendButtonSelectors: [
          '[data-e2e="message-send"]',
          'svg[data-e2e="message-send"]',
        ],
        message,
      },
    };
  }

  getConnectionState() {
    const sess = WebSessionStore.get('tiktok');
    return {
      connected: true,
      mode: sess.connected || isTauriDesktop() ? ('LIVE_API' as const) : ('SIMULATED' as const),
      status: sess.connected ? ('CONNECTED' as const) : ('MOCK_ACTIVE' as const),
      handle: sess.connected ? sess.handle : 'TikTok Web (Click to log in)',
      accountLabel: 'Embedded Web',
    };
  }

  async testConnection(): Promise<ConnectionVerifyResult> {
    const active = await WebSessionStore.refreshStatus('tiktok');
    const sess = WebSessionStore.get('tiktok');
    return active
      ? { status: 'CONNECTED', handle: sess.handle, detail: 'TikTok Messages web session active' }
      : { status: 'MOCK_ACTIVE', handle: 'TikTok Web', detail: 'Open Web Login to sign into TikTok' };
  }

  async checkInboundReplies(_tracked: string[], sinceTimestamp: number): Promise<InboundReply[]> {
    return drainSimulatedReplies('tiktok', sinceTimestamp);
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
      platform: 'tiktok',
      recipient,
      message,
      targetUrl: url,
      domScript: buildWebviewDomScript({
        ...spec,
        platform: 'tiktok',
        checkReplyBeforeSend: opts?.checkReplyBeforeSend,
        jobCreatedAt: opts?.jobCreatedAt,
        hasSentPriorRun: opts?.hasSentPriorRun,
      }),
      receiptPrefix: this.receiptPrefix,
    });
  }
}
