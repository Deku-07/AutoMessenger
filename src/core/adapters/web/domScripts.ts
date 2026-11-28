import type { PlatformType } from '../../../types';

export const REPLIED_SENTINEL = '__AUTOMSG_REPLIED__';
export const GMAIL_INBOX_URL = 'https://mail.google.com/mail/u/0/#inbox';

export interface DomAutomationSpec {
  platform?: PlatformType;
  recipient?: string;
  subject?: string;
  composeButtonSelectors?: string[];
  toSelectors?: string[];
  subjectSelectors?: string[];
  composerSelectors: string[];
  sendButtonSelectors: string[];
  deliveryConfirmSelectors?: string[];
  postSendRedirectUrl?: string;
  preComposerClickText?: string;
  ctrlEnterToSend?: boolean;
  scrollBeforeLocateY?: number;
  pauseMediaBeforeSend?: boolean;
  message: string;
  skipTextInjection?: boolean; // e.g. WhatsApp Web / Gmail pre-populates via URL params
  checkReplyBeforeSend?: boolean;
  jobCreatedAt?: number;
  hasSentPriorRun?: boolean;
}

/**
 * Neutralizes `window.close()` inside embedded webviews so popup compose flows (like Gmail `?view=cm`)
 * cannot terminate the underlying WebView2 `CoreWebView2` renderer process, redirecting to `#inbox` instead.
 */
export function installWindowCloseGuard(
  win: {
    close?: () => void;
    location?: {
      hostname?: string;
      hash?: string;
      href?: string;
      replace?: (url: string) => void;
    };
  },
  platform?: PlatformType,
): void {
  try {
    win.close = function () {
      console.log('[AutoMessenger] Prevented window.close() from killing WebView2 session');
      const host = win.location?.hostname ?? '';
      if (platform === 'gmail' || host.includes('mail.google.com')) {
        try {
          if (typeof win.location?.replace === 'function') {
            win.location.replace(GMAIL_INBOX_URL);
          } else if (win.location) {
            win.location.href = GMAIL_INBOX_URL;
          }
        } catch {
          /* ignore navigation errors */
        }
      }
    };
  } catch {
    /* ignore frozen window object */
  }
}

/** Evaluates whether an existing session webview is unresponsive or stuck on a blank screen. */
export function isWebviewBlankOrDead(probe: { evalOk: boolean; currentUrl: string }): boolean {
  const trimmed = probe.currentUrl.trim();
  return !probe.evalOk || trimmed.length === 0 || trimmed === 'about:blank';
}

/**
 * Inspects a live conversation Document (WhatsApp Web, Instagram Direct, Messenger, Gmail)
 * to check if the latest message in the thread is an incoming reply from the recipient.
 */
export function detectInboundReplyInDocument(doc: Document, spec: DomAutomationSpec): boolean {
  if (!spec.checkReplyBeforeSend) return false;
  const queryAll = typeof doc.querySelectorAll === 'function' ? doc.querySelectorAll.bind(doc) : null;
  if (!queryAll) return false;

  // 1. Gmail Thread View: inspect conversation thread items (`div[role="listitem"]`, `[data-message-id]`)
  const gmailItems = Array.from(
    queryAll('div[role="listitem"], div[data-message-id], div[data-legacy-message-id]'),
  );
  if (gmailItems.length > 0) {
    const lastItem = gmailItems[gmailItems.length - 1]!;
    const dataIncoming =
      typeof lastItem.getAttribute === 'function' ? lastItem.getAttribute('data-incoming') : null;
    if (dataIncoming === 'true') return true;
    const dataOutgoing =
      typeof lastItem.getAttribute === 'function' ? lastItem.getAttribute('data-outgoing') : null;
    if (dataOutgoing === 'true') return false;

    const senderEl =
      typeof lastItem.querySelector === 'function'
        ? lastItem.querySelector('span[email], [email], [data-hovercard-id]')
        : null;
    const senderEmail = (
      senderEl?.getAttribute?.('email') ||
      senderEl?.getAttribute?.('data-hovercard-id') ||
      ''
    )
      .trim()
      .toLowerCase();

    if (spec.recipient) {
      return Boolean(senderEmail && senderEmail === spec.recipient.trim().toLowerCase());
    }
    if (senderEmail && (spec.hasSentPriorRun || !spec.jobCreatedAt)) {
      return true;
    }
    return false;
  }

  // 2. WhatsApp Web: inspect conversation region message bubbles (`message-in` vs `message-out` / `data-id`)
  const waRows = Array.from(
    queryAll('div[role="region"] div[data-id], #main div[data-id], .message-in, .message-out'),
  );
  if (waRows.length > 0) {
    const last = waRows[waRows.length - 1]!;
    const dataId = typeof last.getAttribute === 'function' ? last.getAttribute('data-id') || '' : '';
    const className = typeof last.className === 'string' ? last.className : '';
    const hasInnerIn =
      typeof last.querySelector === 'function' && Boolean(last.querySelector('.message-in'));
    const isIncoming =
      className.includes('message-in') || dataId.startsWith('false_') || hasInnerIn;

    if (!isIncoming) return false;

    // On initial run (currentCount === 0), ignore historic messages older than jobCreatedAt if timestamp is parseable
    if (!spec.hasSentPriorRun && spec.jobCreatedAt && typeof last.querySelector === 'function') {
      const metaEl = last.querySelector('[data-pre-plain-text]');
      const preText = metaEl?.getAttribute?.('data-pre-plain-text') || '';
      const bracketMatch = /\[([^\]]+)\]/.exec(preText);
      if (bracketMatch?.[1]) {
        const parsedTs = Date.parse(bracketMatch[1]);
        if (!Number.isNaN(parsedTs) && parsedTs < spec.jobCreatedAt - 60_000) {
          return false;
        }
      }
    }
    return true;
  }

  // 2. Instagram Direct & Facebook Messenger: inspect `div[role="row"]` bubbles
  const chatRows = Array.from(queryAll('div[role="row"]'));
  if (chatRows.length > 0) {
    const lastRow = chatRows[chatRows.length - 1]!;
    const rowClass = typeof lastRow.className === 'string' ? lastRow.className : '';
    const dataIncoming =
      typeof lastRow.getAttribute === 'function' ? lastRow.getAttribute('data-incoming') : null;
    if (dataIncoming === 'true' || rowClass.includes('message-in')) return true;

    const rowText = (lastRow.textContent || '').trim();
    if (rowText.startsWith('You sent')) return false;

    const hasPeerAvatar =
      typeof lastRow.querySelector === 'function' &&
      Boolean(lastRow.querySelector('a[role="link"] img, img[alt*="profile"]'));
    if (hasPeerAvatar && (spec.hasSentPriorRun || !spec.jobCreatedAt)) {
      return true;
    }
  }

  return false;
}

/**
 * Executes pre-send reply inspection, atomic text insertion, and send action against a Document
 * (used in-process for unit testing and mirrored by `buildWebviewDomScript`).
 */
export function executeDomDispatchOnDocument(
  doc: Document,
  spec: DomAutomationSpec,
): {
  dispatched: boolean;
  method: 'button' | 'enter' | 'ctrl_enter' | 'missing' | 'replied';
  status?: 'SENT' | 'REPLIED' | 'MISSING';
} {
  if (detectInboundReplyInDocument(doc, spec)) {
    return { dispatched: false, method: 'replied', status: 'REPLIED' };
  }

  const queryOne = (sel: string): HTMLElement | null => {
    const containsMatch = /^(.*):contains\(["']([^"']+)["']\)$/.exec(sel);
    if (containsMatch) {
      const baseSel = containsMatch[1]?.trim() || 'div[role="button"], button';
      const needle = containsMatch[2]!;
      try {
        if (typeof doc.querySelectorAll === 'function') {
          const nodes = Array.from(doc.querySelectorAll<HTMLElement>(baseSel));
          const hit = nodes.find((n) => (n.textContent ?? '').includes(needle));
          if (hit) return hit;
        }
      } catch {
        /* fall through to direct lookup */
      }
    }
    try {
      return doc.querySelector<HTMLElement>(sel);
    } catch {
      return null;
    }
  };

  const findFirst = (selectors: string[], preferInnerButton = false): HTMLElement | null => {
    for (const sel of selectors) {
      const el = queryOne(sel);
      if (el) {
        if (preferInnerButton && typeof el.querySelector === 'function') {
          const innerBtn = el.querySelector<HTMLElement>('button, tp-yt-paper-button');
          if (innerBtn) return innerBtn;
        }
        const btn = typeof el.closest === 'function' ? (el.closest('button') || el) : el;
        return btn as HTMLElement;
      }
    }
    return null;
  };

  const makeMouseEv = (type: 'mousedown' | 'mouseup' | 'click') =>
    typeof MouseEvent === 'function'
      ? new MouseEvent(type, { bubbles: true })
      : new Event(type, { bubbles: true });

  const makeEnterKeyEv = (withCtrlMeta = false) =>
    typeof KeyboardEvent === 'function'
      ? new KeyboardEvent('keydown', {
          key: 'Enter',
          code: 'Enter',
          keyCode: 13,
          ctrlKey: withCtrlMeta,
          metaKey: withCtrlMeta,
          bubbles: true,
        })
      : Object.assign(new Event('keydown', { bubbles: true }), {
          key: 'Enter',
          code: 'Enter',
          keyCode: 13,
          ctrlKey: withCtrlMeta,
          metaKey: withCtrlMeta,
        });

  let composer = findFirst(spec.composerSelectors);
  if (!composer && spec.composeButtonSelectors?.length) {
    const composeBtn = findFirst(spec.composeButtonSelectors);
    if (composeBtn) {
      composeBtn.dispatchEvent(makeMouseEv('click'));
      composer = findFirst(spec.composerSelectors);
    }
  }

  const fillInputField = (selectors: string[] | undefined, val: string | undefined) => {
    if (!selectors?.length || !val) return;
    const field = findFirst(selectors) as (HTMLElement & { value?: string }) | null;
    if (!field) return;
    if (typeof field.value === 'string') {
      if (!field.value.trim()) {
        field.value = val;
        field.dispatchEvent(new Event('input', { bubbles: true }));
        field.dispatchEvent(new Event('change', { bubbles: true }));
      }
    } else if (!(field.textContent ?? '').trim()) {
      field.textContent = val;
      field.dispatchEvent(new Event('input', { bubbles: true }));
    }
  };

  fillInputField(spec.toSelectors, spec.recipient);
  fillInputField(spec.subjectSelectors, spec.subject);

  const existingText = composer ? (composer.textContent ?? '').trim() : '';

  if (composer && (!spec.skipTextInjection || existingText.length === 0)) {
    composer.focus();
    const docWithExec = doc as Document & {
      execCommand?: (commandId: string, showUI?: boolean, value?: string) => boolean;
    };
    if (typeof docWithExec.execCommand === 'function') {
      docWithExec.execCommand('selectAll', false);
      docWithExec.execCommand('insertText', false, spec.message);
    } else {
      composer.textContent = spec.message;
      const inputEv =
        typeof InputEvent === 'function'
          ? new InputEvent('input', {
              bubbles: true,
              inputType: 'insertText',
              data: spec.message,
            })
          : Object.assign(new Event('input', { bubbles: true }), {
              inputType: 'insertText',
              data: spec.message,
            });
      composer.dispatchEvent(inputEv);
    }
  } else if (composer && spec.skipTextInjection && existingText.length > 0) {
    composer.focus();
  }

  const sendBtn = findFirst(spec.sendButtonSelectors, true);
  if (sendBtn) {
    sendBtn.dispatchEvent(makeMouseEv('mousedown'));
    sendBtn.dispatchEvent(makeMouseEv('mouseup'));
    sendBtn.dispatchEvent(makeMouseEv('click'));
    return { dispatched: true, method: 'button' };
  }

  if (composer) {
    const useCtrlEnter = Boolean(spec.ctrlEnterToSend);
    composer.dispatchEvent(makeEnterKeyEv(useCtrlEnter));
    return { dispatched: true, method: useCtrlEnter ? 'ctrl_enter' : 'enter' };
  }

  return { dispatched: false, method: 'missing' };
}

/** Builds a self-contained async IIFE string injected into Tauri's isolated platform WebView. */
export function buildWebviewDomScript(spec: DomAutomationSpec): string {
  const payload = JSON.stringify(spec);
  return `(async () => {
    const spec = ${payload};
    // Intercept and neutralize Gmail popup window.close() so CoreWebView2 is never killed
    try {
      window.close = function() {
        console.log('[AutoMessenger] Prevented window.close() from killing WebView2 session');
        if (spec.platform === 'gmail' || (window.location && String(window.location.hostname || '').includes('mail.google.com'))) {
          try {
            window.location.replace('https://mail.google.com/mail/u/0/#inbox');
          } catch {}
        }
      };
    } catch (e) {}

    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const queryOne = (s) => {
      const cm = /^(.*):contains\\(["']([^"']+)["']\\)$/.exec(s);
      if (cm) {
        const base = (cm[1] || '').trim() || 'div[role="button"], button';
        const needle = cm[2];
        try {
          for (const n of document.querySelectorAll(base)) {
            if ((n.textContent || '').includes(needle)) return n;
          }
        } catch {
          for (const n of document.querySelectorAll('div[role="button"], button')) {
            if ((n.textContent || '').includes(needle)) return n;
          }
        }
        return null;
      }
      try {
        return document.querySelector(s);
      } catch {
        return null;
      }
    };

    const find = (list, preferInnerBtn = false) => {
      if (!Array.isArray(list)) return null;
      for (const s of list) {
        const el = queryOne(s);
        if (el) {
          if (preferInnerBtn && el.querySelector) {
            const inner = el.querySelector('button, tp-yt-paper-button');
            if (inner) return inner;
          }
          const btn = el.closest('button') || el;
          return btn;
        }
      }
      return null;
    };

    const hasIncomingReply = () => {
      if (!spec.checkReplyBeforeSend) return false;
      const onGmailInboxList = spec.platform === 'gmail' && window.location && String(window.location.hash || '').startsWith('#inbox') && !document.querySelector('[data-message-id], [data-legacy-message-id]');
      const gmailItems = onGmailInboxList
        ? []
        : Array.from(document.querySelectorAll('div[role="listitem"], div[data-message-id], div[data-legacy-message-id]'));
      if (gmailItems.length > 0) {
        const lastItem = gmailItems[gmailItems.length - 1];
        if (lastItem.getAttribute('data-incoming') === 'true') return true;
        if (lastItem.getAttribute('data-outgoing') === 'true') return false;
        const senderEl = lastItem.querySelector('span[email], [email], [data-hovercard-id]');
        const senderEmail = (senderEl ? (senderEl.getAttribute('email') || senderEl.getAttribute('data-hovercard-id') || '') : '').trim().toLowerCase();
        if (spec.recipient) {
          return Boolean(senderEmail && senderEmail === spec.recipient.trim().toLowerCase());
        }
        if (senderEmail && spec.hasSentPriorRun) return true;
        return false;
      }

      const waRows = Array.from(document.querySelectorAll('div[role="region"] div[data-id], #main div[data-id], #main .message-in, #main .message-out'));
      if (waRows.length > 0) {
        const last = waRows[waRows.length - 1];
        const dataId = last.getAttribute('data-id') || '';
        const cls = typeof last.className === 'string' ? last.className : '';
        const innerIn = Boolean(last.querySelector && last.querySelector('.message-in'));
        const incoming = cls.includes('message-in') || dataId.startsWith('false_') || innerIn;
        if (!incoming) return false;
        if (!spec.hasSentPriorRun && spec.jobCreatedAt) {
          const meta = last.querySelector && last.querySelector('[data-pre-plain-text]');
          const pre = meta ? (meta.getAttribute('data-pre-plain-text') || '') : '';
          const m = /\\[([^\\]]+)\\]/.exec(pre);
          if (m && m[1]) {
            const ts = Date.parse(m[1]);
            if (!Number.isNaN(ts) && ts < spec.jobCreatedAt - 60000) return false;
          }
        }
        return true;
      }

      const chatRows = Array.from(document.querySelectorAll('div[role="row"]'));
      if (chatRows.length > 0) {
        const lastRow = chatRows[chatRows.length - 1];
        const txt = (lastRow.textContent || '').trim();
        if (txt.startsWith('You sent')) return false;
        const incomingAttr = lastRow.getAttribute('data-incoming') === 'true';
        const peerAvatar = Boolean(lastRow.querySelector('a[role="link"] img, img[alt*="profile"]'));
        if (incomingAttr || (peerAvatar && spec.hasSentPriorRun)) return true;
      }
      return false;
    };

    if (spec.pauseMediaBeforeSend) {
      const vid = document.querySelector('video');
      if (vid && typeof vid.pause === 'function') {
        try { vid.pause(); } catch {}
      }
    }

    let composer = null;
    let sendBtn = null;
    let clickedPre = false;
    for (let attempt = 0; attempt < 60; attempt++) {
      if (spec.pauseMediaBeforeSend && attempt < 6) {
        const vid = document.querySelector('video');
        if (vid && !vid.paused && typeof vid.pause === 'function') {
          try { vid.pause(); } catch {}
        }
      }
      if (spec.scrollBeforeLocateY && !composer && attempt % 3 === 0) {
        try {
          window.scrollTo(0, spec.scrollBeforeLocateY);
          const commentsRoot = document.querySelector('#comments');
          if (commentsRoot && commentsRoot.scrollIntoView) {
            commentsRoot.scrollIntoView({ block: 'center' });
          }
        } catch {}
      }
      composer = find(spec.composerSelectors);
      sendBtn = find(spec.sendButtonSelectors, true);
      if (spec.skipTextInjection) {
        const currentText = composer ? (composer.textContent || '').trim() : '';
        if (sendBtn || (composer && currentText.length > 0)) break;
        if (composer && attempt >= 10) break;
      } else if (composer) {
        break;
      }
      const inGmailInbox = spec.platform === 'gmail' && window.location && String(window.location.hash || '').startsWith('#inbox');
      if (!composer && !clickedPre && (attempt >= 2 || spec.platform === 'youtube' || inGmailInbox)) {
        const composeBtn = find(spec.composeButtonSelectors || []);
        if (composeBtn) {
          composeBtn.click();
          clickedPre = true;
        } else if (spec.preComposerClickText && (attempt >= 4 || inGmailInbox)) {
          const candidates = document.querySelectorAll('div[role="button"], button');
          for (const c of candidates) {
            if ((c.textContent || '').trim() === spec.preComposerClickText) {
              c.click();
              clickedPre = true;
              break;
            }
          }
        }
      }
      await sleep(500);
    }

    // Pre-send Stop-on-Reply guard: inspect live chat bubbles before injecting or clicking Send
    if (hasIncomingReply()) {
      if (composer && spec.skipTextInjection && (composer.textContent || '').trim().length > 0) {
        composer.focus();
        document.execCommand('selectAll', false);
        document.execCommand('delete', false);
        composer.textContent = '';
      }
      document.title = '${REPLIED_SENTINEL}';
      return { status: 'REPLIED' };
    }

    const fillField = async (selectors, val, isRecipientChip = false) => {
      if (!selectors || !val) return;
      if (isRecipientChip && spec.platform === 'gmail') {
        const qs = window.location ? String(window.location.search || '') : '';
        if (qs.includes('view=cm') && qs.includes('to=')) return;
        const lowerVal = val.trim().toLowerCase();
        const existingChip = document.querySelector('[data-hovercard-id], span[email]');
        if (existingChip) {
          const chipMail = (existingChip.getAttribute('email') || existingChip.getAttribute('data-hovercard-id') || '').trim().toLowerCase();
          if (chipMail === lowerVal) return;
        }
      }
      const f = find(selectors);
      if (!f) return;
      if (typeof f.value === 'string') {
        if (!f.value.trim()) {
          f.focus();
          f.value = val;
          f.dispatchEvent(new Event('input', { bubbles: true }));
          f.dispatchEvent(new Event('change', { bubbles: true }));
          if (isRecipientChip) {
            f.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }));
            f.blur();
            await sleep(120);
          }
        }
      } else if (!(f.textContent || '').trim()) {
        f.focus();
        document.execCommand('selectAll', false);
        document.execCommand('insertText', false, val);
        if (isRecipientChip) {
          f.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }));
          await sleep(120);
        }
      }
    };
    await fillField(spec.toSelectors, spec.recipient, true);
    await fillField(spec.subjectSelectors, spec.subject, false);

    const awaitGmailConfirmationAndInbox = async () => {
      if (spec.platform !== 'gmail') return;
      const confirmList = Array.isArray(spec.deliveryConfirmSelectors) && spec.deliveryConfirmSelectors.length > 0
        ? spec.deliveryConfirmSelectors
        : ['div[role="alert"]', 'div[aria-live="assertive"]', '.bAp', '.vh'];
      const deadline = Date.now() + 3000;
      while (Date.now() < deadline) {
        await sleep(150);
        let sentConfirmed = false;
        for (const sel of confirmList) {
          try {
            const alerts = document.querySelectorAll(sel);
            for (const a of alerts) {
              const txt = (a.textContent || '').toLowerCase();
              if (txt.includes('message sent') || (txt.includes('sent') && !txt.includes('sending'))) {
                sentConfirmed = true;
                break;
              }
            }
          } catch {}
          if (sentConfirmed) break;
        }
        if (sentConfirmed) break;
      }
      try {
        const redirectTarget = spec.postSendRedirectUrl || 'https://mail.google.com/mail/u/0/#inbox';
        const curHash = window.location ? String(window.location.hash || '') : '';
        if (!curHash.startsWith('#inbox') && window.location && typeof window.location.replace === 'function') {
          window.location.replace(redirectTarget);
        }
      } catch {}
    };

    if (composer) {
      const prefilled = (composer.textContent || '').trim();
      if (spec.skipTextInjection) {
        if (!prefilled) {
          composer.focus();
          document.execCommand('selectAll', false);
          document.execCommand('insertText', false, spec.message);
          await sleep(250);
        }
      } else {
        composer.focus();
        document.execCommand('selectAll', false);
        document.execCommand('insertText', false, spec.message);
        await sleep(250);
      }
      sendBtn = find(spec.sendButtonSelectors, true);
    }

    if (sendBtn) {
      sendBtn.focus();
      sendBtn.click();
      await sleep(80);
      if (composer && (composer.textContent || '').trim().length > 0 && spec.platform !== 'gmail') {
        composer.focus();
        document.execCommand('selectAll', false);
        document.execCommand('delete', false);
        composer.textContent = '';
      }
      await awaitGmailConfirmationAndInbox();
      return 'sent_via_button';
    }
    if (composer) {
      const useCtrlMeta = Boolean(spec.ctrlEnterToSend);
      composer.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, ctrlKey: useCtrlMeta, metaKey: useCtrlMeta, bubbles: true }));
      await sleep(80);
      if ((composer.textContent || '').trim().length > 0 && spec.platform !== 'gmail') {
        composer.focus();
        document.execCommand('selectAll', false);
        document.execCommand('delete', false);
        composer.textContent = '';
      }
      await awaitGmailConfirmationAndInbox();
      return useCtrlMeta ? 'sent_via_ctrl_enter' : 'sent_via_enter';
    }
    throw new Error('Composer element not found — confirm WebView session is logged in');
  })();`;
}
