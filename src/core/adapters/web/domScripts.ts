export interface DomAutomationSpec {
  composerSelectors: string[];
  sendButtonSelectors: string[];
  deliveryConfirmSelectors?: string[];
  preComposerClickText?: string;
  message: string;
  skipTextInjection?: boolean; // e.g. WhatsApp Web pre-populates via ?text= URL param
}

/**
 * Executes atomic text insertion and send action against a Document
 * (used in-process for unit testing and mirrored by `buildWebviewDomScript`).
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

  // Atomic single-mechanism text write:
  // - If skipTextInjection is true (WhatsApp Web ?text=...), never re-inject when text is already populated.
  // - Otherwise use execCommand('selectAll' + 'insertText') exclusively without duplicate beforeinput/input events.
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

    if (composer) {
      const prefilled = (composer.textContent || '').trim();
      if (spec.skipTextInjection) {
        // WhatsApp Web pre-populates ?text= from the URL; only inject if URL hydration left composer completely blank
        if (!prefilled && !sendBtn) {
          composer.focus();
          document.execCommand('selectAll', false);
          document.execCommand('insertText', false, spec.message);
          await sleep(250);
        }
      } else {
        // Atomic overwrite for Lexical / Draft.js / ProseMirror — DO NOT fire extra beforeinput/input events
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
