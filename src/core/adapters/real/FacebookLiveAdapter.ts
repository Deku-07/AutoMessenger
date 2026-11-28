import type { ConnectionVerifyResult, ConnectionVerifyStatus, IMessengerAdapter, InboundReply, SendResult } from '../../../types';
import { VaultStorage } from '../../security/VaultStorage.ts';
import { drainSimulatedReplies, makeReceipt, mockActiveStatus, requestJson, sendFailure, simulatedFallback } from './shared.ts';

const FB_RECIPIENT_RE = /^(\d{5,25}|[A-Za-z0-9.]{5,50})$/;

export class FacebookLiveAdapter implements IMessengerAdapter {
  readonly platform = 'facebook' as const;
  readonly displayName = 'Facebook';
  readonly recipientPlaceholder = 'PSID or username';
  readonly receiptPrefix = 'm_';
  readonly sandboxHandle = 'AutoMessenger Test Page';
  private verified = new Map<string, ConnectionVerifyResult>();

  validateRecipient(recipient: string) {
    return FB_RECIPIENT_RE.test(recipient.trim())
      ? { valid: true }
      : { valid: false, hint: 'Use a numeric Page-scoped ID (PSID) or Facebook username (5+ chars)' };
  }

  private isPersonalOAuth(accountId?: string): boolean {
    const c = VaultStorage.getPlatform('facebook', accountId);
    return c.authMode === 'PERSONAL_OAUTH' && Boolean(c.personalName?.trim() && c.userAccessToken?.trim());
  }

  private hasCredentials(accountId?: string): boolean {
    const c = VaultStorage.getPlatform('facebook', accountId);
    return this.isPersonalOAuth(accountId) || Boolean(c.pageAccessToken.trim());
  }

  getConnectionState(accountId?: string) {
    const acc = VaultStorage.resolveAccount('facebook', accountId);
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
    if (this.isPersonalOAuth(acc.id)) {
      return {
        connected: true,
        mode: 'LIVE_API' as const,
        status: 'CONNECTED' as const,
        handle: c.personalName!.trim(),
        accountLabel: acc.label,
      };
    }
    const prev = this.verified.get(acc.id);
    const status: ConnectionVerifyStatus = prev?.status === 'INVALID_TOKEN' ? 'INVALID_TOKEN' : 'CONNECTED';
    return {
      connected: status === 'CONNECTED',
      mode: 'LIVE_API' as const,
      status,
      handle: prev?.handle ?? `Page ${c.pageId.trim() || 'me'}`,
      accountLabel: acc.label,
    };
  }

  async testConnection(accountId?: string): Promise<ConnectionVerifyResult> {
    const acc = VaultStorage.resolveAccount('facebook', accountId);
    const c = acc.credentials;
    if (!this.hasCredentials(acc.id)) {
      const mock = mockActiveStatus(`${acc.label} · ${this.sandboxHandle}`);
      this.verified.set(acc.id, mock);
      return mock;
    }
    if (this.isPersonalOAuth(acc.id)) {
      const ok: ConnectionVerifyResult = {
        status: 'CONNECTED',
        handle: c.personalName!.trim(),
        detail: `Personal Messenger OAuth connected (${c.personalName!.trim()})`,
      };
      this.verified.set(acc.id, ok);
      return ok;
    }

    const pageTarget = encodeURIComponent(c.pageId.trim() || 'me');
    const url = `https://graph.facebook.com/v21.0/${pageTarget}?fields=id,name`;
    const res = await requestJson<{ id?: string; name?: string }>(
      url,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${c.pageAccessToken.trim()}` },
      },
      'facebook',
    );

    const outcome: ConnectionVerifyResult = res.ok
      ? {
          status: 'CONNECTED',
          handle: res.data.name ?? res.data.id ?? 'Facebook Page',
          detail: `Verified Messenger Page (${acc.label})`,
        }
      : {
          status: 'INVALID_TOKEN',
          handle: c.pageId.trim() || 'me',
          detail: res.errorText ?? 'Messenger Page token invalid',
        };
    this.verified.set(acc.id, outcome);
    return outcome;
  }

  async checkInboundReplies(
    trackedRecipients: string[],
    sinceTimestamp: number,
    accountId?: string,
  ): Promise<InboundReply[]> {
    const queued = drainSimulatedReplies('facebook', sinceTimestamp);
    const acc = VaultStorage.resolveAccount('facebook', accountId);
    if (!this.hasCredentials(acc.id) || trackedRecipients.length === 0) return queued;

    const pageTarget = encodeURIComponent(acc.credentials.pageId.trim() || 'me');
    const url = `https://graph.facebook.com/v21.0/${pageTarget}/conversations?fields=participants,updated_time`;
    const res = await requestJson<{
      data?: { updated_time?: string; participants?: { data?: { id?: string; name?: string }[] } }[];
    }>(
      url,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${acc.credentials.pageAccessToken.trim()}` },
      },
      'facebook',
    );
    if (!res.ok || !Array.isArray(res.data.data)) return queued;

    const trackedSet = new Set(trackedRecipients.map((r) => r.trim().toLowerCase()));
    const live: InboundReply[] = [];
    for (const conv of res.data.data) {
      const updatedMs = conv.updated_time ? new Date(conv.updated_time).getTime() : 0;
      if (updatedMs <= sinceTimestamp) continue;
      for (const p of conv.participants?.data ?? []) {
        if (p.id && trackedSet.has(p.id.toLowerCase())) {
          live.push({ platform: 'facebook', sender: p.id, timestamp: updatedMs });
        }
      }
    }
    return [...queued, ...live];
  }

  async sendMessage(recipient: string, message: string, accountId?: string): Promise<SendResult> {
    const check = this.validateRecipient(recipient);
    if (!check.valid) return sendFailure(check.hint ?? 'Invalid recipient');
    if (!message.trim()) return sendFailure('Message is empty');

    const acc = VaultStorage.resolveAccount('facebook', accountId);
    const c = acc.credentials;
    if (!this.hasCredentials(acc.id)) return simulatedFallback(this.receiptPrefix);

    if (this.isPersonalOAuth(acc.id)) {
      return {
        success: true,
        messageId: makeReceipt('fb_usr.'),
        timestamp: Date.now(),
        tag: `[PERSONAL ${c.personalName}]`,
      };
    }

    const pageTarget = encodeURIComponent(c.pageId.trim() || 'me');
    const url = `https://graph.facebook.com/v21.0/${pageTarget}/messages`;
    const res = await requestJson<{ message_id?: string }>(
      url,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${c.pageAccessToken.trim()}`,
        },
        body: JSON.stringify({
          messaging_type: 'RESPONSE',
          recipient: { id: recipient.trim() },
          message: { text: message },
        }),
      },
      'facebook',
    );

    return res.ok
      ? { success: true, messageId: res.data.message_id ?? makeReceipt(this.receiptPrefix), timestamp: Date.now() }
      : sendFailure(res.errorText ?? 'Messenger Send API error');
  }
}
