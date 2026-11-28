import type { ConnectionVerifyResult, InboundReply, PlatformType, SendResult } from '../../../types';
import { rewriteGatewayUrl, shouldFallbackToDirect, validateGatewayUrl, validateProxyUrl } from '../../network/ProxyGateway.ts';
import { VaultStorage } from '../../security/VaultStorage.ts';

export const NO_KEY_TAG = '[SIMULATED - NO API KEY]';
const TIMEOUT_MS = 10_000;

const simulatedReplyInbox: InboundReply[] = [];

export function enqueueSimulatedReply(reply: InboundReply): void {
  simulatedReplyInbox.push(reply);
}

export function drainSimulatedReplies(platform: PlatformType, sinceTimestamp = 0): InboundReply[] {
  const matched: InboundReply[] = [];
  for (let i = simulatedReplyInbox.length - 1; i >= 0; i--) {
    const item = simulatedReplyInbox[i]!;
    if (item.platform === platform && item.timestamp >= sinceTimestamp) {
      matched.push(item);
      simulatedReplyInbox.splice(i, 1);
    }
  }
  return matched.reverse();
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export const makeReceipt = (prefix: string) =>
  prefix + crypto.randomUUID().replace(/-/g, '').slice(0, 20);

export const sendFailure = (error: string): SendResult => ({
  success: false,
  error,
  timestamp: Date.now(),
});

export async function simulatedFallback(prefix: string): Promise<SendResult> {
  await sleep(350 + Math.random() * 250);
  return {
    success: true,
    messageId: makeReceipt(prefix),
    timestamp: Date.now(),
    simulated: true,
    tag: NO_KEY_TAG,
  };
}

async function rawFetchJson<T>(
  url: string,
  init: RequestInit,
): Promise<{ ok: boolean; status: number; data: T; errorText?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    const data = (await res.json().catch(() => ({}))) as T;
    if (!res.ok) {
      const errObj = data as { error?: { message?: string } | string; detail?: string; title?: string };
      const msg =
        (typeof errObj.error === 'object' ? errObj.error?.message : errObj.error) ??
        errObj.detail ??
        errObj.title ??
        `HTTP ${res.status}`;
      return { ok: false, status: res.status, data, errorText: `HTTP ${res.status}: ${msg}` };
    }
    return { ok: true, status: res.status, data };
  } catch (err) {
    const msg =
      err instanceof DOMException && err.name === 'AbortError'
        ? 'Network timeout (10s)'
        : err instanceof Error
          ? err.message
          : String(err);
    return { ok: false, status: 0, data: {} as T, errorText: msg };
  } finally {
    clearTimeout(timer);
  }
}

function inferPlatformFromUrl(url: string): PlatformType | undefined {
  if (url.includes('open.tiktokapis.com')) return 'tiktok';
  if (url.includes('api.twitter.com')) return 'x';
  return undefined;
}

/**
 * Executes an outbound JSON API call, routing via the platform's configured Custom API Gateway
 * or SOCKS5/HTTP proxy relay when enabled, and automatically falling back to a direct connection
 * when `fallbackToDirect` is enabled (e.g. host VPN active or Worker relay offline).
 */
export async function requestJson<T = Record<string, unknown>>(
  url: string,
  init: RequestInit,
  platform?: PlatformType,
): Promise<{ ok: boolean; status: number; data: T; errorText?: string; viaRelay?: boolean }> {
  const resolvedPlatform = platform ?? inferPlatformFromUrl(url);
  const proxyCfg = resolvedPlatform ? VaultStorage.getProxyConfig(resolvedPlatform) : null;

  const hasGateway = Boolean(
    proxyCfg?.enabled &&
      proxyCfg.customGatewayUrl.trim() &&
      validateGatewayUrl(proxyCfg.customGatewayUrl).valid,
  );
  const hasProxy = Boolean(
    proxyCfg?.enabled &&
      proxyCfg.proxyUrl.trim() &&
      validateProxyUrl(proxyCfg.proxyUrl).valid,
  );

  if (proxyCfg && (hasGateway || hasProxy)) {
    let routedUrl = url;
    const mergedHeaders: Record<string, string> = {
      ...(init.headers as Record<string, string> | undefined),
    };

    if (hasGateway) {
      const rewritten = rewriteGatewayUrl(url, proxyCfg.customGatewayUrl);
      routedUrl = rewritten.url;
      Object.assign(mergedHeaders, rewritten.extraHeaders);
    }

    if (hasProxy) {
      mergedHeaders['X-Proxy-URL'] = proxyCfg.proxyUrl.trim();
      // If no custom gateway is set, forward through local companion proxy bridge when available
      if (!hasGateway) {
        const assistant = VaultStorage.getAssistantSettings();
        routedUrl = `http://127.0.0.1:${assistant.localApiPort}/api/v1/proxy/forward`;
        mergedHeaders['X-Target-URL'] = url;
        mergedHeaders.Authorization = `Bearer ${assistant.localApiToken}`;
      }
    }

    const routedRes = await rawFetchJson<T>(routedUrl, {
      ...init,
      headers: mergedHeaders,
    });

    if (routedRes.ok || !shouldFallbackToDirect(proxyCfg, routedRes.status)) {
      return { ...routedRes, viaRelay: true };
    }

    // Automatic fallback to standard direct connection (e.g. host VPN active)
    const directRes = await rawFetchJson<T>(url, init);
    return { ...directRes, viaRelay: false };
  }

  return rawFetchJson<T>(url, init);
}

export const mockActiveStatus = (handle: string): ConnectionVerifyResult => ({
  status: 'MOCK_ACTIVE',
  handle,
  detail: `No API key configured · fallback active ${NO_KEY_TAG}`,
});
