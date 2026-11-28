# Auto Messenger

Cross-platform scheduled message dispatcher for **WhatsApp, Instagram, Facebook, TikTok, and X (Twitter)**, built with React 19, TypeScript, Vite, Tailwind CSS v4, GSAP, and Tauri v2 on a dark obsidian (`#0c1017`) Glass-Neumorphic surface.

---

## 1. Quickstart

```bash
# Install dependencies
npm install

# Start Vite dev server (http://localhost:5173)
npm run dev

# Build production bundle + PWA shell into dist/
npm run build

# Preview production PWA locally (supports 1-click "Install App" in Edge/Chrome/Brave)
npm run preview

# Run linter, unit test suite, or standalone Local REST API (:3088)
npm run lint
npm run test
npm run api
```

### Desktop Installation Options
1. **1-Click Desktop PWA (Zero Rust Setup)** — Run `npm run build && npm run preview`, open the URL in Microsoft Edge, Chrome, or Brave, and click **Install Auto Messenger** in the address bar. Runs in a standalone `#0c1017` window with offline shell caching (`public/manifest.json` + `public/sw.js`) and an unthrottled background Web Worker ticker.
2. **Native Tauri v2 Installer (`.exe` / `.msi` / `.dmg` / `.AppImage`)** — Push a `v*` Git tag to trigger `.github/workflows/release.yml`, or install Rust locally (`winget install Rustlang.Rustup`) and run `npx @tauri-apps/cli build` to compile native installers with close-to-tray persistence and Windows startup autostart.
3. **Android Mobile Build (`src-tauri/gen/android/`)** — Configured with `#[cfg_attr(mobile, tauri::mobile_entry_point)]` in `src-tauri/src/lib.rs`, `AndroidManifest.xml` (`INTERNET`, `WAKE_LOCK`, `POST_NOTIFICATIONS`), and a `360px–428px` touch-friendly mobile bottom navigation bar (`npx @tauri-apps/cli android build`).
4. **Zero-API Embedded Browser Sessions (Default Engine)** — Defaults to `EMBEDDED_WEB` mode so anyone can click **Web sessions** in the header, sign into WhatsApp Web, Instagram Direct, Facebook Messenger, TikTok Messages, or X Messages inside a persistent isolated Tauri WebView (`src-tauri/src/session.rs`), and dispatch hands-free without developer API keys. Switch anytime between **Embedded Web**, **Deep Link** (click-to-chat + clipboard fallback), and **Developer API** (official Cloud/Graph/v2 tokens).
5. **Theme Customizer** — Click **Themes** in the header to switch between 6 WCAG AA-verified studio palettes (*Obsidian Dark*, *Sapphire Drift*, *Amethyst Neon*, *Emerald Matrix*, *Crimson Ember*, *Solar Gold*) or custom color tokens.

---

## 2. Architecture & Zero-Knowledge Security Model

- **Scheduler State Machine (`src/core/scheduler/SchedulerEngine.ts`)** — Deterministic `1000ms` loop driven by an unthrottled Web Worker (`ticker.worker.ts`) in browsers and a background tray daemon in Tauri. Supports **Specific Time**, **Recurring Interval**, **Burst `n`** (`1.5s` stagger), **Multi-Step Drip Sequences** (`Step 1..N` with conditional *Stop on Reply*), `±10%–25%` anti-spam humanize jitter, and exponential backoff retries (`min(2^attempt * 2s, 60s)`, max 3 retries before `FAILED`).
- **Multi-Account Dual-Mode Adapters (`src/core/adapters/`)** — Unlimited sender profiles per platform with **Round-Robin / Rotate All Accounts** distribution. Routes through live Meta Graph, Messenger, TikTok Business, and X v2 APIs when credentials exist, or gracefully falls back to `MockAdapter` tagged `[SIMULATED - NO API KEY]`.
- **Zero-Knowledge AES-256-GCM Vault (`src/core/security/VaultStorage.ts` & `BackupManager.ts`)** — All platform tokens, proxy URLs, and optional Gemini/OpenAI keys live locally in `auto_messenger_vault_v1`. Setting a master passphrase derives a 256-bit AES-GCM key via Web Crypto `PBKDF2-SHA256` (`100,000` iterations + random 16-byte salt & 12-byte IV) so plaintext secrets never touch disk. Cross-device `.automsg` backups use `120,000` PBKDF2 iterations with **merge** or **overwrite** restore.

---

## 3. Spintax & Dynamic Variable Reference

Every single-send, recurring, bulk CSV, or multi-step drip message resolves nested Spintax and runtime variables (`src/core/templates/SpintaxEngine.ts`):

| Syntax | Behavior | Example |
| :--- | :--- | :--- |
| `{Option A\|Option B\|Option C}` | Picks one branch per recipient (low-discrepancy spread in bulk mode) | `{Hello\|Hi\|Hey} there` |
| `{A\|{B1\|B2}}` | Arbitrary nested Spintax groups | `{Hi\|Hey {friend\|partner}}` |
| `{recipient}` | Target phone number, `@handle`, or Page-scoped ID | `Checking in, {recipient}` |
| `{date}` | Delivery-time localized date | `Scheduled for {date}` |
| `{time}` | Delivery-time localized clock time | `Sent at {time}` |
| `{random_id}` | 6-character alphanumeric reference token | `Ref #{random_id}` |

Use the **Co-pilot** button above the message box to draft multi-permutation Spintax in *Casual*, *Professional*, *Direct*, or *Persuasive* tones (offline heuristics by default, or live Gemini / OpenAI when configured in the Vault).

---

## 4. Regional Proxy & TikTok Gateway Relay Guide

For regions where ISP DNS/IP blocks restrict upstream endpoints (such as `open.tiktokapis.com`):

1. Click **Vault** in the top header and select the **TikTok** (or other platform) tab.
2. Under **Geo-proxy & gateway relay**, toggle **Relay ON**:
   - **Custom API Gateway (Recommended for Cloudflare Workers)** — Enter your Worker base URL, e.g. `https://tiktok-relay.yourname.workers.dev`. Auto Messenger rewrites outbound paths (`.../v2/business/message/send/`) onto your gateway and attaches `X-Upstream-Origin` and `X-Target-URL` headers.
   - **SOCKS5 / HTTP Proxy** — Enter `socks5://user:pass@127.0.0.1:1080` or `http://127.0.0.1:7890` to tunnel via your local proxy daemon.
3. Keep **VPN fallback: ON** enabled so if your relay is offline while a system-wide host VPN is active, dispatches automatically fall back to direct upstream connections without dropping queued jobs.

---

## 5. Local REST API (`127.0.0.1:3088`) & Environment Variables

External workflows (n8n, Make, Python, `curl`) can queue messages or push inbound reply webhooks using your Vault Bearer token (`npm run api` or embedded inside the Tauri desktop app):

```bash
# Queue a message
curl -X POST http://127.0.0.1:3088/api/v1/jobs/schedule \
  -H "Authorization: Bearer automsg_local_dev_token" \
  -H "Content-Type: application/json" \
  -d '{"platform":"whatsapp","recipient":"+14155550123","message":"{Hi|Hello} {recipient}","runAt":"2026-12-26T00:00:00Z"}'

# Read live queue telemetry
curl http://127.0.0.1:3088/api/v1/jobs/status \
  -H "Authorization: Bearer automsg_local_dev_token"
```

Optional `.env` defaults (never commit secrets):

| Platform / Service | Environment Variables |
| :--- | :--- |
| **WhatsApp Cloud API** | `VITE_WHATSAPP_PHONE_ID`, `VITE_WHATSAPP_ACCESS_TOKEN` |
| **Instagram Graph API** | `VITE_INSTAGRAM_ACCOUNT_ID`, `VITE_INSTAGRAM_ACCESS_TOKEN` |
| **Facebook Messenger** | `VITE_FACEBOOK_PAGE_ID`, `VITE_FACEBOOK_PAGE_TOKEN` |
| **TikTok Business / Relay** | `VITE_TIKTOK_CLIENT_KEY`, `VITE_TIKTOK_CLIENT_SECRET`, `VITE_TIKTOK_ACCESS_TOKEN`, `VITE_TIKTOK_GATEWAY_URL`, `VITE_TIKTOK_PROXY_URL` |
| **X (Twitter) API v2** | `VITE_X_API_KEY`, `VITE_X_API_SECRET`, `VITE_X_BEARER_TOKEN`, `VITE_X_CLIENT_ID`, `VITE_X_CLIENT_SECRET` |
| **AI Co-Pilot & Local API** | `VITE_GEMINI_API_KEY`, `VITE_OPENAI_API_KEY`, `VITE_LOCAL_API_TOKEN` |
