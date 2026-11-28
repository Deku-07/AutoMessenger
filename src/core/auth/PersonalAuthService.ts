import type { PlatformType } from '../../types';

export interface PkcePair {
  verifier: string;
  challenge: string;
  state: string;
}

function toBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Generates RFC 7636 S256 OAuth 2.0 PKCE code_verifier, code_challenge, and CSRF state. */
export async function generatePkcePair(): Promise<PkcePair> {
  const rand = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(32)));
  const stateBytes = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(16)));
  const verifier = toBase64Url(rand);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const challenge = toBase64Url(new Uint8Array(digest));
  return { verifier, challenge, state: toBase64Url(stateBytes) };
}

/** Builds official personal-account OAuth 2.0 / PKCE authorization URLs for browser sign-in. */
export function buildPersonalOAuthUrl(opts: {
  platform: Exclude<PlatformType, 'whatsapp'>;
  clientId: string;
  redirectUri: string;
  pkce: PkcePair;
}): string {
  const client = encodeURIComponent(opts.clientId.trim() || 'automessenger_client');
  const redirect = encodeURIComponent(opts.redirectUri);
  const state = encodeURIComponent(opts.pkce.state);
  const challenge = encodeURIComponent(opts.pkce.challenge);

  switch (opts.platform) {
    case 'x':
      return `https://twitter.com/i/oauth2/authorize?response_type=code&client_id=${client}&redirect_uri=${redirect}&scope=${encodeURIComponent('dm.write dm.read tweet.read users.read offline.access')}&state=${state}&code_challenge=${challenge}&code_challenge_method=S256`;
    case 'instagram':
      return `https://www.instagram.com/oauth/authorize?enable_fb_login=0&force_authentication=1&client_id=${client}&redirect_uri=${redirect}&response_type=code&scope=${encodeURIComponent('instagram_business_basic,instagram_business_manage_messages')}&state=${state}`;
    case 'facebook':
      return `https://www.facebook.com/v21.0/dialog/oauth?client_id=${client}&redirect_uri=${redirect}&response_type=token&scope=${encodeURIComponent('public_profile,pages_messaging,pages_show_list')}&state=${state}`;
    case 'tiktok':
      return `https://www.tiktok.com/v2/auth/authorize/?client_key=${client}&response_type=code&scope=${encodeURIComponent('user.info.basic,im.chat')}&redirect_uri=${redirect}&state=${state}&code_challenge=${challenge}&code_challenge_method=S256`;
    case 'gmail':
      return `https://accounts.google.com/o/oauth2/v2/auth?client_id=${client}&redirect_uri=${redirect}&response_type=code&scope=${encodeURIComponent('https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.readonly')}&access_type=offline&state=${state}&code_challenge=${challenge}&code_challenge_method=S256`;
    case 'youtube':
      return `https://accounts.google.com/o/oauth2/v2/auth?client_id=${client}&redirect_uri=${redirect}&response_type=code&scope=${encodeURIComponent('https://www.googleapis.com/auth/youtube.force-ssl')}&access_type=offline&state=${state}&code_challenge=${challenge}&code_challenge_method=S256`;
  }
}

/**
 * Generates a deterministic 21×21 Version-1 QR Finder + timing + payload matrix
 * from a session seed so the WhatsApp Web QR pairing screen renders crisp SVG modules
 * with zero external QR libraries.
 */
export function buildQrMatrix(seed: string): boolean[][] {
  const size = 21;
  const grid: boolean[][] = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  const reserved: boolean[][] = Array.from({ length: size }, () => Array<boolean>(size).fill(false));

  const placeFinder = (ox: number, oy: number) => {
    for (let dy = -1; dy <= 7; dy++) {
      for (let dx = -1; dx <= 7; dx++) {
        const x = ox + dx;
        const y = oy + dy;
        if (x < 0 || y < 0 || x >= size || y >= size) continue;
        reserved[y]![x] = true;
        const inOuter = dx >= 0 && dx <= 6 && dy >= 0 && dy <= 6 && (dx === 0 || dx === 6 || dy === 0 || dy === 6);
        const inCenter = dx >= 2 && dx <= 4 && dy >= 2 && dy <= 4;
        grid[y]![x] = inOuter || inCenter;
      }
    }
  };

  placeFinder(0, 0);
  placeFinder(size - 7, 0);
  placeFinder(0, size - 7);

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    reserved[6]![i] = true;
    reserved[i]![6] = true;
    grid[6]![i] = i % 2 === 0;
    grid[i]![6] = i % 2 === 0;
  }

  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (reserved[y]![x]) continue;
      hash ^= (x * 374761393 + y * 668265263) >>> 0;
      hash = Math.imul(hash, 2246822519) >>> 0;
      grid[y]![x] = ((hash >>> 15) & 1) === 1;
    }
  }

  return grid;
}
