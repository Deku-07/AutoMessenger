import type { PlatformProxyConfig } from '../../types';

export type ProxyProtocol = 'socks5' | 'socks5h' | 'http' | 'https';

const PROXY_SCHEMES = new Set<string>(['socks5:', 'socks5h:', 'http:', 'https:']);

export function validateProxyUrl(raw: string): {
  valid: boolean;
  protocol?: ProxyProtocol;
  hint?: string;
} {
  const trimmed = raw.trim();
  if (!trimmed) return { valid: true };
  try {
    const parsed = new URL(trimmed);
    if (!PROXY_SCHEMES.has(parsed.protocol)) {
      return {
        valid: false,
        hint: 'Use socks5://, socks5h://, http://, or https:// proxy URL',
      };
    }
    if (!parsed.hostname) {
      return { valid: false, hint: 'Proxy hostname is missing' };
    }
    return {
      valid: true,
      protocol: parsed.protocol.replace(':', '') as ProxyProtocol,
    };
  } catch {
    return {
      valid: false,
      hint: 'Invalid proxy URL (e.g. socks5://user:pass@127.0.0.1:1080)',
    };
  }
}

export function validateGatewayUrl(raw: string): { valid: boolean; hint?: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { valid: true };
  try {
    const u = new URL(trimmed);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') {
      return { valid: false, hint: 'Gateway base URL must start with https:// or http://' };
    }
    return { valid: true };
  } catch {
    return {
      valid: false,
      hint: 'Invalid gateway URL (e.g. https://tiktok-relay.yourname.workers.dev)',
    };
  }
}

/**
 * Rewrites an upstream API URL onto a custom reverse-proxy / Cloudflare Worker gateway
 * while preserving path + query string and forwarding upstream origin headers.
 */
export function rewriteGatewayUrl(
  upstreamUrl: string,
  customGatewayUrl: string,
): { url: string; extraHeaders: Record<string, string> } {
  const gateway = customGatewayUrl.trim();
  if (!gateway) return { url: upstreamUrl, extraHeaders: {} };

  const target = new URL(upstreamUrl);
  const base = new URL(gateway);
  const basePrefix = base.pathname.replace(/\/$/, '');
  base.pathname = `${basePrefix}${target.pathname}`;
  base.search = target.search;

  return {
    url: base.toString(),
    extraHeaders: {
      'X-Upstream-Origin': target.origin,
      'X-Target-URL': upstreamUrl,
    },
  };
}

/** Returns true if a routed attempt failed due to relay/proxy connectivity rather than upstream auth/payload. */
export function shouldFallbackToDirect(
  cfg: PlatformProxyConfig,
  routedStatus: number,
): boolean {
  if (!cfg.fallbackToDirect) return false;
  // Network/DNS/CORS error (status 0) or reverse-proxy Bad Gateway / Timeout (502, 503, 504, 521-524)
  return routedStatus === 0 || routedStatus === 502 || routedStatus === 503 || routedStatus === 504 || routedStatus >= 520;
}
