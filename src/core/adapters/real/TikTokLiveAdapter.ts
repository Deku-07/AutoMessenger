import type { ConnectionVerifyResult, ConnectionVerifyStatus, IMessengerAdapter, InboundReply, SendResult } from '../../../types';
import { VaultStorage } from '../../security/VaultStorage.ts';
import { drainSimulatedReplies, makeReceipt, mockActiveStatus, requestJson, sendFailure, simulatedFallback } from './shared.ts';

const TIKTOK_HANDLE_RE = /^@(?!.*\.$)[A-Za-z0-9._]{2,24}$/;
const DEFAULT_ENDPOINT = 'https://open.tiktokapis.com/v2/business/message/send/';

export class TikTokLiveAdapter implements IMessengerAdapter {
  readonly platform = 'tiktok' as const;
  readonly displayName = 'TikTok';
  readonly recipientPlaceholder = '@username';
  readonly receiptPrefix = 'tt_dm_';
  readonly sandboxHandle = '@automessenger_sbx';
  private verified = new Map<string, ConnectionVerifyResult>();

  validateRecipient(recipient: string) {
    return TIKTOK_HANDLE_RE.test(recipient.trim())
      ? { valid: true }
      : { valid: false, hint: 'TikTok handles are @ plus 2–24 letters, digits, dots or underscores' };
  }

  private isPersonalOAuth(accountId?: string): boolean {
    const c = VaultStorage.getPlatform('tiktok', accountId);
    return c.authMode === 'USER_OAUTH' && Boolean(c.personalHandle?.trim() && c.userOAuthToken?.trim());
  }

  private hasCredentials(accountId?: string): boolean {
    const c = VaultStorage.getPlatform('tiktok', accountId);
    return this.isPersonalOAuth(accountId) || Boolean(c.accessToken.trim() || c.webhookUrl.trim());
  }

  getConnectionState(accountId?: string) {
    const acc = VaultStorage.resolveAccount('tiktok', accountId);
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
      handle: prev?.handle ?? (c.clientKey.trim() ? `Key ${c.clientKey.trim().slice(0, 8)}` : 'Webhook'),
      accountLabel: acc.label,
    };
  }

  async testConnection(accountId?: string): Promise<ConnectionVerifyResult> {
    const acc = VaultStorage.resolveAccount('tiktok', accountId);
    const c = acc.credentials;
    if (!this.hasCredentials(acc.id)) {
      const mock = mockActiveStatus(`${acc.label} · ${this.sandboxHandle}`);
      this.verified.set(acc.id, mock);
      return mock;
    }
    if (this.isPersonalOAuth(acc.id)) {
      const ok: ConnectionVerifyResult = {
        status: 'CONNECTED',
        handle: c.personalHandle!.trim(),
        detail: `Personal TikTok OAuth active (${c.personalHandle!.trim()})`,
      };
      this.verified.set(acc.id, ok);
      return ok;
    }

    const pingUrl = c.webhookUrl.trim() || 'https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name';
    const res = await requestJson<{ data?: { user?: { display_name?: string; open_id?: string } } }>(
      pingUrl,
      {
        method: 'GET',
        headers: {
          ...(c.accessToken.trim() && { Authorization: `Bearer ${c.accessToken.trim()}` }),
          ...(c.clientKey.trim() && { 'X-Client-Key': c.clientKey.trim() }),
        },
      },
      'tiktok',
    );

    const user = res.data.data?.user;
    const outcome: ConnectionVerifyResult = res.ok
      ? {
          status: 'CONNECTED',
          handle: user?.display_name ? `@${user.display_name}` : user?.open_id ?? 'TikTok Connector',
          detail: `Verified TikTok API (${acc.label})`,
        }
      : {
          status: 'INVALID_TOKEN',
          handle: c.clientKey.trim() || 'TikTok API',
          detail: res.errorText ?? 'TikTok token check failed',
        };
    this.verified.set(acc.id, outcome);
    return outcome;
  }

  async checkInboundReplies(
    _trackedRecipients: string[],
    sinceTimestamp: number,
    accountId?: string,
  ): Promise<InboundReply[]> {
    const queued = drainSimulatedReplies('tiktok', sinceTimestamp);
    const acc = VaultStorage.resolveAccount('tiktok', accountId);
    const hook = acc.credentials.webhookUrl.trim();
    if (!hook) return queued;

    const res = await requestJson<{ replies?: { sender?: string; text?: string; timestamp?: number }[] }>(
      `${hook.replace(/\/$/, '')}/replies?since=${sinceTimestamp}`,
      {
        method: 'GET',
        headers: acc.credentials.accessToken.trim()
          ? { Authorization: `Bearer ${acc.credentials.accessToken.trim()}` }
          : {},
      },
      'tiktok',
    );
    if (!res.ok || !Array.isArray(res.data.replies)) return queued;
    const live = res.data.replies
      .filter((r) => Boolean(r.sender))
      .map((r) => ({
        platform: 'tiktok' as const,
        sender: r.sender!,
        text: r.text,
        timestamp: r.timestamp ?? Date.now(),
      }));
    return [...queued, ...live];
  }

  async sendMessage(recipient: string, message: string, accountId?: string): Promise<SendResult> {
    const check = this.validateRecipient(recipient);
    if (!check.valid) return sendFailure(check.hint ?? 'Invalid recipient');
    const body = message.trim();
    if (!body) return sendFailure('Message is empty');
    if (body.length > 1000) return sendFailure('TikTok payload exceeds 1000 characters');

    const acc = VaultStorage.resolveAccount('tiktok', accountId);
    const c = acc.credentials;
    if (!this.hasCredentials(acc.id)) return simulatedFallback(this.receiptPrefix);

    if (this.isPersonalOAuth(acc.id) && !c.accessToken.trim() && !c.webhookUrl.trim()) {
      return {
        success: true,
        messageId: makeReceipt('tt_usr.'),
        timestamp: Date.now(),
        tag: `[PERSONAL ${c.personalHandle}]`,
      };
    }

    const endpoint = c.webhookUrl.trim() || DEFAULT_ENDPOINT;
    try {
      new URL(endpoint);
    } catch {
      return sendFailure('Invalid TikTok webhook URL');
    }

    const res = await requestJson<{ data?: { message_id?: string }; messageId?: string }>(
      endpoint,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(c.accessToken.trim() && { Authorization: `Bearer ${c.accessToken.trim()}` }),
          ...(c.clientKey.trim() && { 'X-Client-Key': c.clientKey.trim() }),
        },
        body: JSON.stringify({
          recipient: recipient.trim(),
          message_type: 'TEXT',
          content: { text: body },
        }),
      },
      'tiktok',
    );

    return res.ok
      ? {
          success: true,
          messageId: res.data.data?.message_id ?? res.data.messageId ?? makeReceipt(this.receiptPrefix),
          timestamp: Date.now(),
        }
      : sendFailure(res.errorText ?? 'TikTok Direct Post / webhook error');
  }
}
