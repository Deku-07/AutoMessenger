import type { PlatformType } from '../../../types';

export const REPLIED_SENTINEL = '__AUTOMSG_REPLIED__';

export interface DomAutomationSpec {
  platform?: PlatformType;
  composerSelectors: string[];
  sendButtonSelectors: string[];
  deliveryConfirmSelectors?: string[];
  preComposerClickText?: string;
  message: string;
  skipTextInjection?: boolean; // e.g. WhatsApp Web pre-populates via ?text= URL param
  checkReplyBeforeSend?: boolean;
  jobCreatedAt?: number;
  hasSentPriorRun?: boolean;
}

/**
 * Inspects a live conversation Document (WhatsApp Web, Instagram Direct, Messenger)
 * to check if the latest message bubble in the thread is an incoming reply from the recipient.
 */
export function detectInboundReplyInDocument(doc: Document, spec: DomAutomationSpec): boolean {
  if (!spec.checkReplyBeforeSend) return false;
  const queryAll = typeof doc.querySelectorAll === 'function' ? doc.querySelectorAll.bind(doc) : null;
  if (!queryAll) return false;

  // 1. WhatsApp Web: inspect conversation region message bubbles (`message-in` vs `message-out` / `data-id`)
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
  method: 'button' | 'enter' | 'missing' | 'replied';
  status?: 'SENT' | 'REPLIED' | 'MISSING';
} {
  if (detectInboundReplyInDocument(doc, spec)) {
    return { dispatched: false, method: 'replied', status: 'REPLIED' };
  }

  const findFirst = (selectors: string[]): HTMLElement | null => {
    for (const sel of selectors) {
      const el = doc.querySelector<HTMLElement>(sel);
      if (el) {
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

  const makeEnterKeyEv = () =>
    typeof KeyboardEvent === 'function'
      ? new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true })
      : Object.assign(new Event('keydown', { bubbles: true }), {
          key: 'Enter',
          code: 'Enter',
          keyCode: 13,
        });

  const composer = findFirst(spec.composerSelectors);
  const existingText = composer ? (composer.textContent ?? '').trim() : '';

  if (composer && !spec.skipTextInjection) {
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

  const sendBtn = findFirst(spec.sendButtonSelectors);
  if (sendBtn) {
    sendBtn.dispatchEvent(makeMouseEv('mousedown'));
    sendBtn.dispatchEvent(makeMouseEv('mouseup'));
    sendBtn.dispatchEvent(makeMouseEv('click'));
    return { dispatched: true, method: 'button' };
  }

  if (composer) {
    composer.dispatchEvent(makeEnterKeyEv());
    return { dispatched: true, method: 'enter' };
  }

  return { dispatched: false, method: 'missing' };
}

/** Builds a self-contained async IIFE string injected into Tauri's isolated platform WebView. */
export function buildWebviewDomScript(spec: DomAutomationSpec): string {
  const payload = JSON.stringify(spec);
  return `(async () => {
    const spec = ${payload};
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const find = (list) => {
      for (const s of list) {
        const el = document.querySelector(s);
        if (el) {
          const btn = el.closest('button') || el;
          return btn;
        }
      }
      return null;
    };

    const hasIncomingReply = () => {
      if (!spec.checkReplyBeforeSend) return false;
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

    let composer = null;
    let sendBtn = null;
    let clickedPre = false;
    for (let attempt = 0; attempt < 60; attempt++) {
      composer = find(spec.composerSelectors);
      sendBtn = find(spec.sendButtonSelectors);
      if (spec.skipTextInjection) {
        const currentText = composer ? (composer.textContent || '').trim() : '';
        if (sendBtn || (composer && currentText.length > 0)) break;
        if (composer && attempt >= 10) break;
      } else if (composer) {
        break;
      }
      if (!composer && !clickedPre && spec.preComposerClickText && attempt >= 4) {
        const candidates = document.querySelectorAll('div[role="button"], button');
        for (const c of candidates) {
          if ((c.textContent || '').trim() === spec.preComposerClickText) {
            c.click();
            clickedPre = true;
            break;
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

    if (composer) {
      const prefilled = (composer.textContent || '').trim();
      if (spec.skipTextInjection) {
        if (!prefilled && !sendBtn) {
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
      sendBtn = find(spec.sendButtonSelectors);
    }

    if (sendBtn) {
      sendBtn.focus();
      sendBtn.click();
      await sleep(80);
      if (composer && (composer.textContent || '').trim().length > 0) {
        composer.focus();
        document.execCommand('selectAll', false);
        document.execCommand('delete', false);
        composer.textContent = '';
      }
      return 'sent_via_button';
    }
    if (composer) {
      composer.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }));
      await sleep(80);
      if ((composer.textContent || '').trim().length > 0) {
        composer.focus();
        document.execCommand('selectAll', false);
        document.execCommand('delete', false);
        composer.textContent = '';
      }
      return 'sent_via_enter';
    }
    throw new Error('Composer element not found — confirm WebView session is logged in');
  })();`;
}
