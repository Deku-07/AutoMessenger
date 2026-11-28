import { describe, expect, it } from 'vitest';

const fsMod = 'node:fs';
const pathMod = 'node:path';
const { existsSync, readFileSync } = (await import(/* @vite-ignore */ fsMod)) as {
  existsSync: (p: string) => boolean;
  readFileSync: (p: string) => Uint8Array & { toString(enc?: string): string };
};
const { resolve } = (await import(/* @vite-ignore */ pathMod)) as {
  resolve: (...parts: string[]) => string;
};

describe('Stage 7: Tauri Icon Asset Suite & Desktop PWA Manifest', () => {
  const root = 'C:/Users/DEKU/Documents/Apps/AutoMessenger';

  it('verifies all multi-resolution Tauri icons and tauri.conf.json bundle paths exist', () => {
    const requiredIcons = [
      'icon.ico',
      'icon.png',
      'icon.icns',
      '32x32.png',
      '128x128.png',
      '128x128@2x.png',
      'Square30x30Logo.png',
      'Square150x150Logo.png',
      'Square310x310Logo.png',
    ];

    for (const file of requiredIcons) {
      const full = resolve(root, 'src-tauri/icons', file);
      expect(existsSync(full), `Missing src-tauri/icons/${file}`).toBe(true);
      expect(readFileSync(full).length).toBeGreaterThan(100);
    }

    // Verify master icon.png is 512x512 via PNG IHDR width/height bytes (offsets 16..23)
    const masterPng = readFileSync(resolve(root, 'src-tauri/icons/icon.png'));
    const view = new DataView(masterPng.buffer, masterPng.byteOffset, masterPng.byteLength);
    expect(view.getUint32(16)).toBe(512);
    expect(view.getUint32(20)).toBe(512);

    // Verify multi-entry icon.ico has 5 embedded resolutions (offset 4 uint16LE)
    const ico = readFileSync(resolve(root, 'src-tauri/icons/icon.ico'));
    const icoView = new DataView(ico.buffer, ico.byteOffset, ico.byteLength);
    expect(icoView.getUint16(4, true)).toBe(5);

    const tauriConf = JSON.parse(
      readFileSync(resolve(root, 'src-tauri/tauri.conf.json')).toString('utf8'),
    ) as { bundle: { icon: string[] } };
    for (const relPath of tauriConf.bundle.icon) {
      expect(existsSync(resolve(root, 'src-tauri', relPath))).toBe(true);
    }
  });

  it('verifies standalone Desktop PWA manifest and offline service worker exist', () => {
    const manifestRaw = readFileSync(resolve(root, 'public/manifest.json')).toString('utf8');
    const manifest = JSON.parse(manifestRaw) as {
      display: string;
      theme_color: string;
      background_color: string;
      icons: { src: string }[];
    };

    expect(manifest.display).toBe('standalone');
    expect(manifest.theme_color).toBe('#0c1017');
    expect(manifest.background_color).toBe('#0c1017');
    expect(manifest.icons.length).toBeGreaterThanOrEqual(2);

    for (const icon of manifest.icons) {
      expect(existsSync(resolve(root, 'public', icon.src.replace(/^\//, '')))).toBe(true);
    }
    expect(existsSync(resolve(root, 'public/sw.js'))).toBe(true);
  });
});
