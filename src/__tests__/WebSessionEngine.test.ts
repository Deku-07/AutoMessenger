import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
  AdapterRegistry,
  DeepLinkAdapter,
  EmbeddedWebAdapterRegistry,
  LiveAdapterRegistry,
  getEngineMode,
  pickSenderAccount,
  setDemoMode,
  setEngineMode,
} = await import('../core/adapters/PlatformAdapters.ts');
const {
  BrowserBridge,
  PLATFORM_WEB_PORTALS,
  WebSessionStore,
  buildDeepLinkUrl,
} = await import('../core/adapters/web/BrowserBridge.ts');
const { buildWebviewDomScript, executeDomDispatchOnDocument } = await import(
  '../core/adapters/web/domScripts.ts'
);

class MockElement extends EventTarget {
  textContent = '';
  focused = false;
  events: string[] = [];

  constructor() {
    super();
    for (const type of ['beforeinput', 'input', 'mousedown', 'mouseup', 'click', 'keydown']) {
      this.addEventListener(type, () => this.events.push(type));
    }
  }

  focus() {
    this.focused = true;
  }
}

function createMockDocument(map: Record<string, MockElement>): Document {
  return {
    querySelector: (selector: string) => map[selector] ?? null,
  } as unknown as Document;
}

describe('Stage 9: Zero-API Embedded Browser Sessions, DOM Automation & Web Bridge', () => {
  const originalWindow = (globalThis as Record<string, unknown>).window;
  const originalNavigator = (globalThis as Record<string, unknown>).navigator;

  beforeEach(() => {
    backingStore.clear();
    WebSessionStore.reset();
    BrowserBridge.clearToasts();
    setDemoMode(false);
    setEngineMode('EMBEDDED_WEB');
  });

  afterEach(() => {
    if (originalWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      (globalThis as Record<string, unknown>).window = originalWindow;
    }
    if (originalNavigator !== undefined) {
      Object.defineProperty(globalThis, 'navigator', {
        value: originalNavigator,
        configurable: true,
      });
    }
    vi.restoreAllMocks();
  });

  it('defaults to EMBEDDED_WEB and swaps AdapterRegistry cleanly across all 3 engine modes', () => {
    expect(getEngineMode()).toBe('EMBEDDED_WEB');
    expect(AdapterRegistry.whatsapp).toBe(EmbeddedWebAdapterRegistry.whatsapp);
    expect(pickSenderAccount('whatsapp').id).toBe('web_whatsapp');

    setEngineMode('DEEP_LINK');
    expect(getEngineMode()).toBe('DEEP_LINK');
    expect(backingStore.get('auto_messenger_engine_mode_v1')).toBe('DEEP_LINK');
    expect(AdapterRegistry.instagram).toBeInstanceOf(DeepLinkAdapter);
    expect(pickSenderAccount('instagram').id).toBe('dl_instagram');

    setEngineMode('DEVELOPER_API');
    expect(getEngineMode()).toBe('DEVELOPER_API');
    expect(AdapterRegistry.x).toBe(LiveAdapterRegistry.x);
  });

  it('builds DOM specs for all 5 platforms and dispatches InputEvent, MouseEvent & Enter key fallback', () => {
    const wa = EmbeddedWebAdapterRegistry.whatsapp.buildDomSpec('+1 (415) 555-0199', 'Hello WA');
    expect(wa.url).toBe('https://web.whatsapp.com/send?phone=14155550199&text=Hello%20WA');
    expect(wa.spec.skipTextInjection).toBe(true);

    const ig = EmbeddedWebAdapterRegistry.instagram.buildDomSpec('@design.studio', 'Hello IG');
    expect(ig.url).toBe('https://www.instagram.com/design.studio/');

    const fb = EmbeddedWebAdapterRegistry.facebook.buildDomSpec('john.doe.99', 'Hello FB');
    expect(fb.url).toBe('https://www.messenger.com/t/john.doe.99');

    const xSpec = EmbeddedWebAdapterRegistry.x.buildDomSpec('192837465', 'Hello X');
    expect(xSpec.url).toBe('https://x.com/messages/compose?recipient_id=192837465');

    const tt = EmbeddedWebAdapterRegistry.tiktok.buildDomSpec('@creator_hub', 'Hello TT');
    expect(tt.url).toBe('https://www.tiktok.com/messages');

    const serialized = buildWebviewDomScript(ig.spec);
    expect(serialized).toContain('Hello IG');
    expect(serialized).toContain('sent_via_button');
    // Must use atomic execCommand('insertText') without duplicate beforeinput / input events
    expect(serialized).toContain("execCommand('insertText', false, spec.message)");
    expect(serialized).not.toContain('new InputEvent');

    // Case A: Composer + Send button present -> injects text once and clicks Send button
    const composer = new MockElement();
    const sendBtn = new MockElement();
    const docWithBtn = createMockDocument({
      [ig.spec.composerSelectors[0]!]: composer,
      [ig.spec.sendButtonSelectors[0]!]: sendBtn,
    });
    const resBtn = executeDomDispatchOnDocument(docWithBtn, ig.spec);
    expect(resBtn).toEqual({ dispatched: true, method: 'button' });
    expect(composer.focused).toBe(true);
    expect(composer.textContent).toBe('Hello IG');
    expect(composer.events).toEqual(['input']);
    expect(sendBtn.events).toEqual(['mousedown', 'mouseup', 'click']);

    // Case A2: Document with execCommand -> inserts exact message once ("hi", never "hihihi")
    const execCalls: [string, string | undefined][] = [];
    const lexicalComposer = new MockElement();
    const lexicalBtn = new MockElement();
    const docWithExec = {
      querySelector: (selector: string) =>
        selector === ig.spec.composerSelectors[0]
          ? lexicalComposer
          : selector === ig.spec.sendButtonSelectors[0]
            ? lexicalBtn
            : null,
      execCommand: (cmd: string, _ui?: boolean, val?: string) => {
        execCalls.push([cmd, val]);
        if (cmd === 'selectAll') lexicalComposer.textContent = '';
        if (cmd === 'insertText' && val) lexicalComposer.textContent += val;
        return true;
      },
    } as unknown as Document;
    executeDomDispatchOnDocument(docWithExec, { ...ig.spec, message: 'hi' });
    expect(lexicalComposer.textContent).toBe('hi');
    expect(lexicalComposer.events).toEqual([]); // No extra synthetic beforeinput/input events fired
    expect(execCalls).toEqual([
      ['selectAll', undefined],
      ['insertText', 'hi'],
    ]);

    // Case A3: WhatsApp Web skipTextInjection -> keeps URL-hydrated text untouched and only clicks Send
    const waComposer = new MockElement();
    waComposer.textContent = 'hi';
    const waBtn = new MockElement();
    const waDoc = createMockDocument({
      [wa.spec.composerSelectors[0]!]: waComposer,
      [wa.spec.sendButtonSelectors[0]!]: waBtn,
    });
    executeDomDispatchOnDocument(waDoc, { ...wa.spec, message: 'hi' });
    expect(waComposer.textContent).toBe('hi');
    expect(waComposer.events).toEqual([]);
    expect(waBtn.events).toContain('click');

    // Case B: Only Lexical/DraftJS composer present -> dispatches Enter keydown fallback
    const composerOnly = new MockElement();
    const docEnter = createMockDocument({
      [fb.spec.composerSelectors[0]!]: composerOnly,
    });
    const resEnter = executeDomDispatchOnDocument(docEnter, fb.spec);
    expect(resEnter).toEqual({ dispatched: true, method: 'enter' });
    expect(composerOnly.events).toContain('keydown');

    // Case C: Pre-send Stop-on-Reply check detects incoming WhatsApp `message-in` bubble and aborts send
    const waComposerReply = new MockElement();
    const waSendBtnReply = new MockElement();
    const incomingBubble = Object.assign(new MockElement(), {
      className: 'message-in focusable-list-item',
      getAttribute: (attr: string) => (attr === 'data-id' ? 'false_14155550199@c.us_ABC' : null),
    });
    const docWithReply = {
      querySelector: (selector: string) =>
        selector === wa.spec.composerSelectors[0]
          ? waComposerReply
          : selector === wa.spec.sendButtonSelectors[0]
            ? waSendBtnReply
            : null,
      querySelectorAll: (selector: string) =>
        selector.includes('div[data-id]') ? [incomingBubble] : [],
    } as unknown as Document;

    const resReplied = executeDomDispatchOnDocument(docWithReply, {
      ...wa.spec,
      checkReplyBeforeSend: true,
      hasSentPriorRun: true,
    });
    expect(resReplied).toEqual({ dispatched: false, method: 'replied', status: 'REPLIED' });
    expect(waSendBtnReply.events).toEqual([]);
  });

  it('invokes Tauri multi-webview IPC in desktop runtime and falls back to Clipboard + Deep-Link in PWA/Web', async () => {
    const invokeCalls: { cmd: string; args?: Record<string, unknown> }[] = [];
    (globalThis as Record<string, unknown>).window = {
      __TAURI_INTERNALS__: {
        invoke: async (cmd: string, args?: Record<string, unknown>) => {
          invokeCalls.push({ cmd, args });
          if (cmd === 'check_session_status') return true;
          if (cmd === 'dispatch_dom_message') return 'tauri_dom_msg_42';
          return undefined;
        },
      },
    };

    const loginRec = await WebSessionStore.openLoginWindow('whatsapp', '+1 415-555-0100');
    expect(loginRec.connected).toBe(true);
    expect(invokeCalls[0]?.cmd).toBe('open_platform_login');

    const verify = await EmbeddedWebAdapterRegistry.whatsapp.testConnection();
    expect(verify.status).toBe('CONNECTED');

    const tauriSend = await EmbeddedWebAdapterRegistry.whatsapp.sendMessage(
      '+14155550123',
      'Hands-free Tauri WebView message',
    );
    expect(tauriSend.success).toBe(true);
    expect(tauriSend.tag).toBe('[EMBEDDED_WEB]');
    expect(tauriSend.messageId).toBe('tauri_dom_msg_42');
    expect(invokeCalls.at(-1)?.cmd).toBe('dispatch_dom_message');

    // Switch to Pure Web / PWA environment (no __TAURI_INTERNALS__)
    let copiedText = '';
    const openedUrls: string[] = [];
    (globalThis as Record<string, unknown>).window = {
      open: (url: string) => {
        openedUrls.push(url);
        return null;
      },
    };
    Object.defineProperty(globalThis, 'navigator', {
      value: {
        clipboard: {
          writeText: async (text: string) => {
            copiedText = text;
          },
        },
      },
      configurable: true,
    });

    expect(buildDeepLinkUrl('whatsapp', '+1 (415) 555-0123', 'Hi there')).toBe(
      'https://wa.me/14155550123?text=Hi%20there',
    );
    expect(buildDeepLinkUrl('instagram', '@alex', 'Ping')).toBe('https://www.instagram.com/alex/');
    expect(buildDeepLinkUrl('facebook', 'alex.page', 'Ping')).toBe('https://www.messenger.com/t/alex.page');

    const webFallback = await EmbeddedWebAdapterRegistry.instagram.sendMessage(
      '@studio_partner',
      'Fallback clipboard message',
    );
    expect(webFallback.success).toBe(true);
    expect(webFallback.tag).toBe('[WEB_BRIDGE]');
    expect(copiedText).toBe('Fallback clipboard message');
    expect(openedUrls[0]).toBe('https://www.instagram.com/studio_partner/');
    expect(BrowserBridge.getToasts()).toHaveLength(1);
    expect(BrowserBridge.getToasts()[0]?.copiedToClipboard).toBe(true);
  });

  it('verifies Tauri v2 session.rs multi-webview controller commands are registered in lib.rs', () => {
    expect(PLATFORM_WEB_PORTALS).toEqual({
      whatsapp: 'https://web.whatsapp.com',
      instagram: 'https://www.instagram.com/accounts/login/',
      facebook: 'https://www.messenger.com/login/',
      tiktok: 'https://www.tiktok.com/login',
      x: 'https://x.com/i/flow/login',
      gmail: 'https://mail.google.com',
      youtube: 'https://www.youtube.com',
    });

    const root = process.cwd();
    const mainRs = readFileSync(`${root}/src-tauri/src/main.rs`).toString('utf8');
    expect(mainRs).toContain('WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS');
    expect(mainRs).toContain('--enable-gpu-rasterization');

    const cargoToml = readFileSync(`${root}/src-tauri/Cargo.toml`).toString('utf8');
    expect(cargoToml).toContain('"devtools"');

    const sessionPath = `${root}/src-tauri/src/session.rs`;
    expect(existsSync(sessionPath)).toBe(true);
    const sessionRs = readFileSync(sessionPath).toString('utf8');
    expect(sessionRs).toContain('pub async fn open_platform_login');
    expect(sessionRs).toContain('pub async fn close_platform_session');
    expect(sessionRs).toContain('pub async fn check_session_status');
    expect(sessionRs).toContain('pub async fn dispatch_dom_message');
    expect(sessionRs).toContain('pub async fn open_external_browser');
    expect(sessionRs).toContain('CHROME_USER_AGENT');
    expect(sessionRs).toContain('devtools(true)');
    expect(sessionRs).not.toContain('data_directory');

    const libRs = readFileSync(`${root}/src-tauri/src/lib.rs`).toString('utf8');
    expect(libRs).toContain('session::open_platform_login');
    expect(libRs).toContain('session::close_platform_session');
    expect(libRs).toContain('session::check_session_status');
    expect(libRs).toContain('session::dispatch_dom_message');
    expect(libRs).toContain('session::open_external_browser');
    expect(libRs).toContain('window.label() == "main"');
  });
});
