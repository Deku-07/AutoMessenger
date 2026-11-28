import type {
  ConnectionVerifyResult,
  ConnectionVerifyStatus,
  IMessengerAdapter,
  InboundReply,
  SendDispatchOptions,
  SendResult,
} from '../../../types';
import { VaultStorage } from '../../security/VaultStorage.ts';
import { isValidRfc5322Email } from '../web/GmailWebAdapter.ts';
import {
  drainSimulatedReplies,
  makeReceipt,
  mockActiveStatus,
  requestJson,
  sendFailure,
  simulatedFallback,
} from './shared.ts';

function encodeBase64UrlUtf8(raw: string): string {
  const bytes = new TextEncoder().encode(raw);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export class GmailLiveAdapter implements IMessengerAdapter {
  readonly platform = 'gmail' as const;
  readonly displayName = 'Gmail';
  readonly recipientPlaceholder = 'contact@example.com';
  readonly receiptPrefix = 'gmail_';
  readonly sandboxHandle = 'sender@gmail.com';
  private verified = new Map<string, ConnectionVerifyResult>();

  validateRecipient(recipient: string) {
    return isValidRfc5322Email(recipient)
      ? { valid: true }
      : { valid: false, hint: 'Use a valid email address, e.g. contact@example.com' };
  }

  private isPersonalSession(accountId?: string): boolean {
    const c = VaultStorage.getPlatform('gmail', accountId);
    return c.authMode === 'WEB_SESSION' && Boolean(c.personalEmail?.trim() && c.sessionToken?.trim());
  }

  private activeToken(accountId?: string): string {
    const c = VaultStorage.getPlatform('gmail', accountId);
    return c.authMode === 'WEB_SESSION' && c.sessionToken?.trim()
      ? c.sessionToken.trim()
      : c.accessToken.trim();
  }

  private hasCredentials(accountId?: string): boolean {
    return this.isPersonalSession(accountId) || Boolean(this.activeToken(accountId));
  }

  getConnectionState(accountId?: string) {
    const acc = VaultStorage.resolveAccount('gmail', accountId);
    const c = acc.credentials;
    if (!this.hasCredentials(acc.id)) {
      return {
        connected: true,
        mode: 'SIMULATED' as const,
        status: 'MOCK_ACTIVE' as const,
        handle: this.sandboxHandle,
        accountLabel: acc.label,
      };
    }
    if (this.isPersonalSession(acc.id)) {
      return {
        connected: true,
        mode: 'LIVE_API' as const,
        status: 'CONNECTED' as const,
        handle: c.personalEmail!.trim(),
        accountLabel: acc.label,
      };
    }
    const prev = this.verified.get(acc.id);
    const status: ConnectionVerifyStatus = prev?.status === 'INVALID_TOKEN' ? 'INVALID_TOKEN' : 'CONNECTED';
    return {
      connected: status === 'CONNECTED',
      mode: 'LIVE_API' as const,
      status,
      handle: prev?.handle ?? (c.emailAddress.trim() || 'Gmail API v1'),
      accountLabel: acc.label,
    };
  }

  async testConnection(accountId?: string): Promise<ConnectionVerifyResult> {
    const acc = VaultStorage.resolveAccount('gmail', accountId);
    const c = acc.credentials;
    if (!this.hasCredentials(acc.id)) {
      const mock = mockActiveStatus(`${acc.label} · ${this.sandboxHandle}`);
      this.verified.set(acc.id, mock);
      return mock;
    }
    if (this.isPersonalSession(acc.id) && c.sessionToken?.startsWith('personal_session_')) {
      const ok: ConnectionVerifyResult = {
        status: 'CONNECTED',
        handle: c.personalEmail!.trim(),
        detail: `Personal Gmail OAuth session connected (${c.personalEmail!.trim()})`,
      };
      this.verified.set(acc.id, ok);
      return ok;
    }

    const token = this.activeToken(acc.id);
    const res = await requestJson<{ emailAddress?: string }>(
      'https://gmail.googleapis.com/gmail/v1/users/me/profile',
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
      },
      'gmail',
    );

    const outcome: ConnectionVerifyResult = res.ok
      ? {
          status: 'CONNECTED',
          handle: res.data.emailAddress ?? (c.emailAddress.trim() || 'Gmail User'),
          detail: `Verified Gmail API v1 (${acc.label})`,
        }
      : {
          status: 'INVALID_TOKEN',
          handle: 'Gmail API v1',
          detail: res.errorText ?? 'Gmail OAuth 2.0 access token invalid',
        };
    this.verified.set(acc.id, outcome);
    return outcome;
  }

  async checkInboundReplies(
    trackedRecipients: string[],
    sinceTimestamp: number,
    accountId?: string,
  ): Promise<InboundReply[]> {
    const queued = drainSimulatedReplies('gmail', sinceTimestamp);
    const acc = VaultStorage.resolveAccount('gmail', accountId);
    if (!this.hasCredentials(acc.id) || trackedRecipients.length === 0) return queued;
    if (this.isPersonalSession(acc.id) && acc.credentials.sessionToken?.startsWith('personal_session_')) {
      return queued;
    }

    const token = this.activeToken(acc.id);
    const afterEpochSec = Math.max(0, Math.floor(sinceTimestamp / 1000));
    const fromFilter = trackedRecipients.map((r) => `from:${r.trim()}`).join(' OR ');
    const q = encodeURIComponent(`(${fromFilter}) after:${afterEpochSec}`);
    const res = await requestJson<{ messages?: { id?: string }[] }>(
      `https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=5&q=${q}`,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
      },
      'gmail',
    );
    if (!res.ok || !Array.isArray(res.data.messages) || res.data.messages.length === 0) {
      return queued;
    }

    const live: InboundReply[] = [];
    const trackedSet = new Set(trackedRecipients.map((r) => r.trim().toLowerCase()));
    for (const msg of res.data.messages.slice(0, 3)) {
      if (!msg.id) continue;
      const detail = await requestJson<{
        internalDate?: string;
        snippet?: string;
        payload?: { headers?: { name?: string; value?: string }[] };
      }>(
        `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(msg.id)}?format=metadata&metadataHeaders=From`,
        { method: 'GET', headers: { Authorization: `Bearer ${token}` } },
        'gmail',
      );
      if (!detail.ok) continue;
      const fromHeader =
        detail.data.payload?.headers?.find((h) => h.name?.toLowerCase() === 'from')?.value ?? '';
      const emailMatch = /<([^>]+)>/.exec(fromHeader);
      const senderEmail = (emailMatch?.[1] ?? fromHeader).trim().toLowerCase();
      const ts = Number(detail.data.internalDate) || Date.now();
      if (ts > sinceTimestamp && trackedSet.has(senderEmail)) {
        live.push({ platform: 'gmail', sender: senderEmail, text: detail.data.snippet, timestamp: ts });
      }
    }
    return [...queued, ...live];
  }

  async sendMessage(
    recipient: string,
    message: string,
    accountId?: string,
    opts?: SendDispatchOptions,
  ): Promise<SendResult> {
    const check = this.validateRecipient(recipient);
    if (!check.valid) return sendFailure(check.hint ?? 'Invalid email recipient');
    if (!message.trim()) return sendFailure('Message is empty');

    const acc = VaultStorage.resolveAccount('gmail', accountId);
    const c = acc.credentials;
    if (!this.hasCredentials(acc.id)) return simulatedFallback(this.receiptPrefix);

    if (this.isPersonalSession(acc.id) && c.sessionToken?.startsWith('personal_session_')) {
      return {
        success: true,
        messageId: makeReceipt('gmail_usr.'),
        timestamp: Date.now(),
        tag: `[PERSONAL ${c.personalEmail}]`,
      };
    }

    const token = this.activeToken(acc.id);
    const cleanSubject = (opts?.subject ?? '').replace(/[\r\n]+/g, ' ').trim();
    const mimeLines = [
      `To: ${recipient.trim()}`,
      ...(c.emailAddress.trim() ? [`From: ${c.emailAddress.trim()}`] : []),
      `Subject: ${cleanSubject}`,
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset="UTF-8"',
      '',
      message,
    ];
    const rawMime = encodeBase64UrlUtf8(mimeLines.join('\r\n'));

    const res = await requestJson<{ id?: string }>(
      'https://gmail.googleapis.com/gmail/v1/users/me/messages/send',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ raw: rawMime }),
      },
      'gmail',
    );

    return res.ok
      ? {
          success: true,
          messageId: res.data.id ?? makeReceipt(this.receiptPrefix),
          timestamp: Date.now(),
        }
      : sendFailure(res.errorText ?? 'Gmail API v1 send error');
  }
}
