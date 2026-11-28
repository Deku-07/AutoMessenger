import { beforeEach, describe, expect, it } from 'vitest';

const backingStore = new Map<string, string>();
(globalThis as Record<string, unknown>).localStorage = {
  getItem: (k: string) => backingStore.get(k) ?? null,
  setItem: (k: string, v: string) => void backingStore.set(k, v),
  removeItem: (k: string) => void backingStore.delete(k),
  clear: () => backingStore.clear(),
};

const fsMod = 'node:fs';
const { existsSync, readFileSync } = (await import(/* @vite-ignore */ fsMod)) as {
  existsSync: (p: string) => boolean;
  readFileSync: (p: string) => { toString(enc?: string): string };
};

const {
  PRESET_THEMES,
  ThemeEngine,
  contrastRatio,
  deriveCssVariables,
  pickReadableInk,
} = await import('../core/theme/ThemeEngine.ts');
const { buildPersonalOAuthUrl, buildQrMatrix, generatePkcePair } = await import(
  '../core/auth/PersonalAuthService.ts'
);
const { LiveAdapterRegistry } = await import('../core/adapters/PlatformAdapters.ts');
const { VaultStorage, emptyVault } = await import('../core/security/VaultStorage.ts');

describe('ThemeEngine, Personal Account Logins & Android Target', () => {
  beforeEach(async () => {
    backingStore.clear();
    await VaultStorage.setPassphrase(null);
    await VaultStorage.save(emptyVault());
    ThemeEngine.reset();
  });

  it('validates WCAG AA contrast (>= 4.5:1) across all 6 preset palettes and persists custom themes', () => {
    expect(PRESET_THEMES).toHaveLength(6);
    for (const preset of PRESET_THEMES) {
      const textContrast = contrastRatio('#e6e9ef', preset.obsidian);
      expect(textContrast, `${preset.name} failed WCAG AA`).toBeGreaterThanOrEqual(4.5);

      const ink = pickReadableInk(preset.accent);
      expect(contrastRatio(preset.accent, ink)).toBeGreaterThanOrEqual(4.5);
    }

    const sapphire = PRESET_THEMES.find((p) => p.id === 'sapphire')!;
    ThemeEngine.setTheme(sapphire, false);
    expect(ThemeEngine.getTheme().id).toBe('sapphire');
    expect(backingStore.get('auto_messenger_theme_v1')).toContain('#0a1128');

    const vars = deriveCssVariables(sapphire);
    expect(vars['--obsidian']).toBe('#0a1128');
    expect(vars['--theme-accent']).toBe('#00f2fe');
  });

  it('generates RFC 7636 S256 PKCE challenges, QR Finder matrices, and dispatches via personal sessions', async () => {
    const pkce = await generatePkcePair();
    expect(pkce.verifier.length).toBeGreaterThanOrEqual(40);
    expect(pkce.challenge.length).toBeGreaterThanOrEqual(40);
    expect(pkce.challenge).not.toBe(pkce.verifier);

    const xUrl = buildPersonalOAuthUrl({
      platform: 'x',
      clientId: 'my_x_client_id',
      redirectUri: 'http://localhost:5173/oauth/callback',
      pkce,
    });
    expect(xUrl).toContain('code_challenge_method=S256');
    expect(xUrl).toContain(`code_challenge=${encodeURIComponent(pkce.challenge)}`);

    const qr = buildQrMatrix('wa-test-session');
    expect(qr).toHaveLength(21);
    expect(qr[0]?.[0]).toBe(true); // Top-left QR finder corner
    expect(qr[0]?.[20]).toBe(true); // Top-right QR finder corner
    expect(qr[20]?.[0]).toBe(true); // Bottom-left QR finder corner

    // Connect personal X PKCE session & verify connected state + dispatch
    await VaultStorage.updatePlatform('x', {
      authMode: 'OAUTH2_PKCE',
      apiKey: '',
      apiSecret: '',
      bearerToken: '',
      oauthClientId: 'cid',
      oauthClientSecret: '',
      personalHandle: '@personal_sender',
      pkceAccessToken: 'personal_session_abc123',
    });

    const xVerify = await LiveAdapterRegistry.x.testConnection();
    expect(xVerify.status).toBe('CONNECTED');
    expect(xVerify.handle).toBe('@personal_sender');

    const xSend = await LiveAdapterRegistry.x.sendMessage('@friend', 'Sent from my personal X');
    expect(xSend.success).toBe(true);
    expect(xSend.tag).toContain('@personal_sender');
  });

  it('verifies Tauri v2 Android mobile entry point and AndroidManifest permissions', () => {
    const root = 'C:/Users/DEKU/Documents/Apps/AutoMessenger';
    const cargo = readFileSync(`${root}/src-tauri/Cargo.toml`).toString('utf8');
    expect(cargo).toContain('crate-type = ["staticlib", "cdylib", "rlib"]');

    const libRs = readFileSync(`${root}/src-tauri/src/lib.rs`).toString('utf8');
    expect(libRs).toContain('#[cfg_attr(mobile, tauri::mobile_entry_point)]');

    const manifestPath = `${root}/src-tauri/gen/android/app/src/main/AndroidManifest.xml`;
    expect(existsSync(manifestPath)).toBe(true);
    const manifest = readFileSync(manifestPath).toString('utf8');
    expect(manifest).toContain('android.permission.INTERNET');
    expect(manifest).toContain('android.permission.WAKE_LOCK');
    expect(manifest).toContain('android.permission.POST_NOTIFICATIONS');
  });
});
