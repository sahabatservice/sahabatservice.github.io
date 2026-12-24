import { BaseElement } from '../primitives.js';

const STYLES = `
:host {
  position: fixed;
  z-index: 1000;
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-width: min(92vw, 380px);
  width: 100%;
  pointer-events: none;
  font-family: var(--djong-font-sans, system-ui, -apple-system, sans-serif);
}

:host([position="top-right"]), :host(:not([position])) {
  top: 16px;
  right: 16px;
}

:host([position="top-left"]) {
  top: 16px;
  left: 16px;
}

:host([position="bottom-right"]) {
  bottom: 16px;
  right: 16px;
}

:host([position="bottom-left"]) {
  bottom: 16px;
  left: 16px;
}

:host([position="top-center"]) {
  top: 16px;
  left: 50%;
  transform: translateX(-50%);
}

:host([position="bottom-center"]) {
  bottom: 16px;
  left: 50%;
  transform: translateX(-50%);
}

.toast {
  pointer-events: auto;
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 14px;
  border-radius: var(--djong-radius, 8px);
  border: 1px solid var(--djong-border, #cbd5e1);
  border-left-width: 4px;
  background: var(--djong-bg, #ffffff);
  color: var(--djong-fg, #0f172a);
  box-shadow: var(--djong-shadow, 0 10px 25px rgba(15, 23, 42, 0.14));
  font-size: 0.875rem;
  line-height: 1.45;
}

.toast[data-variant="info"] {
  border-left-color: var(--djong-info, #0369a1);
}

.toast[data-variant="success"] {
  border-left-color: var(--djong-success, #15803d);
}

.toast[data-variant="warning"] {
  border-left-color: var(--djong-warning, #b45309);
}

.toast[data-variant="error"] {
  border-left-color: var(--djong-danger, #dc2626);
}

.content {
  flex: 1 1 auto;
}

.title {
  font-weight: 600;
  margin-bottom: 2px;
}

.message {
  color: var(--djong-fg-muted, #475569);
}

.dismiss {
  appearance: none;
  border: none;
  background: transparent;
  color: var(--djong-fg-muted, #475569);
  cursor: pointer;
  padding: 2px 6px;
  border-radius: var(--djong-radius-sm, 5px);
  font-size: 0.95rem;
  line-height: 1;
}

.dismiss:hover {
  background: var(--djong-bg-muted, #f1f5f9);
  color: var(--djong-fg, #0f172a);
}

.dismiss:focus-visible {
  outline: 2px solid var(--djong-focus-ring, #2563eb);
  outline-offset: 2px;
}
`;

let toastSeq = 0;

/**
 * Accessible toast notification region custom element (`<djong-toast>`) supporting
 * multiple screen positions, severity variants, auto-dismiss timers, and queue limits.
 */
export class DjongToast extends BaseElement {
  static tagName = 'djong-toast';
  static observedAttributes = ['position', 'max'];

  /**
   * Initializes the toast container shadow DOM, live region, and active item map.
   */
  constructor() {
    super();
    if (typeof HTMLElement === 'undefined') return;
    this._items = new Map();
    this._root = this.attachShadow({ mode: 'open' });
    this._root.innerHTML = `
      <style>${STYLES}</style>
      <div class="region" part="region" aria-live="polite" aria-relevant="additions text"></div>
    `;
    this._region = this._root.querySelector('.region');
  }

  /**
   * Returns the maximum number of simultaneous visible toasts (defaults to 5).
   *
   * @returns {number}
   */
  get max() {
    const parsed = Number(this.getAttribute('max'));
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 5;
  }

  /**
   * Displays a new toast notification, schedules auto-dismissal if `duration > 0`,
   * and evicts the oldest toast when `max` is exceeded.
   *
   * @param {string | { title?: string, message?: string, variant?: 'info' | 'success' | 'warning' | 'error', duration?: number, dismissible?: boolean }} [options={}]
   * @returns {{ id: string, dismiss: () => void }}
   */
  push(options = {}) {
    const id = `djong-toast-${++toastSeq}`;
    if (!this._region || typeof document === 'undefined') {
      return { id, dismiss: () => {} };
    }

    const opts = typeof options === 'string' ? { message: options } : options;
    const variant = opts.variant || 'info';
    const duration = typeof opts.duration === 'number' ? opts.duration : 4000;
    const dismissible = opts.dismissible !== false;

    const itemEl = document.createElement('div');
    itemEl.className = 'toast';
    itemEl.setAttribute('part', 'toast');
    itemEl.setAttribute('data-variant', variant);
    itemEl.setAttribute('role', variant === 'error' || variant === 'warning' ? 'alert' : 'status');

    const contentEl = document.createElement('div');
    contentEl.className = 'content';

    if (opts.title) {
      const titleEl = document.createElement('div');
      titleEl.className = 'title';
      titleEl.textContent = String(opts.title);
      contentEl.appendChild(titleEl);
    }

    if (opts.message) {
      const msgEl = document.createElement('div');
      msgEl.className = 'message';
      msgEl.textContent = String(opts.message);
      contentEl.appendChild(msgEl);
    }

    itemEl.appendChild(contentEl);

    if (dismissible) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'dismiss';
      btn.setAttribute('aria-label', 'Dismiss notification');
      btn.innerHTML = '&times;';
      btn.addEventListener('click', () => this.dismiss(id));
      itemEl.appendChild(btn);
    }

    this._region.appendChild(itemEl);

    let timer = null;
    if (duration > 0) {
      timer = setTimeout(() => this.dismiss(id), duration);
    }

    this._items.set(id, { el: itemEl, timer });

    while (this._items.size > this.max) {
      const oldestKey = this._items.keys().next().value;
      this.dismiss(oldestKey);
    }

    return {
      id,
      dismiss: () => this.dismiss(id)
    };
  }

  /**
   * Dismisses a toast by ID, clears its timer, removes its DOM node, and emits `djong-dismiss`.
   *
   * @param {string} id
   */
  dismiss(id) {
    if (!this._items || !this._items.has(id)) return;
    const entry = this._items.get(id);
    if (entry.timer) clearTimeout(entry.timer);
    entry.el.remove();
    this._items.delete(id);
    this.dispatchEvent(new CustomEvent('djong-dismiss', { bubbles: true, composed: true, detail: { id } }));
  }

  /**
   * Dismisses all active toast notifications in this container.
   */
  clear() {
    if (!this._items) return;
    for (const id of Array.from(this._items.keys())) {
      this.dismiss(id);
    }
  }

  /**
   * Registers the `DjongToast` custom element if not already defined.
   *
   * @param {string} [tag=DjongToast.tagName]
   */
  static define(tag = DjongToast.tagName) {
    if (typeof customElements !== 'undefined' && !customElements.get(tag)) {
      customElements.define(tag, DjongToast);
    }
  }
}

/**
 * Programmatic toast notification API.
 * Auto-mounts a `<djong-toast>` host in `document.body` if one does not exist.
 * Safe no-op in Node.js / SSR environments.
 *
 * @param {string | { title?: string, message?: string, variant?: 'info' | 'success' | 'warning' | 'error', duration?: number, dismissible?: boolean, position?: string }} messageOrOptions
 * @param {{ title?: string, variant?: 'info' | 'success' | 'warning' | 'error', duration?: number, dismissible?: boolean, position?: string }} [options]
 * @returns {{ id: string, dismiss: () => void }}
 */
export function toast(messageOrOptions, options = {}) {
  const payload =
    typeof messageOrOptions === 'string'
      ? { ...options, message: messageOrOptions }
      : { ...messageOrOptions, ...options };

  if (typeof document === 'undefined') {
    return { id: `djong-toast-${++toastSeq}`, dismiss: () => {} };
  }

  DjongToast.define();
  let host = document.querySelector('djong-toast');
  if (!host) {
    host = document.createElement('djong-toast');
    if (payload.position) {
      host.setAttribute('position', payload.position);
    }
    document.body.appendChild(host);
  }

  return host.push(payload);
}

/**
 * Displays an informational toast notification.
 *
 * @param {string | Record<string, any>} message
 * @param {Record<string, any>} [options={}]
 * @returns {{ id: string, dismiss: () => void }}
 */
toast.info = (message, options = {}) => toast(message, { ...options, variant: 'info' });

/**
 * Displays a success toast notification.
 *
 * @param {string | Record<string, any>} message
 * @param {Record<string, any>} [options={}]
 * @returns {{ id: string, dismiss: () => void }}
 */
toast.success = (message, options = {}) => toast(message, { ...options, variant: 'success' });

/**
 * Displays a warning toast notification.
 *
 * @param {string | Record<string, any>} message
 * @param {Record<string, any>} [options={}]
 * @returns {{ id: string, dismiss: () => void }}
 */
toast.warning = (message, options = {}) => toast(message, { ...options, variant: 'warning' });

/**
 * Displays an error toast notification.
 *
 * @param {string | Record<string, any>} message
 * @param {Record<string, any>} [options={}]
 * @returns {{ id: string, dismiss: () => void }}
 */
toast.error = (message, options = {}) => toast(message, { ...options, variant: 'error' });
