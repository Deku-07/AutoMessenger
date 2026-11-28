import type {
  ConnectionVerifyResult,
  IMessengerAdapter,
  InboundReply,
  SendDispatchOptions,
  SendResult,
} from '../../../types';
import { drainSimulatedReplies, sendFailure } from '../real/shared.ts';
import { BrowserBridge, WebSessionStore, isTauriDesktop } from './BrowserBridge.ts';
import {
  GMAIL_INBOX_URL,
  buildWebviewDomScript,
  type DomAutomationSpec,
} from './domScripts.ts';

const RFC5322_LOCAL_ATOM_RE =
  /^[a-zA-Z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-zA-Z0-9!#$%&'*+/=?^_`{|}~-]+)*$/;
const RFC5322_DOMAIN_LABEL_RE = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/;
const TLD_RE = /^[a-zA-Z]{2,63}$/;

/** Validates standard RFC 5322 addr-spec email syntax (e.g. `user@example.com`). */
export function isValidRfc5322Email(raw: string): boolean {
  const email = raw.trim();
  if (!email || email.length > 254 || /\s/.test(email)) return false;
  const atIdx = email.indexOf('@');
  if (atIdx <= 0 || atIdx !== email.lastIndexOf('@')) return false;
  const local = email.slice(0, atIdx);
  const domain = email.slice(atIdx + 1);
  if (local.length > 64 || domain.length > 253) return false;
  if (!RFC5322_LOCAL_ATOM_RE.test(local)) return false;
  const labels = domain.split('.');
  if (labels.length < 2) return false;
  if (!labels.every((label) => RFC5322_DOMAIN_LABEL_RE.test(label))) return false;
  return TLD_RE.test(labels[labels.length - 1]!);
}

export class GmailWebAdapter implements IMessengerAdapter {
  readonly platform = 'gmail' as const;
  readonly displayName = 'Gmail';
  readonly recipientPlaceholder = 'contact@example.com';
  readonly receiptPrefix = 'gmweb.';
  readonly sandboxHandle = 'Gmail Web';

  validateRecipient(recipient: string) {
    return isValidRfc5322Email(recipient)
      ? { valid: true }
      : { valid: false, hint: 'Use a valid email address, e.g. contact@example.com' };
  }

  buildDomSpec(
    recipient: string,
    message: string,
    subject?: string,
  ): { url: string; spec: DomAutomationSpec } {
    const cleanRecipient = recipient.trim();
    const cleanSubject = subject ?? '';
    return {
      url: `https://mail.google.com/mail/u/0/?view=cm&fs=1&to=${encodeURIComponent(cleanRecipient)}&su=${encodeURIComponent(cleanSubject)}&body=${encodeURIComponent(message)}`,
      spec: {
        platform: 'gmail',
        recipient: cleanRecipient,
        subject: cleanSubject,
        composeButtonSelectors: [
          'div[gh="cm"]',
          'div[role="button"][gh="cm"]',
          'div[role="button"]:has(span):contains("Compose")',
        ],
        toSelectors: [
          'input[aria-label*="To recipients"]',
          'input[peoplekit-id]',
          'input[name="to"]',
          'textarea[name="to"]',
          'div[name="to"] input',
          'div[role="combobox"][aria-label*="To"]',
        ],
        subjectSelectors: [
          'input[name="subjectbox"]',
          'input[aria-label="Subject"]',
          'input[placeholder*="Subject"]',
        ],
        composerSelectors: [
          'div[aria-label="Message Body"][role="textbox"]',
          'div[aria-label*="Message Body"][contenteditable="true"]',
          'div[g_editable="true"][role="textbox"]',
          'div[contenteditable="true"][role="textbox"]',
        ],
        sendButtonSelectors: [
          'div[role="button"][data-tooltip*="Send"]',
          '[data-tooltip*="Send (Ctrl-Enter)"]',
          'div[role="button"][aria-label*="Send"]',
        ],
        deliveryConfirmSelectors: [
          'div[role="alert"]',
          'div[aria-live="assertive"]',
          '.bAp',
          '.vh',
        ],
        postSendRedirectUrl: GMAIL_INBOX_URL,
        preComposerClickText: 'Compose',
        ctrlEnterToSend: true,
        message,
        skipTextInjection: true,
      },
    };
  }

  getConnectionState() {
    const sess = WebSessionStore.get('gmail');
    return {
      connected: true,
      mode: sess.connected || isTauriDesktop() ? ('LIVE_API' as const) : ('SIMULATED' as const),
      status: sess.connected ? ('CONNECTED' as const) : ('MOCK_ACTIVE' as const),
      handle: sess.connected ? sess.handle : 'Gmail Web (Click to log in)',
      accountLabel: 'Embedded Web',
    };
  }

  async testConnection(): Promise<ConnectionVerifyResult> {
    const active = await WebSessionStore.refreshStatus('gmail');
    const sess = WebSessionStore.get('gmail');
    return active
      ? { status: 'CONNECTED', handle: sess.handle, detail: 'Gmail Web session authenticated' }
      : { status: 'MOCK_ACTIVE', handle: 'Gmail Web', detail: 'Not logged in yet · open Web Login to sign in' };
  }

  async checkInboundReplies(_tracked: string[], sinceTimestamp: number): Promise<InboundReply[]> {
    return drainSimulatedReplies('gmail', sinceTimestamp);
  }

  async sendMessage(
    recipient: string,
    message: string,
    _accountId?: string,
    opts?: SendDispatchOptions,
  ): Promise<SendResult> {
    const check = this.validateRecipient(recipient);
    if (!check.valid) return sendFailure(check.hint ?? 'Invalid email recipient');
    const { url, spec } = this.buildDomSpec(recipient, message, opts?.subject);
    return BrowserBridge.dispatchEmbeddedOrFallback({
      platform: 'gmail',
      recipient,
      subject: opts?.subject,
      message,
      targetUrl: url,
      domScript: buildWebviewDomScript({
        ...spec,
        platform: 'gmail',
        checkReplyBeforeSend: opts?.checkReplyBeforeSend,
        jobCreatedAt: opts?.jobCreatedAt,
        hasSentPriorRun: opts?.hasSentPriorRun,
      }),
      receiptPrefix: this.receiptPrefix,
    });
  }
}
