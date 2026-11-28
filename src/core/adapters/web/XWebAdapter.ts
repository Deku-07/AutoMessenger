import type { ConnectionVerifyResult, IMessengerAdapter, InboundReply, SendResult } from '../../../types';
import { drainSimulatedReplies, sendFailure } from '../real/shared.ts';
import { BrowserBridge, WebSessionStore, isTauriDesktop } from './BrowserBridge.ts';
import { buildWebviewDomScript, type DomAutomationSpec } from './domScripts.ts';

const X_RECIPIENT_RE = /^(@\w{1,15}|\d{4,22})$/;

export class XWebAdapter implements IMessengerAdapter {
  readonly platform = 'x' as const;
  readonly displayName = 'X';
  readonly recipientPlaceholder = '@handle or conversation ID';
  readonly receiptPrefix = 'xweb.';
  readonly sandboxHandle = 'X Web';

  validateRecipient(recipient: string) {
    return X_RECIPIENT_RE.test(recipient.trim())
      ? { valid: true }
      : { valid: false, hint: 'Use @handle (up to 15 chars) or numeric user/conversation ID' };
  }

  buildDomSpec(recipient: string, message: string): { url: string; spec: DomAutomationSpec } {
    const clean = recipient.trim().replace(/^@/, '');
    const url = /^\d+$/.test(clean)
      ? `https://x.com/messages/compose?recipient_id=${clean}`
      : 'https://x.com/messages/compose';

    return {
      url,
      spec: {
        composerSelectors: [
          'div[data-testid="dmComposerTextInput"]',
          'div[role="textbox"][contenteditable="true"]',
        ],
        sendButtonSelectors: [
          'button[data-testid="dmComposerSendButton"]',
          'div[data-testid="dmComposerSendButton"]',
        ],
        message,
      },
    };
  }

  getConnectionState() {
    const sess = WebSessionStore.get('x');
    return {
      connected: true,
      mode: sess.connected || isTauriDesktop() ? ('LIVE_API' as const) : ('SIMULATED' as const),
      status: sess.connected ? ('CONNECTED' as const) : ('MOCK_ACTIVE' as const),
      handle: sess.connected ? sess.handle : 'X Web (Click to log in)',
      accountLabel: 'Embedded Web',
    };
  }

  async testConnection(): Promise<ConnectionVerifyResult> {
    const active = await WebSessionStore.refreshStatus('x');
    const sess = WebSessionStore.get('x');
    return active
      ? { status: 'CONNECTED', handle: sess.handle, detail: 'X Messages web session active' }
      : { status: 'MOCK_ACTIVE', handle: 'X Web', detail: 'Open Web Login to sign into X' };
  }

  async checkInboundReplies(_tracked: string[], sinceTimestamp: number): Promise<InboundReply[]> {
    return drainSimulatedReplies('x', sinceTimestamp);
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
      platform: 'x',
      recipient,
      message,
      targetUrl: url,
      domScript: buildWebviewDomScript({
        ...spec,
        platform: 'x',
        checkReplyBeforeSend: opts?.checkReplyBeforeSend,
        jobCreatedAt: opts?.jobCreatedAt,
        hasSentPriorRun: opts?.hasSentPriorRun,
      }),
      receiptPrefix: this.receiptPrefix,
    });
  }
}
