import type {
  AssistantSettings,
  PlatformAccount,
  PlatformCredentialsMap,
  PlatformProxyConfig,
  PlatformType,
  ProxySettingsMap,
  VaultCredentials,
} from '../../types';

const VAULT_KEY = 'auto_messenger_vault_v1';
const PLATFORM_KEYS: PlatformType[] = [
  'whatsapp',
  'instagram',
  'facebook',
  'tiktok',
  'x',
  'gmail',
  'youtube',
];

interface StoredEnvelope {
  encrypted: boolean;
  salt?: string;
  iv?: string;
  payload: string;
}

const env = ((import.meta as { env?: Record<string, string | undefined> }).env ?? {});

export function defaultPlatformCredentials<K extends PlatformType>(
  platform: K,
  useEnvDefaults = false,
): PlatformCredentialsMap[K] {
  const defaults: PlatformCredentialsMap = {
    whatsapp: {
      authMode: 'CLOUD_API',
      phoneNumberId: useEnvDefaults ? (env.VITE_WHATSAPP_PHONE_ID ?? '') : '',
      accessToken: useEnvDefaults ? (env.VITE_WHATSAPP_ACCESS_TOKEN ?? '') : '',
      qrSessionActive: false,
      qrSessionHandle: '+1 415 555 0199 (Web QR)',
    },
    instagram: {
      accountId: useEnvDefaults ? (env.VITE_INSTAGRAM_ACCOUNT_ID ?? '') : '',
      accessToken: useEnvDefaults ? (env.VITE_INSTAGRAM_ACCESS_TOKEN ?? '') : '',
    },
    facebook: {
      pageId: useEnvDefaults ? (env.VITE_FACEBOOK_PAGE_ID ?? '') : '',
      pageAccessToken: useEnvDefaults ? (env.VITE_FACEBOOK_PAGE_TOKEN ?? '') : '',
    },
    tiktok: {
      clientKey: useEnvDefaults ? (env.VITE_TIKTOK_CLIENT_KEY ?? '') : '',
      clientSecret: useEnvDefaults ? (env.VITE_TIKTOK_CLIENT_SECRET ?? '') : '',
      accessToken: useEnvDefaults ? (env.VITE_TIKTOK_ACCESS_TOKEN ?? '') : '',
      webhookUrl: useEnvDefaults ? (env.VITE_TIKTOK_API_URL ?? '') : '',
    },
    x: {
      apiKey: useEnvDefaults ? (env.VITE_X_API_KEY ?? '') : '',
      apiSecret: useEnvDefaults ? (env.VITE_X_API_SECRET ?? '') : '',
      bearerToken: useEnvDefaults ? (env.VITE_X_BEARER_TOKEN ?? '') : '',
      oauthClientId: useEnvDefaults ? (env.VITE_X_CLIENT_ID ?? '') : '',
      oauthClientSecret: useEnvDefaults ? (env.VITE_X_CLIENT_SECRET ?? '') : '',
    },
    gmail: {
      authMode: 'GMAIL_API',
      emailAddress: useEnvDefaults ? (env.VITE_GMAIL_EMAIL ?? '') : '',
      accessToken: useEnvDefaults ? (env.VITE_GMAIL_ACCESS_TOKEN ?? '') : '',
    },
    youtube: {
      authMode: 'YOUTUBE_API',
      channelHandle: useEnvDefaults ? (env.VITE_YOUTUBE_HANDLE ?? '') : '',
      accessToken: useEnvDefaults ? (env.VITE_YOUTUBE_ACCESS_TOKEN ?? '') : '',
    },
  };
  return defaults[platform];
}

function makeAccount<K extends PlatformType>(
  platform: K,
  label: string,
  isDefault: boolean,
  creds?: Partial<PlatformCredentialsMap[K]>,
  useEnvDefaults = false,
): PlatformAccount<PlatformCredentialsMap[K]> {
  return {
    id: crypto.randomUUID(),
    label,
    isDefault,
    credentials: { ...defaultPlatformCredentials(platform, useEnvDefaults), ...creds },
  };
}

export const emptyVault = (): VaultCredentials => ({
  whatsapp: [makeAccount('whatsapp', 'Primary account', true, undefined, true)],
  instagram: [makeAccount('instagram', 'Primary account', true, undefined, true)],
  facebook: [makeAccount('facebook', 'Primary account', true, undefined, true)],
  tiktok: [makeAccount('tiktok', 'Primary account', true, undefined, true)],
  x: [makeAccount('x', 'Primary account', true, undefined, true)],
  gmail: [makeAccount('gmail', 'Primary account', true, undefined, true)],
  youtube: [makeAccount('youtube', 'Primary account', true, undefined, true)],
});

function normalizePlatformAccounts<K extends PlatformType>(
  p: K,
  entry: unknown,
  fallback: PlatformAccount<PlatformCredentialsMap[K]>[],
): PlatformAccount<PlatformCredentialsMap[K]>[] {
  if (Array.isArray(entry) && entry.length > 0) {
    const normalized: PlatformAccount<PlatformCredentialsMap[K]>[] = entry.map((item, idx) => {
      const acc = item as Partial<PlatformAccount<PlatformCredentialsMap[K]>>;
      return {
        id: acc.id || crypto.randomUUID(),
        label: acc.label?.trim() || `Account ${idx + 1}`,
        isDefault: Boolean(acc.isDefault),
        credentials: {
          ...defaultPlatformCredentials(p),
          ...(acc.credentials ?? {}),
        },
      };
    });
    if (!normalized.some((a) => a.isDefault)) normalized[0]!.isDefault = true;
    return normalized;
  }
  if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
    return [makeAccount(p, 'Primary account', true, entry as Partial<PlatformCredentialsMap[K]>)];
  }
  return fallback;
}

function normalizeVault(raw: unknown): VaultCredentials {
  const base = emptyVault();
  if (!raw || typeof raw !== 'object') return base;
  const record = raw as Record<string, unknown>;

  return {
    whatsapp: normalizePlatformAccounts('whatsapp', record.whatsapp, base.whatsapp),
    instagram: normalizePlatformAccounts('instagram', record.instagram, base.instagram),
    facebook: normalizePlatformAccounts('facebook', record.facebook, base.facebook),
    tiktok: normalizePlatformAccounts('tiktok', record.tiktok, base.tiktok),
    x: normalizePlatformAccounts('x', record.x, base.x),
    gmail: normalizePlatformAccounts('gmail', record.gmail, base.gmail),
    youtube: normalizePlatformAccounts('youtube', record.youtube, base.youtube),
  };
}

const toB64 = (bytes: Uint8Array): string => {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
};

const fromB64 = (b64: string): Uint8Array<ArrayBuffer> => {
  const bin = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

async function deriveKey(passphrase: string, salt: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const raw = new TextEncoder().encode(passphrase);
  const base = await crypto.subtle.importKey('raw', raw, 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 100_000, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export const defaultAssistantSettings = (): AssistantSettings => ({
  provider: 'LOCAL_HEURISTIC',
  geminiApiKey: env.VITE_GEMINI_API_KEY ?? '',
  openaiApiKey: env.VITE_OPENAI_API_KEY ?? '',
  localApiToken: env.VITE_LOCAL_API_TOKEN ?? 'automsg_local_dev_token',
  localApiPort: 3088,
});

function normalizeAssistant(raw: unknown): AssistantSettings {
  const base = defaultAssistantSettings();
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Partial<AssistantSettings>;
  return {
    provider:
      r.provider === 'GEMINI' || r.provider === 'OPENAI' || r.provider === 'LOCAL_HEURISTIC'
        ? r.provider
        : base.provider,
    geminiApiKey: typeof r.geminiApiKey === 'string' ? r.geminiApiKey : base.geminiApiKey,
    openaiApiKey: typeof r.openaiApiKey === 'string' ? r.openaiApiKey : base.openaiApiKey,
    localApiToken:
      typeof r.localApiToken === 'string' && r.localApiToken.trim()
        ? r.localApiToken.trim()
        : base.localApiToken,
    localApiPort: typeof r.localApiPort === 'number' && r.localApiPort > 0 ? r.localApiPort : 3088,
  };
}

export const defaultProxySettings = (): ProxySettingsMap => {
  const item = (): PlatformProxyConfig => ({
    enabled: false,
    proxyUrl: '',
    customGatewayUrl: '',
    fallbackToDirect: true,
  });
  return {
    whatsapp: item(),
    instagram: item(),
    facebook: item(),
    tiktok: {
      enabled: Boolean(env.VITE_TIKTOK_GATEWAY_URL || env.VITE_TIKTOK_PROXY_URL),
      proxyUrl: env.VITE_TIKTOK_PROXY_URL ?? '',
      customGatewayUrl: env.VITE_TIKTOK_GATEWAY_URL ?? '',
      fallbackToDirect: true,
    },
    x: item(),
    gmail: item(),
    youtube: item(),
  };
};

function normalizeProxies(raw: unknown): ProxySettingsMap {
  const base = defaultProxySettings();
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Partial<Record<PlatformType, Partial<PlatformProxyConfig>>>;
  for (const p of PLATFORM_KEYS) {
    const entry = r[p];
    if (entry && typeof entry === 'object') {
      base[p] = {
        enabled: Boolean(entry.enabled),
        proxyUrl: typeof entry.proxyUrl === 'string' ? entry.proxyUrl.trim() : '',
        customGatewayUrl:
          typeof entry.customGatewayUrl === 'string' ? entry.customGatewayUrl.trim() : '',
        fallbackToDirect: entry.fallbackToDirect !== false,
      };
    }
  }
  return base;
}

let cache: VaultCredentials = emptyVault();
let assistantCache: AssistantSettings = defaultAssistantSettings();
let proxyCache: ProxySettingsMap = defaultProxySettings();
let locked = false;
let encrypted = false;
let activePassphrase: string | null = null;
const listeners = new Set<() => void>();

const notify = () => listeners.forEach((fn) => fn());

function readEnvelope(): StoredEnvelope | null {
  if (typeof localStorage === 'undefined') return null;
  const raw = localStorage.getItem(VAULT_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as StoredEnvelope;
  } catch {
    return null;
  }
}

function hydrateInitial() {
  const envData = readEnvelope();
  if (!envData) return;
  encrypted = envData.encrypted;
  if (envData.encrypted) {
    locked = true;
    return;
  }
  try {
    const decoded = new TextDecoder().decode(fromB64(envData.payload));
    const parsed = JSON.parse(decoded) as Record<string, unknown>;
    cache = normalizeVault(parsed);
    assistantCache = normalizeAssistant(parsed.__assistant);
    proxyCache = normalizeProxies(parsed.__proxies);
  } catch {
    cache = emptyVault();
    assistantCache = defaultAssistantSettings();
    proxyCache = defaultProxySettings();
  }
}

hydrateInitial();

async function persist() {
  if (typeof localStorage === 'undefined') return;
  const json = JSON.stringify({ ...cache, __assistant: assistantCache, __proxies: proxyCache });
  if (activePassphrase) {
    const salt = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(16)));
    const iv = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(12)));
    const key = await deriveKey(activePassphrase, salt);
    const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(json));
    const envelope: StoredEnvelope = {
      encrypted: true,
      salt: toB64(salt),
      iv: toB64(iv),
      payload: toB64(new Uint8Array(cipher)),
    };
    encrypted = true;
    localStorage.setItem(VAULT_KEY, JSON.stringify(envelope));
  } else {
    const envelope: StoredEnvelope = {
      encrypted: false,
      payload: toB64(new TextEncoder().encode(json)),
    };
    encrypted = false;
    localStorage.setItem(VAULT_KEY, JSON.stringify(envelope));
  }
}

export const VaultStorage = {
  getAll: (): VaultCredentials => cache,

  getAssistantSettings: (): AssistantSettings => assistantCache,

  getAllProxyConfigs: (): ProxySettingsMap => proxyCache,

  getProxyConfig: (platform: PlatformType): PlatformProxyConfig => proxyCache[platform],

  async saveProxyConfigs(next: ProxySettingsMap): Promise<void> {
    proxyCache = normalizeProxies(next);
    await persist();
    notify();
  },

  async updateProxyConfig(
    platform: PlatformType,
    patch: Partial<PlatformProxyConfig>,
  ): Promise<PlatformProxyConfig> {
    proxyCache = {
      ...proxyCache,
      [platform]: { ...proxyCache[platform], ...patch },
    };
    await persist();
    notify();
    return proxyCache[platform];
  },

  async updateAssistantSettings(patch: Partial<AssistantSettings>): Promise<AssistantSettings> {
    assistantCache = normalizeAssistant({ ...assistantCache, ...patch });
    await persist();
    notify();
    return assistantCache;
  },

  getAccounts: <K extends PlatformType>(platform: K): PlatformAccount<PlatformCredentialsMap[K]>[] =>
    cache[platform],

  resolveAccount: <K extends PlatformType>(
    platform: K,
    accountId?: string,
  ): PlatformAccount<PlatformCredentialsMap[K]> => {
    const list = cache[platform];
    if (accountId) {
      const exact = list.find((a) => a.id === accountId);
      if (exact) return exact;
    }
    return list.find((a) => a.isDefault) ?? list[0] ?? makeAccount(platform, 'Primary account', true);
  },

  getPlatform: <K extends PlatformType>(platform: K, accountId?: string): PlatformCredentialsMap[K] =>
    VaultStorage.resolveAccount(platform, accountId).credentials,

  isLocked: (): boolean => locked,

  isEncrypted: (): boolean => encrypted,

  isNativeKeychainReady: (): boolean =>
    typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window,

  async save(next: VaultCredentials): Promise<void> {
    cache = normalizeVault(next);
    await persist();
    notify();
  },

  async addAccount<K extends PlatformType>(
    platform: K,
    label?: string,
    credentials?: Partial<PlatformCredentialsMap[K]>,
  ): Promise<PlatformAccount<PlatformCredentialsMap[K]>> {
    const list = cache[platform];
    const created = makeAccount(
      platform,
      label?.trim() || `Account #${list.length + 1}`,
      list.length === 0,
      credentials,
    );
    cache = { ...cache, [platform]: [...list, created] };
    await persist();
    notify();
    return created;
  },

  async updateAccount<K extends PlatformType>(
    platform: K,
    id: string,
    patch: { label?: string; isDefault?: boolean; credentials?: PlatformCredentialsMap[K] },
  ): Promise<void> {
    const nextList = cache[platform].map((acc) => {
      if (acc.id !== id) {
        return patch.isDefault ? { ...acc, isDefault: false } : acc;
      }
      return {
        ...acc,
        ...(patch.label !== undefined && { label: patch.label }),
        ...(patch.isDefault !== undefined && { isDefault: patch.isDefault }),
        ...(patch.credentials !== undefined && { credentials: patch.credentials }),
      };
    });
    if (!nextList.some((a) => a.isDefault) && nextList[0]) nextList[0].isDefault = true;
    cache = { ...cache, [platform]: nextList };
    await persist();
    notify();
  },

  async removeAccount(platform: PlatformType, id: string): Promise<void> {
    const filtered = cache[platform].filter((a) => a.id !== id);
    if (filtered.length === 0) {
      cache = { ...cache, [platform]: [makeAccount(platform, 'Primary account', true)] };
    } else {
      if (!filtered.some((a) => a.isDefault)) filtered[0]!.isDefault = true;
      cache = { ...cache, [platform]: filtered };
    }
    await persist();
    notify();
  },

  async updatePlatform<K extends PlatformType>(
    platform: K,
    value: PlatformCredentialsMap[K],
    accountId?: string,
  ): Promise<void> {
    const target = VaultStorage.resolveAccount(platform, accountId);
    await VaultStorage.updateAccount(platform, target.id, { credentials: value });
  },

  async setPassphrase(passphrase: string | null): Promise<void> {
    activePassphrase = passphrase && passphrase.trim() ? passphrase.trim() : null;
    locked = false;
    await persist();
    notify();
  },

  lockSession(): void {
    if (!encrypted) return;
    activePassphrase = null;
    cache = emptyVault();
    assistantCache = defaultAssistantSettings();
    proxyCache = defaultProxySettings();
    locked = true;
    notify();
  },

  async unlock(passphrase: string): Promise<boolean> {
    const envData = readEnvelope();
    if (!envData || !envData.encrypted || !envData.salt || !envData.iv) {
      locked = false;
      notify();
      return true;
    }
    try {
      const key = await deriveKey(passphrase.trim(), fromB64(envData.salt));
      const plain = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: fromB64(envData.iv) },
        key,
        fromB64(envData.payload),
      );
      const parsed = JSON.parse(new TextDecoder().decode(plain)) as Record<string, unknown>;
      cache = normalizeVault(parsed);
      assistantCache = normalizeAssistant(parsed.__assistant);
      proxyCache = normalizeProxies(parsed.__proxies);
      activePassphrase = passphrase.trim();
      locked = false;
      notify();
      return true;
    } catch {
      return false;
    }
  },

  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => void listeners.delete(fn);
  },
};
