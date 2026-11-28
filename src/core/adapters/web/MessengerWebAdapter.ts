import type { ConnectionVerifyResult, IMessengerAdapter, InboundReply, SendResult } from '../../../types';
import { drainSimulatedReplies, sendFailure } from '../real/shared.ts';
import { BrowserBridge, WebSessionStore, isTauriDesktop } from './BrowserBridge.ts';
import { buildWebviewDomScript, type DomAutomationSpec } from './domScripts.ts';

const FB_RECIPIENT_RE = /^(\d{5,25}|[A-Za-z0-9.]{5,50})$/;

export class MessengerWebAdapter implements IMessengerAdapter {
  readonly platform = 'facebook' as const;
  readonly displayName = 'Facebook';
  readonly recipientPlaceholder = 'username or Messenger ID';
  readonly receiptPrefix = 'fbweb.';
  readonly sandboxHandle = 'Messenger Web';

  validateRecipient(recipient: string) {
    return FB_RECIPIENT_RE.test(recipient.trim())
      ? { valid: true }
      : { valid: false, hint: 'Use a Facebook username (5+ chars) or numeric thread ID' };
  }

  buildDomSpec(recipient: string, message: string): { url: string; spec: DomAutomationSpec } {
    const target = recipient.trim().replace(/^@/, '');
    return {
      url: target && target !== 'messenger.test'
        ? `https://www.messenger.com/t/${encodeURIComponent(target)}`
        : 'https://www.messenger.com',
      spec: {
        composerSelectors: [
          'div[role="textbox"][contenteditable="true"][aria-label*="Message"]',
          'div[role="textbox"][contenteditable="true"]',
        ],
        sendButtonSelectors: [
          'div[aria-label="Press enter to send"][role="button"]',
          'div[aria-label="Send"][role="button"]',
        ],
        message,
      },
    };
  }

  getConnectionState() {
    const sess = WebSessionStore.get('facebook');
    return {
      connected: true,
      mode: sess.connected || isTauriDesktop() ? ('LIVE_API' as const) : ('SIMULATED' as const),
      status: sess.connected ? ('CONNECTED' as const) : ('MOCK_ACTIVE' as const),
      handle: sess.connected ? sess.handle : 'Messenger Web (Click to log in)',
      accountLabel: 'Embedded Web',
    };
  }

  async testConnection(): Promise<ConnectionVerifyResult> {
    const active = await WebSessionStore.refreshStatus('facebook');
    const sess = WebSessionStore.get('facebook');
    return active
      ? { status: 'CONNECTED', handle: sess.handle, detail: 'Facebook Messenger web session active' }
      : { status: 'MOCK_ACTIVE', handle: 'Messenger Web', detail: 'Open Web Login to sign into Messenger' };
  }

  async checkInboundReplies(_tracked: string[], sinceTimestamp: number): Promise<InboundReply[]> {
    return drainSimulatedReplies('facebook', sinceTimestamp);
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
      platform: 'facebook',
      recipient,
      message,
      targetUrl: url,
      domScript: buildWebviewDomScript({
        ...spec,
        platform: 'facebook',
        checkReplyBeforeSend: opts?.checkReplyBeforeSend,
        jobCreatedAt: opts?.jobCreatedAt,
        hasSentPriorRun: opts?.hasSentPriorRun,
      }),
      receiptPrefix: this.receiptPrefix,
    });
  }
}
