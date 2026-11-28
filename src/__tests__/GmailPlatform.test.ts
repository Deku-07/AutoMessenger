import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const backingStore = new Map<string, string>();
(globalThis as Record<string, unknown>).localStorage = {
  getItem: (k: string) => backingStore.get(k) ?? null,
  setItem: (k: string, v: string) => void backingStore.set(k, v),
  removeItem: (k: string) => void backingStore.delete(k),
  clear: () => backingStore.clear(),
};

const fsMod = 'node:fs';
const { readFileSync } = (await import(/* @vite-ignore */ fsMod)) as {
  readFileSync: (p: string) => { toString(enc?: string): string };
};

const {
  AdapterRegistry,
  EmbeddedWebAdapterRegistry,
  PLATFORMS,
  setDemoMode,
  setEngineMode,
} = await import('../core/adapters/PlatformAdapters.ts');
const { GmailWebAdapter, isValidRfc5322Email } = await import(
  '../core/adapters/web/GmailWebAdapter.ts'
);
const { PLATFORM_WEB_PORTALS, buildDeepLinkUrl } = await import(
  '../core/adapters/web/BrowserBridge.ts'
);
const {
  GMAIL_INBOX_URL,
  buildWebviewDomScript,
  detectInboundReplyInDocument,
  executeDomDispatchOnDocument,
  installWindowCloseGuard,
  isWebviewBlankOrDead,
} = await import('../core/adapters/web/domScripts.ts');
const { RecipientDirectory, normalizeRecipientHandle } = await import(
  '../core/recipients/RecipientDirectory.ts'
);
const { buildBulkRecipientDrafts, parseBatchInput, parseRecipientList } = await import(
  '../core/templates/BatchParser.ts'
);
const { SchedulerEngine } = await import('../core/scheduler/SchedulerEngine.ts');

class MockElement extends EventTarget {
  textContent = '';
  value = '';
  focused = false;
  events: Event[] = [];
  private attrs: Record<string, string> = {};
  private innerSelectors: Record<string, MockElement> = {};

  constructor(opts?: { textContent?: string; attrs?: Record<string, string> }) {
    super();
    if (opts?.textContent) this.textContent = opts.textContent;
    if (opts?.attrs) this.attrs = { ...opts.attrs };
    for (const type of ['input', 'change', 'mousedown', 'mouseup', 'click', 'keydown']) {
      this.addEventListener(type, (ev) => this.events.push(ev));
    }
  }

  focus() {
    this.focused = true;
  }

  getAttribute(name: string): string | null {
    return this.attrs[name] ?? null;
  }

  setChild(selector: string, el: MockElement) {
    this.innerSelectors[selector] = el;
  }

  querySelector(selector: string): MockElement | null {
    for (const part of selector.split(',').map((s) => s.trim())) {
      if (this.innerSelectors[part]) return this.innerSelectors[part]!;
    }
    return null;
  }
}

describe('Gmail Platform: RFC 5322 Validation, Compose URL, DOM Automation & Email Scheduling', () => {
  const originalWindow = (globalThis as Record<string, unknown>).window;

  beforeEach(() => {
    backingStore.clear();
    RecipientDirectory.reset();
    setDemoMode(false);
    setEngineMode('EMBEDDED_WEB');
  });

  afterEach(() => {
    if (originalWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      (globalThis as Record<string, unknown>).window = originalWindow;
    }
    vi.restoreAllMocks();
  });

  it('registers gmail across platform registries, CSS brand tokens, and Tauri session portal', () => {
    expect(PLATFORMS).toContain('gmail');
    expect(AdapterRegistry.gmail).toBeInstanceOf(GmailWebAdapter);
    expect(EmbeddedWebAdapterRegistry.gmail.displayName).toBe('Gmail');
    expect(EmbeddedWebAdapterRegistry.gmail.recipientPlaceholder).toBe('contact@example.com');
    expect(PLATFORM_WEB_PORTALS.gmail).toBe('https://mail.google.com');

    const root = process.cwd();
    const css = readFileSync(`${root}/src/styles/glass-neumorphism.css`).toString('utf8');
    expect(css).toContain('--gmail: #ea4335;');
    expect(css).toContain('.platform-gmail');
    expect(css).toContain('#fbbc05');

    const sessionRs = readFileSync(`${root}/src-tauri/src/session.rs`).toString('utf8');
    expect(sessionRs).toContain('"gmail" => Ok(("Gmail", "https://mail.google.com"))');
    expect(sessionRs).toContain('accounts.google.com');
  });

  it('validates RFC 5322 email syntax and preserves email domains in RecipientDirectory & BatchParser', () => {
    const adapter = EmbeddedWebAdapterRegistry.gmail;

    const validEmails = [
      'contact@example.com',
      'alex.rivera+vip@sub.company-mail.co.uk',
      "o'connor!dev@studio.design",
      'billing_dept-01@enterprise.org',
    ];
    for (const email of validEmails) {
      expect(isValidRfc5322Email(email)).toBe(true);
      expect(adapter.validateRecipient(email)).toEqual({ valid: true });
    }

    const invalidEmails = [
      '',
      'plainaddress',
      '@missinglocal.com',
      'user@',
      'user..double@example.com',
      '.leading@example.com',
      'trailing.@example.com',
      'user@-badhyphen.com',
      'user@localhost',
      'user@domain.123',
      'spaces in@example.com',
      'two@@example.com',
    ];
    for (const bad of invalidEmails) {
      expect(isValidRfc5322Email(bad)).toBe(false);
      expect(adapter.validateRecipient(bad).valid).toBe(false);
    }

    // RecipientDirectory preserves @ and domain dots/hyphens
    expect(normalizeRecipientHandle('  Alex.Rivera-01@Company-Mail.co.uk ')).toBe(
      'alex.rivera-01@company-mail.co.uk',
    );
    const captured = RecipientDirectory.autoCapture('gmail', 'Alex.Rivera@Example.com');
    expect(captured?.platforms.gmail).toBe('Alex.Rivera@Example.com');
    expect(RecipientDirectory.findByPlatformHandle('gmail', 'alex.rivera@example.com')?.id).toBe(
      captured?.id,
    );

    // BatchParser validates multi-recipient lists and CSV headers with `email`
    const parsedList = parseRecipientList(
      'email\ncontact@example.com, bad-handle, ops@studio.io',
      'gmail',
    );
    expect(parsedList.valid).toEqual(['contact@example.com', 'ops@studio.io']);
    expect(parsedList.invalid).toHaveLength(1);

    const csvRows = parseBatchInput(
      'email, message\nlead@acme.com, "Hello {recipient}"\nnot-an-email, "Hi"',
      { platform: 'gmail', baseTimestamp: 1_700_000_000_000 },
    );
    expect(csvRows).toHaveLength(2);
    expect(csvRows[0]?.valid).toBe(true);
    expect(csvRows[1]?.valid).toBe(false);
  });

  it('generates Gmail compose URLs (`to`, `su`, `body`) and fallback DOM selectors + Ctrl+Enter shortcut', () => {
    const gmail = EmbeddedWebAdapterRegistry.gmail;
    const { url, spec } = gmail.buildDomSpec(
      'contact@example.com',
      'Hi Alex,\nChecking in on Q4.',
      'Proposal follow-up #1',
    );

    expect(url).toBe(
      'https://mail.google.com/mail/u/0/?view=cm&fs=1&to=contact%40example.com&su=Proposal%20follow-up%20%231&body=Hi%20Alex%2C%0AChecking%20in%20on%20Q4.',
    );
    expect(buildDeepLinkUrl('gmail', 'contact@example.com', 'Body text', 'Subj')).toBe(
      'https://mail.google.com/mail/u/0/?view=cm&fs=1&to=contact%40example.com&su=Subj&body=Body%20text',
    );

    expect(spec.composeButtonSelectors).toEqual([
      'div[gh="cm"]',
      'div[role="button"][gh="cm"]',
      'div[role="button"]:has(span):contains("Compose")',
    ]);
    expect(spec.toSelectors).toEqual([
      'input[aria-label*="To recipients"]',
      'input[peoplekit-id]',
      'input[name="to"]',
      'textarea[name="to"]',
      'div[name="to"] input',
      'div[role="combobox"][aria-label*="To"]',
    ]);
    expect(spec.subjectSelectors).toEqual([
      'input[name="subjectbox"]',
      'input[aria-label="Subject"]',
      'input[placeholder*="Subject"]',
    ]);
    expect(spec.composerSelectors).toEqual([
      'div[aria-label="Message Body"][role="textbox"]',
      'div[aria-label*="Message Body"][contenteditable="true"]',
      'div[g_editable="true"][role="textbox"]',
      'div[contenteditable="true"][role="textbox"]',
    ]);
    expect(spec.sendButtonSelectors).toEqual([
      'div[role="button"][data-tooltip*="Send"]',
      '[data-tooltip*="Send (Ctrl-Enter)"]',
      'div[role="button"][aria-label*="Send"]',
    ]);
    expect(spec.deliveryConfirmSelectors).toEqual([
      'div[role="alert"]',
      'div[aria-live="assertive"]',
      '.bAp',
      '.vh',
    ]);
    expect(spec.postSendRedirectUrl).toBe(GMAIL_INBOX_URL);
    expect(spec.ctrlEnterToSend).toBe(true);

    const script = buildWebviewDomScript(spec);
    expect(script).toContain('sent_via_ctrl_enter');

    // Full web client fallback: clicks Compose button (:contains("Compose")), fills To/Subject/Body, clicks Send
    const composeBtn = new MockElement({ textContent: 'Compose' });
    const toInput = new MockElement();
    const subjectInput = new MockElement();
    const bodyBox = new MockElement();
    const sendBtn = new MockElement();
    let composeOpened = false;
    composeBtn.addEventListener('click', () => {
      composeOpened = true;
    });

    const fullClientDoc = {
      querySelector: (sel: string) => {
        if (!composeOpened) return null;
        if (sel === 'input[name="to"]') return toInput;
        if (sel === 'input[name="subjectbox"]') return subjectInput;
        if (sel === 'div[aria-label="Message Body"][role="textbox"]') return bodyBox;
        if (sel === 'div[role="button"][data-tooltip*="Send"]') return sendBtn;
        return null;
      },
      querySelectorAll: (sel: string) =>
        sel.includes('div[role="button"]') ? [composeBtn] : [],
    } as unknown as Document;

    const fallbackSpec = {
      ...spec,
      composeButtonSelectors: ['div[role="button"]:has(span):contains("Compose")'],
    };
    const btnResult = executeDomDispatchOnDocument(fullClientDoc, fallbackSpec);
    expect(btnResult).toEqual({ dispatched: true, method: 'button' });
    expect(composeOpened).toBe(true);
    expect(toInput.value).toBe('contact@example.com');
    expect(subjectInput.value).toBe('Proposal follow-up #1');
    expect(bodyBox.textContent).toBe('Hi Alex,\nChecking in on Q4.');
    expect(sendBtn.events.map((e) => e.type)).toContain('click');

    // Keyboard shortcut fallback: when Send button is absent, dispatches Ctrl+Enter (ctrlKey & metaKey)
    const bodyOnly = new MockElement({ textContent: 'Pre-filled via URL' });
    const docNoSendBtn = {
      querySelector: (sel: string) =>
        sel === 'div[aria-label="Message Body"][role="textbox"]' ? bodyOnly : null,
    } as unknown as Document;

    const shortcutResult = executeDomDispatchOnDocument(docNoSendBtn, spec);
    expect(shortcutResult).toEqual({ dispatched: true, method: 'ctrl_enter' });
    const keyEv = bodyOnly.events.find((e) => e.type === 'keydown') as KeyboardEvent | undefined;
    expect(keyEv).toBeDefined();
    expect(keyEv?.key).toBe('Enter');
    expect(keyEv?.ctrlKey).toBe(true);
    expect(keyEv?.metaKey).toBe(true);
  });

  it('detects recipient replies in Gmail threads and resolves dynamic tokens in scheduled Subject & Body', async () => {
    const gmail = EmbeddedWebAdapterRegistry.gmail;
    const { spec } = gmail.buildDomSpec('client@acme.io', 'Follow-up body', 'Follow-up subject');

    // 1. Outgoing thread message from self -> should NOT halt
    const outgoingItem = new MockElement();
    outgoingItem.setChild('span[email]', new MockElement({ attrs: { email: 'me@gmail.com' } }));
    const docOutgoing = {
      querySelectorAll: (sel: string) =>
        sel.includes('div[role="listitem"]') ? [outgoingItem] : [],
    } as unknown as Document;
    expect(
      detectInboundReplyInDocument(docOutgoing, {
        ...spec,
        checkReplyBeforeSend: true,
        hasSentPriorRun: true,
      }),
    ).toBe(false);

    // 2. Incoming reply from client@acme.io -> halts sequence before sending
    const incomingItem = new MockElement();
    incomingItem.setChild('span[email]', new MockElement({ attrs: { email: 'Client@Acme.io' } }));
    const docIncoming = {
      querySelectorAll: (sel: string) =>
        sel.includes('div[role="listitem"]') ? [outgoingItem, incomingItem] : [],
    } as unknown as Document;
    expect(
      detectInboundReplyInDocument(docIncoming, {
        ...spec,
        checkReplyBeforeSend: true,
        hasSentPriorRun: true,
      }),
    ).toBe(true);
    expect(
      executeDomDispatchOnDocument(docIncoming, {
        ...spec,
        checkReplyBeforeSend: true,
        hasSentPriorRun: true,
      }),
    ).toEqual({ dispatched: false, method: 'replied', status: 'REPLIED' });

    // 3. End-to-end SchedulerEngine dispatch resolving {count}, {date}, {recipient}, and {V1} in Subject & Body
    const dispatchedCalls: Record<string, unknown>[] = [];
    (globalThis as Record<string, unknown>).window = {
      addEventListener: () => {},
      __TAURI_INTERNALS__: {
        invoke: async (cmd: string, args?: Record<string, unknown>) => {
          if (cmd === 'dispatch_dom_message' && args) {
            dispatchedCalls.push(args);
            return `web_gmail_${dispatchedCalls.length}`;
          }
          return undefined;
        },
      },
    };

    const engine = new SchedulerEngine();
    engine.replaceAll([]);

    const t0 = Date.now() + 60_000;
    const job = engine.add({
      platform: 'gmail',
      recipient: 'vip@client.org',
      subject: 'Check-in #{count} for {recipient} on {date} · Ref #{V1}',
      message: 'Day {day}: Hello {recipient}, following up on ticket #{V1}.',
      mode: 'INTERVAL',
      targetTimestamp: t0,
      intervalMinutes: 60,
      maxRepeats: 2,
      sequenceVariables: [{ name: 'V1', type: 'number', start: 100, step: 5 }],
      stopOnReply: true,
    });
    expect(dispatchedCalls).toHaveLength(0);

    engine.tick(t0);
    await vi.waitFor(() =>
      expect(engine.getJobs().find((j) => j.id === job.id)?.currentCount).toBe(1),
    );

    const firstUrl = String(dispatchedCalls[0]?.targetUrl ?? '');
    const parsedFirst = new URL(firstUrl);
    expect(parsedFirst.searchParams.get('to')).toBe('vip@client.org');
    expect(parsedFirst.searchParams.get('su')).toContain('Check-in #1 for vip@client.org on ');
    expect(parsedFirst.searchParams.get('su')).toContain('Ref #100');
    expect(parsedFirst.searchParams.get('body')).toBe(
      'Day 1: Hello vip@client.org, following up on ticket #100.',
    );

    // Advance clock past platform cooldown and 60-minute interval for run #2
    const afterFirst = engine.getJobs().find((j) => j.id === job.id)!;
    const t1 = afterFirst.nextRunTimestamp + 5000;
    vi.spyOn(Date, 'now').mockReturnValue(t1);
    engine.tick(t1);
    await vi.waitFor(() =>
      expect(engine.getJobs().find((j) => j.id === job.id)?.currentCount).toBe(2),
    );

    const secondUrl = String(dispatchedCalls[1]?.targetUrl ?? '');
    const parsedSecond = new URL(secondUrl);
    expect(parsedSecond.searchParams.get('su')).toContain('Check-in #2 for vip@client.org on ');
    expect(parsedSecond.searchParams.get('su')).toContain('Ref #105');
    expect(parsedSecond.searchParams.get('body')).toBe(
      'Day 2: Hello vip@client.org, following up on ticket #105.',
    );

    // Bulk draft builder also resolves {recipient} in subjectTemplate
    const bulkDrafts = buildBulkRecipientDrafts({
      recipients: ['a@one.io', 'b@two.io'],
      subjectTemplate: 'Hello {recipient}',
      messageTemplate: 'Body for {recipient}',
      platform: 'gmail',
      baseTimestamp: t0,
      minDelaySec: 10,
      maxDelaySec: 10,
      jitterPercent: 0,
    });
    expect(bulkDrafts[0]?.subject).toBe('Hello a@one.io');
    expect(bulkDrafts[1]?.subject).toBe('Hello b@two.io');
  });

  it('neutralizes window.close(), confirms "Message sent" snackbar, and redirects popup compose to #inbox', async () => {
    const gmail = EmbeddedWebAdapterRegistry.gmail;
    const { spec } = gmail.buildDomSpec(
      'contact@example.com',
      'Hello from popup compose',
      'Popup Subject',
    );

    // 1. Direct unit check of installWindowCloseGuard
    let windowKilled = false;
    let replacedUrl = '';
    const mockWin = {
      close: () => {
        windowKilled = true;
      },
      location: {
        hostname: 'mail.google.com',
        search: '?view=cm&fs=1&to=contact%40example.com',
        hash: '',
        href: 'https://mail.google.com/mail/u/0/?view=cm&fs=1',
        replace: (nextUrl: string) => {
          replacedUrl = nextUrl;
          mockWin.location.hash = '#inbox';
        },
      },
    };

    installWindowCloseGuard(mockWin, 'gmail');
    mockWin.close();
    expect(windowKilled).toBe(false);
    expect(replacedUrl).toBe('https://mail.google.com/mail/u/0/#inbox');

    // 2. Execute generated WebView2 DOM script end-to-end:
    //    verifies top-of-script window.close interception + "Message sent" alert wait + #inbox redirect
    let rawCloseCalled = false;
    const redirectedUrls: string[] = [];
    const runtimeWin = {
      close: () => {
        rawCloseCalled = true;
      },
      location: {
        hostname: 'mail.google.com',
        search: '?view=cm&fs=1&to=contact%40example.com',
        hash: '',
        replace: (u: string) => {
          redirectedUrls.push(u);
          runtimeWin.location.hash = '#inbox';
        },
      },
    };

    const composerEl = {
      textContent: 'Hello from popup compose',
      focus: vi.fn(),
      closest: () => null,
    };
    const sendBtnEl = {
      focus: vi.fn(),
      click: vi.fn(() => {
        // Simulate Gmail popup attempting window.close() right as Send completes
        runtimeWin.close();
      }),
      closest: () => null,
    };
    const sentSnackbar = { textContent: 'Message sent' };

    const runtimeDoc = {
      title: 'Gmail',
      querySelector: (sel: string) => {
        if (sel === 'div[aria-label="Message Body"][role="textbox"]') return composerEl;
        if (sel === 'div[role="button"][data-tooltip*="Send"]') return sendBtnEl;
        return null;
      },
      querySelectorAll: (sel: string) => {
        if (sel === 'div[role="alert"]') return [sentSnackbar];
        return [];
      },
      execCommand: vi.fn(() => true),
    };

    const scriptCode = buildWebviewDomScript(spec);
    expect(scriptCode).toContain('Prevented window.close() from killing WebView2 session');
    expect(scriptCode).toContain("window.location.replace('https://mail.google.com/mail/u/0/#inbox')");

    const runner = new Function('window', 'document', `return ${scriptCode};`) as (
      w: typeof runtimeWin,
      d: typeof runtimeDoc,
    ) => Promise<string>;
    const outcome = await runner(runtimeWin, runtimeDoc);

    expect(outcome).toBe('sent_via_button');
    expect(rawCloseCalled).toBe(false);
    expect(sendBtnEl.click).toHaveBeenCalledTimes(1);
    expect(redirectedUrls).toContain('https://mail.google.com/mail/u/0/#inbox');
  });

  it('detects dead/blank WebViews for clean recreation in session.rs and supports #inbox in-app compose', () => {
    // 1. Behavioral verification of dead/blank WebView probe states
    expect(isWebviewBlankOrDead({ evalOk: false, currentUrl: 'https://mail.google.com/mail/u/0/#inbox' })).toBe(
      true,
    );
    expect(isWebviewBlankOrDead({ evalOk: true, currentUrl: '' })).toBe(true);
    expect(isWebviewBlankOrDead({ evalOk: true, currentUrl: 'about:blank' })).toBe(true);
    expect(isWebviewBlankOrDead({ evalOk: true, currentUrl: 'https://mail.google.com/mail/u/0/#inbox' })).toBe(
      false,
    );

    // 2. Verify session.rs implements dead-webview eval("1+1") probe, destroy + clean recreation, and #inbox reuse
    const root = process.cwd();
    const sessionRs = readFileSync(`${root}/src-tauri/src/session.rs`).toString('utf8');
    expect(sessionRs).toContain('existing.eval("1+1").is_ok()');
    expect(sessionRs).toContain('current_url.is_empty() || current_url == "about:blank"');
    expect(sessionRs).toContain('if is_blank_or_dead');
    expect(sessionRs).toContain('destroy_existing_session_window(&app, &label)');
    expect(sessionRs).toContain('GMAIL_CLOSE_GUARD_JS');
    expect(sessionRs).toContain('s.contains("#inbox")');

    // 3. Verify #inbox in-app compose flow clicks `div[gh="cm"]` and populates PeopleKit To/Subject/Body
    const gmail = EmbeddedWebAdapterRegistry.gmail;
    const { spec } = gmail.buildDomSpec('inbox-peer@example.com', 'Inline compose body', 'Inline Subject');

    const ghComposeBtn = new MockElement({ textContent: 'Compose' });
    const peopleKitTo = new MockElement();
    const inboxSubject = new MockElement();
    const inboxBody = new MockElement();
    const inboxSend = new MockElement();
    let inlineModalOpen = false;
    ghComposeBtn.addEventListener('click', () => {
      inlineModalOpen = true;
    });

    const inboxDoc = {
      querySelector: (sel: string) => {
        if (sel === 'div[gh="cm"]') return ghComposeBtn;
        if (!inlineModalOpen) return null;
        if (sel === 'input[aria-label*="To recipients"]') return peopleKitTo;
        if (sel === 'input[name="subjectbox"]') return inboxSubject;
        if (sel === 'div[aria-label="Message Body"][role="textbox"]') return inboxBody;
        if (sel === 'div[role="button"][data-tooltip*="Send"]') return inboxSend;
        return null;
      },
    } as unknown as Document;

    const inboxRes = executeDomDispatchOnDocument(inboxDoc, spec);
    expect(inboxRes).toEqual({ dispatched: true, method: 'button' });
    expect(inlineModalOpen).toBe(true);
    expect(peopleKitTo.value).toBe('inbox-peer@example.com');
    expect(inboxSubject.value).toBe('Inline Subject');
    expect(inboxBody.textContent).toBe('Inline compose body');
    expect(inboxSend.events.map((e) => e.type)).toContain('click');
  });
});
