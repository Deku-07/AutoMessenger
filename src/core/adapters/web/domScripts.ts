export interface DomAutomationSpec {
  composerSelectors: string[];
  sendButtonSelectors: string[];
  deliveryConfirmSelectors?: string[];
  preComposerClickText?: string;
  message: string;
  skipTextInjection?: boolean; // e.g. WhatsApp Web pre-populates via ?text= URL param
}

/**
 * Executes standard DOM events (`InputEvent`, `MouseEvent`, `KeyboardEvent`) directly
 * against a Document (used in-process for unit testing and serialized for Tauri WebView eval).
 */
export function executeDomDispatchOnDocument(
  doc: Document,
  spec: DomAutomationSpec,
): { dispatched: boolean; method: 'button' | 'enter' | 'missing' } {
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

  const makeInputEv = (type: 'beforeinput' | 'input') =>
    typeof InputEvent === 'function'
      ? new InputEvent(type, {
          bubbles: true,
          cancelable: type === 'beforeinput',
          inputType: 'insertText',
          data: spec.message,
        })
      : Object.assign(new Event(type, { bubbles: true, cancelable: type === 'beforeinput' }), {
          inputType: 'insertText',
          data: spec.message,
        });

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
  if (composer && !spec.skipTextInjection) {
    composer.focus();
    composer.dispatchEvent(makeInputEv('beforeinput'));
    composer.textContent = spec.message;
    composer.dispatchEvent(makeInputEv('input'));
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

    let composer = null;
    let sendBtn = null;
    let clickedPre = false;
    for (let attempt = 0; attempt < 60; attempt++) {
      composer = find(spec.composerSelectors);
      sendBtn = find(spec.sendButtonSelectors);
      if (spec.skipTextInjection) {
        if (sendBtn) break;
        if (composer && attempt >= 6) break;
      } else if (composer || sendBtn) {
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

    const needsTextInjection =
      composer && (!spec.skipTextInjection || (!sendBtn && !(composer.textContent || '').trim()));
    if (needsTextInjection) {
      composer.focus();
      composer.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'insertText', data: spec.message }));
      if (typeof document.execCommand === 'function') {
        document.execCommand('selectAll', false);
        document.execCommand('insertText', false, spec.message);
      } else {
        composer.textContent = spec.message;
      }
      composer.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: spec.message }));
      await sleep(220);
      sendBtn = find(spec.sendButtonSelectors);
    }

    if (sendBtn) {
      sendBtn.focus();
      sendBtn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      sendBtn.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
      sendBtn.click();
      return 'sent_via_button';
    }
    if (composer) {
      composer.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }));
      return 'sent_via_enter';
    }
    throw new Error('Composer element not found — confirm WebView session is logged in');
  })();`;
}
