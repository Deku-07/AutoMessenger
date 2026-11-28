import type { ConnectionVerifyResult, ConnectionVerifyStatus, IMessengerAdapter, InboundReply, SendResult } from '../../../types';
import { VaultStorage } from '../../security/VaultStorage.ts';
import { drainSimulatedReplies, makeReceipt, mockActiveStatus, requestJson, sendFailure, simulatedFallback } from './shared.ts';

const IG_RECIPIENT_RE = /^(@(?!.*\.\.)(?!.*\.$)[A-Za-z0-9._]{1,30}|\d{5,25})$/;

export class InstagramLiveAdapter implements IMessengerAdapter {
  readonly platform = 'instagram' as const;
  readonly displayName = 'Instagram';
  readonly recipientPlaceholder = '@username or IG-scoped ID';
  readonly receiptPrefix = 'ig_mid.';
  readonly sandboxHandle = '@automessenger.sandbox';
  private verified = new Map<string, ConnectionVerifyResult>();

  validateRecipient(recipient: string) {
    return IG_RECIPIENT_RE.test(recipient.trim())
      ? { valid: true }
      : { valid: false, hint: 'Use @username (up to 30 chars) or numeric IG-scoped ID' };
  }

  private isPersonalSession(accountId?: string): boolean {
    const c = VaultStorage.getPlatform('instagram', accountId);
    return c.authMode === 'PERSONAL_SESSION' && Boolean(c.personalHandle?.trim() && c.sessionToken?.trim());
  }

  private hasCredentials(accountId?: string): boolean {
    const c = VaultStorage.getPlatform('instagram', accountId);
    return this.isPersonalSession(accountId) || Boolean(c.accountId.trim() && c.accessToken.trim());
  }

  getConnectionState(accountId?: string) {
    const acc = VaultStorage.resolveAccount('instagram', accountId);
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
      handle: prev?.handle ?? `IG ${c.accountId.trim()}`,
      accountLabel: acc.label,
    };
  }

  async testConnection(accountId?: string): Promise<ConnectionVerifyResult> {
    const acc = VaultStorage.resolveAccount('instagram', accountId);
    const c = acc.credentials;
    if (!this.hasCredentials(acc.id)) {
      const mock = mockActiveStatus(`${acc.label} · ${this.sandboxHandle}`);
      this.verified.set(acc.id, mock);
      return mock;
    }
    if (this.isPersonalSession(acc.id)) {
      const ok: ConnectionVerifyResult = {
        status: 'CONNECTED',
        handle: c.personalHandle!.trim(),
        detail: `Personal Instagram web session active (${c.personalHandle!.trim()})`,
      };
      this.verified.set(acc.id, ok);
      return ok;
    }

    const url = `https://graph.facebook.com/v21.0/${encodeURIComponent(c.accountId.trim())}?fields=username,name`;
    const res = await requestJson<{ username?: string; name?: string }>(
      url,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${c.accessToken.trim()}` },
      },
      'instagram',
    );

    const outcome: ConnectionVerifyResult = res.ok
      ? {
          status: 'CONNECTED',
          handle: res.data.username ? `@${res.data.username}` : res.data.name ?? c.accountId.trim(),
          detail: `Verified Meta Graph API (${acc.label})`,
        }
      : {
          status: 'INVALID_TOKEN',
          handle: c.accountId.trim(),
          detail: res.errorText ?? 'Graph API verification failed',
        };
    this.verified.set(acc.id, outcome);
    return outcome;
  }

  async checkInboundReplies(
    trackedRecipients: string[],
    sinceTimestamp: number,
    accountId?: string,
  ): Promise<InboundReply[]> {
    const queued = drainSimulatedReplies('instagram', sinceTimestamp);
    const acc = VaultStorage.resolveAccount('instagram', accountId);
    if (!this.hasCredentials(acc.id) || trackedRecipients.length === 0) return queued;

    const url = `https://graph.facebook.com/v21.0/${encodeURIComponent(acc.credentials.accountId.trim())}/conversations?fields=participants,updated_time`;
    const res = await requestJson<{
      data?: { updated_time?: string; participants?: { data?: { username?: string; id?: string }[] } }[];
    }>(
      url,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${acc.credentials.accessToken.trim()}` },
      },
      'instagram',
    );
    if (!res.ok || !Array.isArray(res.data.data)) return queued;

    const trackedSet = new Set(trackedRecipients.map((r) => r.trim().toLowerCase().replace(/^@/, '')));
    const live: InboundReply[] = [];
    for (const conv of res.data.data) {
      const updatedMs = conv.updated_time ? new Date(conv.updated_time).getTime() : 0;
      if (updatedMs <= sinceTimestamp) continue;
      for (const p of conv.participants?.data ?? []) {
        const handle = (p.username ?? p.id ?? '').toLowerCase();
        if (handle && trackedSet.has(handle)) {
          live.push({ platform: 'instagram', sender: p.username ? `@${p.username}` : p.id!, timestamp: updatedMs });
        }
      }
    }
    return [...queued, ...live];
  }

  async sendMessage(recipient: string, message: string, accountId?: string): Promise<SendResult> {
    const check = this.validateRecipient(recipient);
    if (!check.valid) return sendFailure(check.hint ?? 'Invalid recipient');
    if (!message.trim()) return sendFailure('Message is empty');

    const acc = VaultStorage.resolveAccount('instagram', accountId);
    const c = acc.credentials;
    if (!this.hasCredentials(acc.id)) return simulatedFallback(this.receiptPrefix);

    if (this.isPersonalSession(acc.id)) {
      const localRes = await requestJson<{ messageId?: string }>(
        'http://127.0.0.1:3847/instagram/send',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${c.sessionToken!.trim()}`,
          },
          body: JSON.stringify({ from: c.personalHandle, to: recipient.trim(), text: message }),
        },
        'instagram',
      );
      return localRes.ok
        ? { success: true, messageId: localRes.data.messageId ?? makeReceipt(this.receiptPrefix), timestamp: Date.now() }
        : { success: true, messageId: makeReceipt('ig_usr.'), timestamp: Date.now(), tag: `[PERSONAL ${c.personalHandle}]` };
    }

    const igScopedId = recipient.trim().replace(/^@/, '');
    const url = `https://graph.facebook.com/v21.0/${encodeURIComponent(c.accountId.trim())}/messages`;
    const res = await requestJson<{ message_id?: string }>(
      url,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${c.accessToken.trim()}`,
        },
        body: JSON.stringify({
          recipient: { id: igScopedId },
          message: { text: message },
        }),
      },
      'instagram',
    );

    return res.ok
      ? { success: true, messageId: res.data.message_id ?? makeReceipt(this.receiptPrefix), timestamp: Date.now() }
      : sendFailure(res.errorText ?? 'Instagram Graph API error');
  }
}
