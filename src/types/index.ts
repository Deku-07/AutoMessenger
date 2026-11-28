export type PlatformType =
  | 'whatsapp'
  | 'instagram'
  | 'facebook'
  | 'tiktok'
  | 'x'
  | 'gmail'
  | 'youtube';
export type ScheduleMode = 'SPECIFIC_TIME' | 'INTERVAL' | 'BURST_N';
export type JobStatus = 'SCHEDULED' | 'RUNNING' | 'RETRYING' | 'COMPLETED' | 'PAUSED' | 'FAILED';
export type ConnectionVerifyStatus = 'CONNECTED' | 'INVALID_TOKEN' | 'MOCK_ACTIVE';
export type DispatchEngineMode = 'EMBEDDED_WEB' | 'DEEP_LINK' | 'DEVELOPER_API';
export type CopilotTone = 'casual' | 'professional' | 'direct' | 'persuasive';
export type AIProviderType = 'LOCAL_HEURISTIC' | 'GEMINI' | 'OPENAI';
export type DelayUnit = 'minutes' | 'hours' | 'days';

export const ROTATE_ALL_ACCOUNTS = 'ROTATE_ALL' as const;

export interface ExecutionLog {
  id: string;
  timestamp: number;
  attemptNumber: number;
  status: 'DELIVERED' | 'FAILED';
  platform: PlatformType;
  recipient: string;
  detail: string;
  receiptId?: string;
  accountId?: string;
  accountLabel?: string;
}

export interface TimeWindowConfig {
  enabled: boolean;
  startHour: number; // 0–23 local hour, e.g. 13 (1:00 PM)
  endHour: number;   // 0–23 local hour, e.g. 15 (3:00 PM)
}

export type SequenceVariable =
  | {
      name: string;            // e.g. "V1"
      type: 'number';          // Arithmetic series (Excel Series Fill)
      start: number;           // e.g. 1
      step: number;            // e.g. +1 (or +5, +N)
    }
  | {
      name: string;            // e.g. "V2"
      type: 'list';            // List sequence (Excel Custom List Fill)
      items: string[];         // e.g. ["phone", "PC", "car"]
      mode: 'cycle' | 'clamp'; // 'cycle' repeats the list, 'clamp' stays on last item
    };

export interface ChannelWatcher {
  id: string;
  channelHandleOrId: string;    // e.g. "@mkbhd" or "UCBJycsmduP0T55RkBJJ43DQ"
  channelTitle: string;
  channelId?: string;           // Resolved UC... channel ID
  avatarUrl?: string;           // Channel avatar or preview thumbnail URL
  commentTemplate: string;      // Spintax supported: "{Great video!|Loved this breakdown!} {title}"
  enabled: boolean;
  delaySeconds: number;         // Jitter delay (e.g. 15-45s) after upload
  lastSeenVideoId?: string;
  lastSeenVideoTitle?: string;
  lastCheckedAt?: number;
  commentedVideoIds: string[];  // History deduplication
  pollIntervalMinutes: number;  // Default 1m or 2m
}

export interface ScheduledJob {
  id: string;
  watcherId?: string;            // Optional ChannelWatcher ID that triggered this auto-comment
  videoTitle?: string;           // Optional YouTube video title metadata
  sequenceId?: string;           // Shared UUID linking multi-step drip jobs
  stepIndex?: number;            // 1-based step position in a drip sequence
  totalSteps?: number;           // Total steps in the drip sequence
  platform: PlatformType;
  accountId?: string;            // Specific PlatformAccount UUID or 'ROTATE_ALL'
  accountLabel?: string;         // Display label of pinned account or 'Rotate all'
  recipient: string;
  subject?: string;
  message: string;
  mode: ScheduleMode;
  targetTimestamp: number;       // Exact epoch ms (e.g., Dec 26 2026 00:00:00)
  intervalMinutes: number;       // e.g., 60 for every hour (0 if not interval)
  maxRepeats: number;            // "n" times to deliver (e.g., 3)
  jitterPercent?: number;        // Optional ±% timing humanization (e.g., 10, 15, 25)
  timeWindow?: TimeWindowConfig; // Optional daily allowed sending hours (e.g., 13:00–15:00)
  sequenceVariables?: SequenceVariable[]; // Optional Excel-style series variables ({V1}, {V2}...)
  stopOnReply?: boolean;         // Auto-stop remaining sequence if recipient replies
  repliedAt?: number;            // Epoch ms when inbound reply was detected
  currentCount: number;          // Delivered count so far
  nextRunTimestamp: number;      // Epoch ms for next execution
  status: JobStatus;
  logs: ExecutionLog[];
  createdAt: number;
}

/** What a caller supplies to create a job; the engine fills in the rest. */
export type JobDraft = Pick<
  ScheduledJob,
  'platform' | 'recipient' | 'message' | 'mode' | 'targetTimestamp' | 'intervalMinutes' | 'maxRepeats'
> & {
  subject?: string;
  watcherId?: string;
  videoTitle?: string;
  jitterPercent?: number;
  timeWindow?: TimeWindowConfig;
  sequenceVariables?: SequenceVariable[];
  stopOnReply?: boolean;
  accountId?: string;
  accountLabel?: string;
  sequenceId?: string;
  stepIndex?: number;
  totalSteps?: number;
};

export interface DripStepDraft {
  id: string;
  delayValue: number;
  delayUnit: DelayUnit;
  message: string;
  onlyIfNoReply: boolean;
}

export interface AssistantSettings {
  provider: AIProviderType;
  geminiApiKey: string;
  openaiApiKey: string;
  localApiToken: string;
  localApiPort: number;
}

export interface PlatformProxyConfig {
  enabled: boolean;
  proxyUrl: string;              // e.g. socks5://user:pass@host:1080 or http://proxy:8080
  customGatewayUrl: string;      // e.g. https://tiktok-relay.yourname.workers.dev
  fallbackToDirect: boolean;     // Auto-fallback to direct upstream if relay fails (host VPN active)
}

export interface ProxySettingsMap {
  whatsapp: PlatformProxyConfig;
  instagram: PlatformProxyConfig;
  facebook: PlatformProxyConfig;
  tiktok: PlatformProxyConfig;
  x: PlatformProxyConfig;
  gmail: PlatformProxyConfig;
  youtube: PlatformProxyConfig;
}

export interface WebSessionRecord {
  connected: boolean;
  handle: string;
  connectedAt?: number;
}

export interface SavedRecipient {
  id: string; // uuid
  name: string; // e.g. "A1", "Alex"
  notes?: string;
  platforms: Partial<Record<PlatformType, string>>; // e.g. { whatsapp: '+14155550123', instagram: '@a1_handle' }
  createdAt: number;
  updatedAt: number;
}

export interface InboundReply {
  platform: PlatformType;
  sender: string;
  text?: string;
  timestamp: number;
}

export interface SendDispatchOptions {
  subject?: string;
  checkReplyBeforeSend?: boolean;
  jobCreatedAt?: number;
  hasSentPriorRun?: boolean;
}

export interface SendResult {
  success: boolean;
  replied?: boolean;
  messageId?: string;
  error?: string;
  timestamp: number;
  simulated?: boolean;
  tag?: string;
}

export interface ConnectionVerifyResult {
  status: ConnectionVerifyStatus;
  handle: string;
  detail: string;
}

export interface WhatsAppCredentials {
  authMode: 'CLOUD_API' | 'WEB_QR';
  phoneNumberId: string;
  accessToken: string;
  qrSessionActive: boolean;
  qrSessionHandle: string;
  qrPairedAt?: number;
}

export interface InstagramCredentials {
  authMode?: 'GRAPH_API' | 'PERSONAL_SESSION';
  accountId: string;
  accessToken: string;
  personalHandle?: string;
  sessionToken?: string;
}

export interface FacebookCredentials {
  authMode?: 'PAGE_API' | 'PERSONAL_OAUTH';
  pageId: string;
  pageAccessToken: string;
  personalName?: string;
  userAccessToken?: string;
}

export interface TikTokCredentials {
  authMode?: 'BUSINESS_API' | 'USER_OAUTH';
  clientKey: string;
  clientSecret: string;
  accessToken: string;
  webhookUrl: string;
  personalHandle?: string;
  userOAuthToken?: string;
}

export interface XCredentials {
  authMode?: 'API_KEYS' | 'OAUTH2_PKCE';
  apiKey: string;
  apiSecret: string;
  bearerToken: string;
  oauthClientId: string;
  oauthClientSecret: string;
  personalHandle?: string;
  pkceAccessToken?: string;
}

export interface GmailCredentials {
  authMode?: 'GMAIL_API' | 'WEB_SESSION';
  emailAddress: string;
  accessToken: string;
  personalEmail?: string;
  sessionToken?: string;
}

export interface YouTubeCredentials {
  authMode?: 'YOUTUBE_API' | 'WEB_SESSION';
  channelHandle: string;
  accessToken: string;
  personalHandle?: string;
  sessionToken?: string;
}

export interface PlatformCredentialsMap {
  whatsapp: WhatsAppCredentials;
  instagram: InstagramCredentials;
  facebook: FacebookCredentials;
  tiktok: TikTokCredentials;
  x: XCredentials;
  gmail: GmailCredentials;
  youtube: YouTubeCredentials;
}

export interface PlatformAccount<T = unknown> {
  id: string;
  label: string;
  isDefault: boolean;
  credentials: T;
}

export type VaultCredentials = {
  [K in PlatformType]: PlatformAccount<PlatformCredentialsMap[K]>[];
};

export interface IMessengerAdapter {
  platform: PlatformType;
  displayName: string;
  recipientPlaceholder: string;
  validateRecipient(recipient: string): { valid: boolean; hint?: string };
  sendMessage(
    recipient: string,
    message: string,
    accountId?: string,
    opts?: SendDispatchOptions,
  ): Promise<SendResult>;
  testConnection(accountId?: string): Promise<ConnectionVerifyResult>;
  checkInboundReplies?(
    trackedRecipients: string[],
    sinceTimestamp: number,
    accountId?: string,
  ): Promise<InboundReply[]>;
  getConnectionState(accountId?: string): {
    connected: boolean;
    mode: 'SIMULATED' | 'LIVE_API';
    status: ConnectionVerifyStatus;
    handle: string;
    accountLabel?: string;
  };
}
