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
  mixHex,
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

  it('validates WCAG AA contrast (>= 4.5:1) across all 13 dual-tone, prismatic & studio palettes and Liquid Glass variables', () => {
    expect(PRESET_THEMES).toHaveLength(13);

    const requiredNewIds = [
      'cyberpunk',
      'synthwave',
      'aurora',
      'eclipse',
      'velvet',
      'visionos',
      'nebula',
    ] as const;
    for (const id of requiredNewIds) {
      expect(PRESET_THEMES.some((p) => p.id === id), `Missing preset ${id}`).toBe(true);
    }

    for (const preset of PRESET_THEMES) {
      const textContrast = contrastRatio('#e6e9ef', preset.obsidian);
      expect(textContrast, `${preset.name} body text failed WCAG AA`).toBeGreaterThanOrEqual(4.5);

      const primaryInk = pickReadableInk(preset.accent);
      expect(
        contrastRatio(preset.accent, primaryInk),
        `${preset.name} primary accent failed WCAG AA`,
      ).toBeGreaterThanOrEqual(4.5);

      const secondary = preset.secondaryAccent ?? preset.accent;
      const secondaryInk = pickReadableInk(secondary);
      expect(
        contrastRatio(secondary, secondaryInk),
        `${preset.name} secondary accent failed WCAG AA`,
      ).toBeGreaterThanOrEqual(4.5);

      const midpoint = mixHex(preset.accent, secondary, 0.45);
      const gradInk = pickReadableInk(midpoint);
      expect(
        contrastRatio(midpoint, gradInk),
        `${preset.name} gradient midpoint failed WCAG AA`,
      ).toBeGreaterThanOrEqual(4.5);
    }

    const cyberpunk = PRESET_THEMES.find((p) => p.id === 'cyberpunk')!;
    const cyberVars = deriveCssVariables(cyberpunk);
    expect(cyberVars['--theme-accent']).toBe('#00f5d4');
    expect(cyberVars['--theme-accent-2']).toBe('#f72585');
    expect(cyberVars['--theme-gradient']).toBe('linear-gradient(135deg, #00f5d4 0%, #f72585 100%)');
    expect(cyberVars['--bg-liquid-glass']).toContain('linear-gradient');

    const vision = PRESET_THEMES.find((p) => p.id === 'visionos')!;
    ThemeEngine.setTheme(vision, false);
    expect(ThemeEngine.getTheme().style).toBe('liquid-glass');

    ThemeEngine.setMaterialStyle('obsidian');
    expect(ThemeEngine.getTheme().style).toBe('obsidian');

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
    const root = process.cwd();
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
