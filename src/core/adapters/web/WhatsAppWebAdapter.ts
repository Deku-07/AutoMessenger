import type { ConnectionVerifyResult, IMessengerAdapter, InboundReply, SendResult } from '../../../types';
import { drainSimulatedReplies, sendFailure } from '../real/shared.ts';
import { BrowserBridge, WebSessionStore, isTauriDesktop } from './BrowserBridge.ts';
import { buildWebviewDomScript, type DomAutomationSpec } from './domScripts.ts';

const E164_RE = /^\+[1-9]\d{7,14}$/;
const cleanPhone = (raw: string) => raw.replace(/[\s().-]/g, '');

export class WhatsAppWebAdapter implements IMessengerAdapter {
  readonly platform = 'whatsapp' as const;
  readonly displayName = 'WhatsApp';
  readonly recipientPlaceholder = '+14155550123';
  readonly receiptPrefix = 'waweb.';
  readonly sandboxHandle = 'WhatsApp Web';

  validateRecipient(recipient: string) {
    return E164_RE.test(cleanPhone(recipient))
      ? { valid: true }
      : { valid: false, hint: 'Use international format with country code, e.g. +14155550123' };
  }

  buildDomSpec(recipient: string, message: string): { url: string; spec: DomAutomationSpec } {
    const digits = cleanPhone(recipient).replace(/^\+/, '');
    return {
      url: `https://web.whatsapp.com/send?phone=${digits}&text=${encodeURIComponent(message)}`,
      spec: {
        composerSelectors: [
          'footer div[contenteditable="true"][role="textbox"]',
          'footer div[contenteditable="true"]',
          'div[contenteditable="true"][data-tab="10"]',
          'div[contenteditable="true"][data-tab="6"]',
          'div[role="textbox"][contenteditable="true"]',
          '[data-testid="conversation-compose-box-input"]',
        ],
        sendButtonSelectors: [
          'span[data-icon="send"]',
          'span[data-icon="wds-ic-send-filled"]',
          'button[aria-label="Send"]',
          '[data-testid="send"]',
          '[data-icon="send"]',
          'button[data-tab="11"]',
          'footer button:has(span[data-icon="send"])',
          'footer button:has(span[data-icon="wds-ic-send-filled"])',
        ],
        deliveryConfirmSelectors: [
          'span[data-icon="msg-dblcheck"]',
          'span[data-icon="msg-check"]',
        ],
        message,
        skipTextInjection: true,
      },
    };
  }

  getConnectionState() {
    const sess = WebSessionStore.get('whatsapp');
    return {
      connected: true,
      mode: sess.connected || isTauriDesktop() ? ('LIVE_API' as const) : ('SIMULATED' as const),
      status: sess.connected ? ('CONNECTED' as const) : ('MOCK_ACTIVE' as const),
      handle: sess.connected ? sess.handle : 'WhatsApp Web (Click to log in)',
      accountLabel: 'Embedded Web',
    };
  }

  async testConnection(): Promise<ConnectionVerifyResult> {
    const active = await WebSessionStore.refreshStatus('whatsapp');
    const sess = WebSessionStore.get('whatsapp');
    return active
      ? { status: 'CONNECTED', handle: sess.handle, detail: 'WhatsApp Web session authenticated' }
      : { status: 'MOCK_ACTIVE', handle: 'WhatsApp Web', detail: 'Not logged in yet · open Web Login to pair' };
  }

  async checkInboundReplies(_tracked: string[], sinceTimestamp: number): Promise<InboundReply[]> {
    return drainSimulatedReplies('whatsapp', sinceTimestamp);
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
      platform: 'whatsapp',
      recipient,
      message,
      targetUrl: url,
      domScript: buildWebviewDomScript({
        ...spec,
        platform: 'whatsapp',
        checkReplyBeforeSend: opts?.checkReplyBeforeSend,
        jobCreatedAt: opts?.jobCreatedAt,
        hasSentPriorRun: opts?.hasSentPriorRun,
      }),
      receiptPrefix: this.receiptPrefix,
    });
  }
}
