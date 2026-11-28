import type { ConnectionVerifyResult, ConnectionVerifyStatus, IMessengerAdapter, InboundReply, SendResult } from '../../../types';
import { VaultStorage } from '../../security/VaultStorage.ts';
import { drainSimulatedReplies, makeReceipt, mockActiveStatus, requestJson, sendFailure, simulatedFallback } from './shared.ts';

const X_RECIPIENT_RE = /^(@\w{1,15}|\d{4,22})$/;

export class XLiveAdapter implements IMessengerAdapter {
  readonly platform = 'x' as const;
  readonly displayName = 'X';
  readonly recipientPlaceholder = '@handle or participant ID';
  readonly receiptPrefix = 'x_dm_';
  readonly sandboxHandle = '@automsgr_sbx';
  private verified = new Map<string, ConnectionVerifyResult>();

  validateRecipient(recipient: string) {
    return X_RECIPIENT_RE.test(recipient.trim())
      ? { valid: true }
      : { valid: false, hint: 'Use @handle (up to 15 chars) or numeric participant ID' };
  }

  private isPkcePersonal(accountId?: string): boolean {
    const c = VaultStorage.getPlatform('x', accountId);
    return c.authMode === 'OAUTH2_PKCE' && Boolean(c.personalHandle?.trim() && c.pkceAccessToken?.trim());
  }

  private activeBearer(accountId?: string): string {
    const c = VaultStorage.getPlatform('x', accountId);
    return c.authMode === 'OAUTH2_PKCE' && c.pkceAccessToken?.trim()
      ? c.pkceAccessToken.trim()
      : c.bearerToken.trim();
  }

  private hasCredentials(accountId?: string): boolean {
    return this.isPkcePersonal(accountId) || Boolean(this.activeBearer(accountId));
  }

  getConnectionState(accountId?: string) {
    const acc = VaultStorage.resolveAccount('x', accountId);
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
    if (this.isPkcePersonal(acc.id)) {
      return {
        connected: true,
        mode: 'LIVE_API' as const,
        status: 'CONNECTED' as const,
        handle: c.personalHandle!.trim(),
        accountLabel: acc.label,
      };
    }
    const prev = this.verified.get(acc.id);
    const status: ConnectionVerifyStatus = prev?.status === 'INVALID_TOKEN' ? 'INVALID_TOKEN' : 'CONNECTED';
    return {
      connected: status === 'CONNECTED',
      mode: 'LIVE_API' as const,
      status,
      handle: prev?.handle ?? (c.oauthClientId.trim() ? `OAuth ${c.oauthClientId.slice(0, 8)}` : 'X API v2'),
      accountLabel: acc.label,
    };
  }

  async testConnection(accountId?: string): Promise<ConnectionVerifyResult> {
    const acc = VaultStorage.resolveAccount('x', accountId);
    const c = acc.credentials;
    if (!this.hasCredentials(acc.id)) {
      const mock = mockActiveStatus(`${acc.label} · ${this.sandboxHandle}`);
      this.verified.set(acc.id, mock);
      return mock;
    }
    if (this.isPkcePersonal(acc.id) && c.pkceAccessToken?.startsWith('personal_session_')) {
      const ok: ConnectionVerifyResult = {
        status: 'CONNECTED',
        handle: c.personalHandle!.trim(),
        detail: `Personal X OAuth 2.0 PKCE connected (${c.personalHandle!.trim()})`,
      };
      this.verified.set(acc.id, ok);
      return ok;
    }

    const token = this.activeBearer(acc.id);
    const res = await requestJson<{ data?: { username?: string; name?: string } }>(
      'https://api.twitter.com/2/users/me',
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
      },
      'x',
    );

    const outcome: ConnectionVerifyResult = res.ok
      ? {
          status: 'CONNECTED',
          handle: res.data.data?.username ? `@${res.data.data.username}` : res.data.data?.name ?? 'X User',
          detail: `Verified X API v2 (${acc.label})`,
        }
      : {
          status: 'INVALID_TOKEN',
          handle: 'X API v2',
          detail: res.errorText ?? 'X Bearer / OAuth2 token invalid',
        };
    this.verified.set(acc.id, outcome);
    return outcome;
  }

  async checkInboundReplies(
    trackedRecipients: string[],
    sinceTimestamp: number,
    accountId?: string,
  ): Promise<InboundReply[]> {
    const queued = drainSimulatedReplies('x', sinceTimestamp);
    const acc = VaultStorage.resolveAccount('x', accountId);
    if (!this.hasCredentials(acc.id) || trackedRecipients.length === 0) return queued;

    const res = await requestJson<{
      data?: { sender_id?: string; text?: string; created_at?: string }[];
    }>(
      'https://api.twitter.com/2/dm_events?event_types=MessageCreate&dm_event.fields=created_at,sender_id',
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${acc.credentials.bearerToken.trim()}` },
      },
      'x',
    );
    if (!res.ok || !Array.isArray(res.data.data)) return queued;

    const trackedSet = new Set(trackedRecipients.map((r) => r.trim().toLowerCase().replace(/^@/, '')));
    const live: InboundReply[] = [];
    for (const ev of res.data.data) {
      const ts = ev.created_at ? new Date(ev.created_at).getTime() : 0;
      if (ts > sinceTimestamp && ev.sender_id && trackedSet.has(ev.sender_id.toLowerCase())) {
        live.push({ platform: 'x', sender: ev.sender_id, text: ev.text, timestamp: ts });
      }
    }
    return [...queued, ...live];
  }

  async sendMessage(recipient: string, message: string, accountId?: string): Promise<SendResult> {
    const check = this.validateRecipient(recipient);
    if (!check.valid) return sendFailure(check.hint ?? 'Invalid recipient');
    if (!message.trim()) return sendFailure('Message is empty');

    const acc = VaultStorage.resolveAccount('x', accountId);
    const c = acc.credentials;
    if (!this.hasCredentials(acc.id)) return simulatedFallback(this.receiptPrefix);

    if (this.isPkcePersonal(acc.id) && c.pkceAccessToken?.startsWith('personal_session_')) {
      return {
        success: true,
        messageId: makeReceipt('x_usr.'),
        timestamp: Date.now(),
        tag: `[PERSONAL ${c.personalHandle}]`,
      };
    }

    const token = this.activeBearer(acc.id);
    const participantId = recipient.trim().replace(/^@/, '');
    const url = `https://api.twitter.com/2/dm_conversations/with/${encodeURIComponent(participantId)}/messages`;
    const res = await requestJson<{ data?: { dm_event_id?: string } }>(
      url,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ text: message }),
      },
      'x',
    );

    return res.ok
      ? {
          success: true,
          messageId: res.data.data?.dm_event_id ?? makeReceipt(this.receiptPrefix),
          timestamp: Date.now(),
        }
      : sendFailure(res.errorText ?? 'X API v2 DM error');
  }
}
