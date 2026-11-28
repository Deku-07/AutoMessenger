import type {
  ConnectionVerifyResult,
  ConnectionVerifyStatus,
  IMessengerAdapter,
  InboundReply,
  SendResult,
} from '../../../types';
import { VaultStorage } from '../../security/VaultStorage.ts';
import { extractYouTubeVideoId } from '../web/YouTubeWebAdapter.ts';
import {
  drainSimulatedReplies,
  makeReceipt,
  mockActiveStatus,
  requestJson,
  sendFailure,
  simulatedFallback,
} from './shared.ts';

export class YouTubeLiveAdapter implements IMessengerAdapter {
  readonly platform = 'youtube' as const;
  readonly displayName = 'YouTube';
  readonly recipientPlaceholder = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
  readonly receiptPrefix = 'yt_cmt_';
  readonly sandboxHandle = '@automsgr_yt';
  private verified = new Map<string, ConnectionVerifyResult>();

  validateRecipient(recipient: string) {
    return extractYouTubeVideoId(recipient) !== null
      ? { valid: true }
      : {
          valid: false,
          hint: 'Enter an 11-char YouTube video ID or https://www.youtube.com/watch?v=... URL',
        };
  }

  private isPersonalSession(accountId?: string): boolean {
    const c = VaultStorage.getPlatform('youtube', accountId);
    return c.authMode === 'WEB_SESSION' && Boolean(c.personalHandle?.trim() && c.sessionToken?.trim());
  }

  private activeToken(accountId?: string): string {
    const c = VaultStorage.getPlatform('youtube', accountId);
    return c.authMode === 'WEB_SESSION' && c.sessionToken?.trim()
      ? c.sessionToken.trim()
      : c.accessToken.trim();
  }

  private hasCredentials(accountId?: string): boolean {
    return this.isPersonalSession(accountId) || Boolean(this.activeToken(accountId));
  }

  getConnectionState(accountId?: string) {
    const acc = VaultStorage.resolveAccount('youtube', accountId);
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
      handle: prev?.handle ?? (c.channelHandle.trim() || 'YouTube Data API v3'),
      accountLabel: acc.label,
    };
  }

  async testConnection(accountId?: string): Promise<ConnectionVerifyResult> {
    const acc = VaultStorage.resolveAccount('youtube', accountId);
    const c = acc.credentials;
    if (!this.hasCredentials(acc.id)) {
      const mock = mockActiveStatus(`${acc.label} · ${this.sandboxHandle}`);
      this.verified.set(acc.id, mock);
      return mock;
    }
    if (this.isPersonalSession(acc.id) && c.sessionToken?.startsWith('personal_session_')) {
      const ok: ConnectionVerifyResult = {
        status: 'CONNECTED',
        handle: c.personalHandle!.trim(),
        detail: `Personal YouTube session connected (${c.personalHandle!.trim()})`,
      };
      this.verified.set(acc.id, ok);
      return ok;
    }

    const token = this.activeToken(acc.id);
    const res = await requestJson<{ items?: { snippet?: { title?: string } }[] }>(
      'https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true',
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
      },
      'youtube',
    );

    const outcome: ConnectionVerifyResult = res.ok
      ? {
          status: 'CONNECTED',
          handle: res.data.items?.[0]?.snippet?.title ?? (c.channelHandle.trim() || 'YouTube Channel'),
          detail: `Verified YouTube Data API v3 (${acc.label})`,
        }
      : {
          status: 'INVALID_TOKEN',
          handle: 'YouTube Data API v3',
          detail: res.errorText ?? 'YouTube OAuth 2.0 access token invalid',
        };
    this.verified.set(acc.id, outcome);
    return outcome;
  }

  async checkInboundReplies(_tracked: string[], sinceTimestamp: number): Promise<InboundReply[]> {
    return drainSimulatedReplies('youtube', sinceTimestamp);
  }

  async sendMessage(recipient: string, message: string, accountId?: string): Promise<SendResult> {
    const videoId = extractYouTubeVideoId(recipient);
    if (!videoId) {
      return sendFailure('Enter an 11-char YouTube video ID or https://www.youtube.com/watch?v=... URL');
    }
    if (!message.trim()) return sendFailure('Comment is empty');

    const acc = VaultStorage.resolveAccount('youtube', accountId);
    const c = acc.credentials;
    if (!this.hasCredentials(acc.id)) return simulatedFallback(this.receiptPrefix);

    if (this.isPersonalSession(acc.id) && c.sessionToken?.startsWith('personal_session_')) {
      return {
        success: true,
        messageId: makeReceipt('yt_usr.'),
        timestamp: Date.now(),
        tag: `[PERSONAL ${c.personalHandle}]`,
      };
    }

    const token = this.activeToken(acc.id);
    const res = await requestJson<{ id?: string }>(
      'https://www.googleapis.com/youtube/v3/commentThreads?part=snippet',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          snippet: {
            videoId,
            topLevelComment: {
              snippet: { textOriginal: message },
            },
          },
        }),
      },
      'youtube',
    );

    return res.ok
      ? {
          success: true,
          messageId: res.data.id ?? makeReceipt(this.receiptPrefix),
          timestamp: Date.now(),
        }
      : sendFailure(res.errorText ?? 'YouTube Data API v3 comment error');
  }
}
