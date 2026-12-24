import { BaseElement, validateFields } from '../primitives.js';

const STYLES = `
:host {
  display: block;
  font-family: var(--djong-font-sans, system-ui, -apple-system, sans-serif);
  color: var(--djong-fg, #0f172a);
}

.status {
  margin-top: 10px;
  font-size: 0.8125rem;
}

.status[data-state="error"] {
  color: var(--djong-danger, #dc2626);
}

.status[data-state="success"] {
  color: var(--djong-success, #15803d);
}
`;

const DANGEROUS_FIELD_NAMES = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Declarative form wrapper custom element (`<djong-form>`) providing HTML5/schema
 * validation, inline error rendering, accessible status announcements, and optional RPC submission.
 */
export class DjongForm extends BaseElement {
  static tagName = 'djong-form';
  static observedAttributes = ['rpc', 'method'];

  /**
   * Initializes the form wrapper shadow DOM, status live region, and submit handler.
   */
  constructor() {
    super();
    if (typeof HTMLElement === 'undefined') return;
    this._schema = null;
    this._submitting = false;

    this._root = this.attachShadow({ mode: 'open' });
    this._root.innerHTML = `
      <style>${STYLES}</style>
      <div class="container" part="container">
        <slot></slot>
        <div class="status" part="status" role="status" aria-live="polite" hidden></div>
      </div>
    `;
    this._statusEl = this._root.querySelector('.status');
    this._onSubmit = (event) => this._handleFormSubmit(event);
  }

  /**
   * Lifecycle hook invoked when the element is connected to the DOM.
   * Disables native browser validation on the inner `<form>` and attaches the submit listener.
   */
  connectedCallback() {
    const form = this._getInnerForm();
    if (form) {
      form.setAttribute('novalidate', '');
      form.addEventListener('submit', this._onSubmit);
    }
  }

  /**
   * Lifecycle hook invoked when the element is removed from the DOM.
   * Detaches the submit listener from the inner `<form>`.
   */
  disconnectedCallback() {
    const form = this._getInnerForm();
    if (form) {
      form.removeEventListener('submit', this._onSubmit);
    }
  }

  /**
   * Returns the custom validation schema object, or `null` if none is set.
   *
   * @returns {Record<string, Record<string, any>> | null}
   */
  get schema() {
    return this._schema;
  }

  /**
   * Sets a custom declarative validation schema merged with inferred HTML field rules.
   *
   * @param {Record<string, Record<string, any>> | null} value
   */
  set schema(value) {
    this._schema = value && typeof value === 'object' ? value : null;
  }

  /**
   * Collects current values from all named form fields inside the element.
   *
   * @returns {Record<string, any>}
   */
  getValues() {
    const values = {};
    const fields = this._getFieldElements();
    for (const el of fields) {
      const name = el.getAttribute('name');
      if (!name || DANGEROUS_FIELD_NAMES.has(name)) continue;
      if (el.type === 'checkbox') {
        values[name] = Boolean(el.checked);
      } else if (el.type === 'radio') {
        if (el.checked) values[name] = el.value;
        else if (!(name in values)) values[name] = '';
      } else {
        values[name] = el.value ?? '';
      }
    }
    return values;
  }

  /**
   * Builds a validation schema from HTML constraint attributes merged with `this.schema`.
   *
   * @returns {Record<string, Record<string, any>>}
   */
  inferSchema() {
    const inferred = {};
    const fields = this._getFieldElements();
    for (const el of fields) {
      const name = el.getAttribute('name');
      if (!name || DANGEROUS_FIELD_NAMES.has(name)) continue;
      const rules = {};
      if (el.hasAttribute('required')) rules.required = el.dataset.requiredMessage || true;
      if (el.hasAttribute('minlength')) rules.minLength = Number(el.getAttribute('minlength'));
      if (el.hasAttribute('maxlength')) rules.maxLength = Number(el.getAttribute('maxlength'));
      if (el.hasAttribute('min')) rules.min = Number(el.getAttribute('min'));
      if (el.hasAttribute('max')) rules.max = Number(el.getAttribute('max'));
      if (el.hasAttribute('pattern')) rules.pattern = el.getAttribute('pattern');
      if (el.getAttribute('type') === 'email') rules.email = true;
      if (el.getAttribute('type') === 'url') rules.url = true;
      inferred[name] = { ...rules, ...(this._schema?.[name] || {}) };
    }
    if (this._schema) {
      for (const [key, rules] of Object.entries(this._schema)) {
        if (!inferred[key]) inferred[key] = rules;
      }
    }
    return inferred;
  }

  /**
   * Validates all fields, renders inline error messages, and returns the validation result with values.
   *
   * @returns {{ valid: boolean, errors: Record<string, string[]>, values: Record<string, any> }}
   */
  validate() {
    const values = this.getValues();
    const schema = this.inferSchema();
    const result = validateFields(values, schema);
    this._renderFieldErrors(result.errors);
    return { ...result, values };
  }

  /**
   * Resets the inner native form, clears field errors, and clears the status message.
   */
  reset() {
    const form = this._getInnerForm();
    if (form && typeof form.reset === 'function') {
      form.reset();
    }
    this._renderFieldErrors({});
    this._setStatus('', '');
  }

  /**
   * Validates the form, dispatches `djong-invalid` or `djong-submit`, and optionally posts
   * JSON values to the configured `rpc` endpoint.
   *
   * @returns {Promise<{ ok: boolean, values?: Record<string, any>, errors?: Record<string, string[]>, status?: number, data?: any, error?: string }>}
   */
  async submit() {
    const result = this.validate();
    if (!result.valid) {
      this._setStatus('Please fix the highlighted validation errors.', 'error');
      this.dispatchEvent(
        new CustomEvent('djong-invalid', {
          bubbles: true,
          composed: true,
          detail: { errors: result.errors, values: result.values }
        })
      );
      return { ok: false, errors: result.errors };
    }

    this._setStatus('', '');
    const submitEvent = new CustomEvent('djong-submit', {
      bubbles: true,
      composed: true,
      cancelable: true,
      detail: { values: result.values }
    });
    const proceed = this.dispatchEvent(submitEvent);
    if (!proceed) return { ok: true, values: result.values };

    const rpcAttr = this.getAttribute('rpc');
    if (!rpcAttr || typeof fetch !== 'function') {
      return { ok: true, values: result.values };
    }

    const trimmedRpc = rpcAttr.trim();
    if (/^\/\//.test(trimmedRpc) || /^\/\\/.test(trimmedRpc) || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmedRpc)) {
      const message = 'Invalid RPC endpoint: external or protocol-relative URLs are not allowed.';
      this._setStatus(message, 'error');
      return { ok: false, error: message };
    }
    const endpoint = trimmedRpc.startsWith('/') ? trimmedRpc : `/__djong/rpc/${trimmedRpc}`;
    this._submitting = true;
    this.setAttribute('aria-busy', 'true');

    try {
      const response = await fetch(endpoint, {
        method: (this.getAttribute('method') || 'POST').toUpperCase(),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(result.values)
      });

      const contentType = response.headers.get('content-type') || '';
      const payload = contentType.includes('application/json') ? await response.json() : await response.text();

      if (!response.ok) {
        const message = (payload && typeof payload === 'object' && payload.error) || `Request failed (${response.status})`;
        this._setStatus(String(message), 'error');
        this.dispatchEvent(
          new CustomEvent('djong-rpc-error', {
            bubbles: true,
            composed: true,
            detail: { status: response.status, error: message, payload }
          })
        );
        return { ok: false, status: response.status, error: message };
      }

      this._setStatus('Submitted successfully.', 'success');
      this.dispatchEvent(
        new CustomEvent('djong-rpc-success', {
          bubbles: true,
          composed: true,
          detail: { status: response.status, data: payload }
        })
      );
      return { ok: true, status: response.status, data: payload };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this._setStatus(message, 'error');
      this.dispatchEvent(
        new CustomEvent('djong-rpc-error', {
          bubbles: true,
          composed: true,
          detail: { status: 0, error: message }
        })
      );
      return { ok: false, error: message };
    } finally {
      this._submitting = false;
      this.removeAttribute('aria-busy');
    }
  }

  /**
   * Intercepts native form submission and delegates to `submit()` unless a request is in flight.
   *
   * @param {SubmitEvent} event
   */
  _handleFormSubmit(event) {
    event.preventDefault();
    if (!this._submitting) {
      this.submit();
    }
  }

  /**
   * Returns the first child `<form>` element inside the component, if any.
   *
   * @returns {HTMLFormElement | null}
   */
  _getInnerForm() {
    return this.querySelector('form');
  }

  /**
   * Queries all named input, select, textarea, and `djong-combobox` elements in the light DOM.
   *
   * @returns {HTMLElement[]}
   */
  _getFieldElements() {
    return Array.from(this.querySelectorAll('input[name], select[name], textarea[name], djong-combobox[name]'));
  }

  /**
   * Updates `aria-invalid` attributes and `[data-error-for]` error containers for each field.
   *
   * @param {Record<string, string[]>} errors
   */
  _renderFieldErrors(errors) {
    const fields = this._getFieldElements();
    for (const el of fields) {
      const name = el.getAttribute('name');
      const messages = errors?.[name] || [];
      if (messages.length > 0) {
        el.setAttribute('aria-invalid', 'true');
      } else {
        el.removeAttribute('aria-invalid');
      }

      const safeName = String(name || '').replace(/["\\]/g, '\\$&');
      const errorSlot = this.querySelector(`[data-error-for="${safeName}"]`);
      if (errorSlot) {
        errorSlot.textContent = messages[0] || '';
        errorSlot.hidden = messages.length === 0;
      }
    }
  }

  /**
   * Updates or hides the shadow DOM status live region.
   *
   * @param {string} message
   * @param {string} state
   */
  _setStatus(message, state) {
    if (!this._statusEl) return;
    if (!message) {
      this._statusEl.textContent = '';
      this._statusEl.hidden = true;
      this._statusEl.removeAttribute('data-state');
      return;
    }
    this._statusEl.textContent = message;
    this._statusEl.setAttribute('data-state', state || 'info');
    this._statusEl.hidden = false;
  }

  /**
   * Registers the `DjongForm` custom element if not already defined.
   *
   * @param {string} [tag=DjongForm.tagName]
   */
  static define(tag = DjongForm.tagName) {
    if (typeof customElements !== 'undefined' && !customElements.get(tag)) {
      customElements.define(tag, DjongForm);
    }
  }
}
