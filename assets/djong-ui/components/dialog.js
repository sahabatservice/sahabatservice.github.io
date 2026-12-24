import { BaseElement } from '../primitives.js';

const STYLES = `
:host {
  display: contents;
  font-family: var(--djong-font-sans, system-ui, -apple-system, sans-serif);
}

dialog {
  padding: 0;
  border: 1px solid var(--djong-border, #cbd5e1);
  border-radius: var(--djong-radius, 8px);
  background: var(--djong-bg, #ffffff);
  color: var(--djong-fg, #0f172a);
  box-shadow: var(--djong-shadow, 0 10px 25px rgba(15, 23, 42, 0.16));
  max-width: min(92vw, 540px);
  width: 100%;
  overflow: hidden;
}

dialog::backdrop {
  background: var(--djong-overlay, rgba(15, 23, 42, 0.45));
  backdrop-filter: blur(2px);
}

.header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 16px 20px;
  border-bottom: 1px solid var(--djong-border, #cbd5e1);
}

.title {
  margin: 0;
  font-size: 1rem;
  font-weight: 600;
  line-height: 1.4;
}

.close-btn {
  appearance: none;
  border: 1px solid transparent;
  background: transparent;
  color: var(--djong-fg-muted, #475569);
  border-radius: var(--djong-radius-sm, 5px);
  width: 28px;
  height: 28px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  font-size: 1rem;
  line-height: 1;
}

.close-btn:hover {
  background: var(--djong-bg-muted, #f1f5f9);
  color: var(--djong-fg, #0f172a);
}

.close-btn:focus-visible {
  outline: 2px solid var(--djong-focus-ring, #2563eb);
  outline-offset: 2px;
}

.body {
  padding: 20px;
  font-size: 0.9375rem;
  line-height: 1.55;
}

.footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding: 12px 20px;
  border-top: 1px solid var(--djong-border, #cbd5e1);
  background: var(--djong-bg-subtle, #f8fafc);
}

.footer:empty {
  display: none;
}
`;

/**
 * Accessible dialog custom element (`<djong-dialog>`) backed by the native HTML `<dialog>` element.
 * Supports modal and non-modal modes, backdrop/Escape dismissal, and header/body/footer slots.
 */
export class DjongDialog extends BaseElement {
  static tagName = 'djong-dialog';
  static observedAttributes = ['open', 'label', 'modal', 'close-on-backdrop', 'close-on-esc'];

  /**
   * Initializes the dialog shadow DOM and binds close, cancel, backdrop, and slot listeners.
   */
  constructor() {
    super();
    if (typeof HTMLElement === 'undefined') return;
    this._root = this.attachShadow({ mode: 'open' });
    this._root.innerHTML = `
      <style>${STYLES}</style>
      <dialog part="dialog" aria-labelledby="djong-dialog-title">
        <div class="header" part="header">
          <h2 class="title" id="djong-dialog-title" part="title"><slot name="header"></slot></h2>
          <button type="button" class="close-btn" part="close-button" aria-label="Close dialog">&times;</button>
        </div>
        <div class="body" part="body"><slot></slot></div>
        <div class="footer" part="footer"><slot name="footer"></slot></div>
      </dialog>
    `;

    this._dialog = this._root.querySelector('dialog');
    this._titleEl = this._root.querySelector('#djong-dialog-title');
    this._closeBtn = this._root.querySelector('.close-btn');
    this._footerSlot = this._root.querySelector('slot[name="footer"]');
    this._footerEl = this._root.querySelector('.footer');

    this._closeBtn.addEventListener('click', () => this.close('dismiss'));
    this._dialog.addEventListener('cancel', (event) => {
      if (this.getAttribute('close-on-esc') === 'false') {
        event.preventDefault();
        return;
      }
      this._syncClosed('escape');
    });
    this._dialog.addEventListener('click', (event) => {
      if (event.target === this._dialog && this.getAttribute('close-on-backdrop') !== 'false') {
        this.close('backdrop');
      }
    });
    this._footerSlot.addEventListener('slotchange', () => this._syncFooterVisibility());
  }

  /**
   * Lifecycle hook invoked when the element is connected to the DOM.
   * Synchronizes the title label, footer visibility, and initial `open` state.
   */
  connectedCallback() {
    this._syncLabel();
    this._syncFooterVisibility();
    if (this.hasAttribute('open')) {
      this._openNative();
    }
  }

  /**
   * Lifecycle hook invoked when an observed attribute changes.
   *
   * @param {string} name
   * @param {string | null} oldValue
   * @param {string | null} newValue
   */
  attributeChangedCallback(name, oldValue, newValue) {
    if (oldValue === newValue || !this._dialog) return;
    if (name === 'open') {
      if (newValue !== null) {
        this._openNative();
      } else if (this._dialog.open) {
        this._dialog.close();
      }
    } else if (name === 'label') {
      this._syncLabel();
    }
  }

  /**
   * Indicates whether the dialog is currently open.
   *
   * @returns {boolean}
   */
  get open() {
    return this.hasAttribute('open');
  }

  /**
   * Opens or closes the dialog by toggling the `open` attribute.
   *
   * @param {boolean} value
   */
  set open(value) {
    if (value) {
      this.setAttribute('open', '');
    } else {
      this.removeAttribute('open');
    }
  }

  /**
   * Opens the dialog in non-modal mode and dispatches a `djong-open` event.
   */
  show() {
    if (!this._dialog) return;
    if (!this._dialog.open) {
      this._dialog.show();
    }
    if (!this.hasAttribute('open')) {
      this.setAttribute('open', '');
    }
    this.dispatchEvent(new CustomEvent('djong-open', { bubbles: true, composed: true }));
  }

  /**
   * Opens the dialog in modal mode and dispatches a `djong-open` event.
   */
  showModal() {
    if (!this._dialog) return;
    if (!this._dialog.open) {
      this._dialog.showModal();
    }
    if (!this.hasAttribute('open')) {
      this.setAttribute('open', '');
    }
    this.dispatchEvent(new CustomEvent('djong-open', { bubbles: true, composed: true }));
  }

  /**
   * Closes the dialog with an optional return value and dispatches a `djong-close` event.
   *
   * @param {string} [returnValue='']
   */
  close(returnValue = '') {
    if (!this._dialog) return;
    if (this._dialog.open) {
      this._dialog.close(returnValue);
    }
    this._syncClosed(returnValue);
  }

  /**
   * Opens the underlying native `<dialog>` using `show()` or `showModal()` based on the `modal` attribute.
   */
  _openNative() {
    if (!this._dialog || this._dialog.open) return;
    if (this.getAttribute('modal') === 'false') {
      this._dialog.show();
    } else {
      this._dialog.showModal();
    }
    this.dispatchEvent(new CustomEvent('djong-open', { bubbles: true, composed: true }));
  }

  /**
   * Removes the `open` attribute and dispatches a `djong-close` event with the return value.
   *
   * @param {string} returnValue
   */
  _syncClosed(returnValue) {
    if (this.hasAttribute('open')) {
      this.removeAttribute('open');
    }
    this.dispatchEvent(
      new CustomEvent('djong-close', {
        bubbles: true,
        composed: true,
        detail: { returnValue }
      })
    );
  }

  /**
   * Applies the `label` attribute as fallback title text when no header slot content is provided.
   */
  _syncLabel() {
    if (!this._titleEl) return;
    const slot = this._titleEl.querySelector('slot[name="header"]');
    const label = this.getAttribute('label');
    if (label && slot && slot.assignedNodes().length === 0) {
      slot.textContent = label;
    }
  }

  /**
   * Shows or hides the footer container depending on whether the footer slot has assigned nodes.
   */
  _syncFooterVisibility() {
    if (!this._footerEl || !this._footerSlot) return;
    const hasNodes = this._footerSlot.assignedNodes({ flatten: true }).length > 0;
    this._footerEl.style.display = hasNodes ? 'flex' : 'none';
  }

  /**
   * Registers the `DjongDialog` custom element if not already defined.
   *
   * @param {string} [tag=DjongDialog.tagName]
   */
  static define(tag = DjongDialog.tagName) {
    if (typeof customElements !== 'undefined' && !customElements.get(tag)) {
      customElements.define(tag, DjongDialog);
    }
  }
}
