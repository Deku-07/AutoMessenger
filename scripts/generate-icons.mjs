// Zero-dependency multi-resolution icon generator for Tauri v2 (`src-tauri/icons/`) and PWA (`public/icons/`)
// Produces:
// - src-tauri/icons/icon.ico (16x16, 32x32, 48x48, 64x64, 256x256 multi-resolution ICO)
// - src-tauri/icons/icon.png (512x512 master)
// - src-tauri/icons/32x32.png, 128x128.png, 128x128@2x.png
// - src-tauri/icons/Square30x30Logo.png, Square150x150Logo.png, Square310x310Logo.png
// - src-tauri/icons/icon.icns (ic08 256x256 + ic09 512x512)
// - public/icons/icon-192.png, public/icons/icon-512.png, public/favicon.svg
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const tauriIconsDir = resolve(rootDir, 'src-tauri/icons');
const pwaIconsDir = resolve(rootDir, 'public/icons');
mkdirSync(tauriIconsDir, { recursive: true });
mkdirSync(pwaIconsDir, { recursive: true });

const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function renderIconPng(size) {
  const stride = size * 4 + 1;
  const raw = Buffer.alloc(stride * size);
  const half = (size - 1) / 2;
  const radius = size * 0.44;
  const corner = size * 0.22;

  for (let y = 0; y < size; y++) {
    const rowOff = y * stride;
    raw[rowOff] = 0;
    for (let x = 0; x < size; x++) {
      const px = rowOff + 1 + x * 4;
      const dx = Math.abs(x - half) - (radius - corner);
      const dy = Math.abs(y - half) - (radius - corner);
      const dist = Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - corner;

      if (dist > 0.6) continue;

      const edgeAlpha = dist > -0.6 ? Math.round(((0.6 - dist) / 1.2) * 255) : 255;
      const shade = 1 - (x + y) / (size * 2);
      let r = Math.round(12 + shade * 14);
      let g = Math.round(16 + shade * 18);
      let b = Math.round(23 + shade * 26);

      const nx = (x / size) * 2 - 1;
      const ny = (y / size) * 2 - 1;
      const diag = Math.abs(ny + nx * 0.85);
      const chevron =
        nx > -0.44 &&
        nx < 0.44 &&
        ny > -0.44 &&
        ny < 0.44 &&
        (diag < 0.12 || (Math.abs(nx - 0.18) < 0.09 && ny > -0.35 && ny < 0.18));
      const dotDist = Math.hypot(nx - 0.34, ny + 0.34);

      if (dotDist < 0.14) {
        r = 37;
        g = 211;
        b = 102;
      } else if (chevron) {
        r = 230;
        g = 233;
        b = 239;
      }

      raw[px] = r;
      raw[px + 1] = g;
      raw[px + 2] = b;
      raw[px + 3] = edgeAlpha;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

const png16 = renderIconPng(16);
const png30 = renderIconPng(30);
const png32 = renderIconPng(32);
const png48 = renderIconPng(48);
const png64 = renderIconPng(64);
const png128 = renderIconPng(128);
const png150 = renderIconPng(150);
const png192 = renderIconPng(192);
const png256 = renderIconPng(256);
const png310 = renderIconPng(310);
const png512 = renderIconPng(512);

// Tauri icon pack
writeFileSync(resolve(tauriIconsDir, '32x32.png'), png32);
writeFileSync(resolve(tauriIconsDir, '128x128.png'), png128);
writeFileSync(resolve(tauriIconsDir, '128x128@2x.png'), png256);
writeFileSync(resolve(tauriIconsDir, 'icon.png'), png512);
writeFileSync(resolve(tauriIconsDir, 'Square30x30Logo.png'), png30);
writeFileSync(resolve(tauriIconsDir, 'Square150x150Logo.png'), png150);
writeFileSync(resolve(tauriIconsDir, 'Square310x310Logo.png'), png310);

// Multi-resolution Windows .ico (16x16, 32x32, 48x48, 64x64, 256x256)
const icoFrames = [
  { w: 16, h: 16, data: png16 },
  { w: 32, h: 32, data: png32 },
  { w: 48, h: 48, data: png48 },
  { w: 64, h: 64, data: png64 },
  { w: 0, h: 0, data: png256 }, // 0 represents 256 in ICO header spec
];
const icoHeader = Buffer.alloc(6);
icoHeader.writeUInt16LE(0, 0);
icoHeader.writeUInt16LE(1, 2);
icoHeader.writeUInt16LE(icoFrames.length, 4);

let offset = 6 + icoFrames.length * 16;
const icoDirs = icoFrames.map((f) => {
  const d = Buffer.alloc(16);
  d[0] = f.w;
  d[1] = f.h;
  d.writeUInt16LE(1, 4);
  d.writeUInt16LE(32, 6);
  d.writeUInt32LE(f.data.length, 8);
  d.writeUInt32LE(offset, 12);
  offset += f.data.length;
  return d;
});
writeFileSync(
  resolve(tauriIconsDir, 'icon.ico'),
  Buffer.concat([icoHeader, ...icoDirs, ...icoFrames.map((f) => f.data)]),
);

// macOS .icns ('ic08' 256x256 + 'ic09' 512x512)
function icnsEntry(tag, pngBuf) {
  const hdr = Buffer.alloc(8);
  hdr.write(tag, 0, 4, 'ascii');
  hdr.writeUInt32BE(8 + pngBuf.length, 4);
  return Buffer.concat([hdr, pngBuf]);
}
const ic08 = icnsEntry('ic08', png256);
const ic09 = icnsEntry('ic09', png512);
const icnsTop = Buffer.alloc(8);
icnsTop.write('icns', 0, 4, 'ascii');
icnsTop.writeUInt32BE(8 + ic08.length + ic09.length, 4);
writeFileSync(resolve(tauriIconsDir, 'icon.icns'), Buffer.concat([icnsTop, ic08, ic09]));

// PWA icons + obsidian vector favicon
writeFileSync(resolve(pwaIconsDir, 'icon-192.png'), png192);
writeFileSync(resolve(pwaIconsDir, 'icon-512.png'), png512);

const faviconSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none">
  <rect x="4" y="4" width="56" height="56" rx="14" fill="#0c1017" stroke="rgba(255,255,255,0.12)" stroke-width="2"/>
  <path d="M18 44L44 20M44 20H26M44 20V38" stroke="#e6e9ef" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>
  <circle cx="46" cy="18" r="5" fill="#25d366"/>
</svg>
`;
writeFileSync(resolve(rootDir, 'public/favicon.svg'), faviconSvg, 'utf8');

console.log('Generated Tauri v2 + Windows Store + PWA icon suite.');
