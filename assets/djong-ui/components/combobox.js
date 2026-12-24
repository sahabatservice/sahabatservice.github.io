import { BaseElement, fuzzyFilter } from '../primitives.js';

const STYLES = `
:host {
  display: inline-block;
  position: relative;
  min-width: 240px;
  font-family: var(--djong-font-sans, system-ui, -apple-system, sans-serif);
  color: var(--djong-fg, #0f172a);
}

.field-label {
  display: block;
  font-size: 0.8125rem;
  font-weight: 500;
  margin-bottom: 4px;
}

.control {
  display: flex;
  align-items: center;
  border: 1px solid var(--djong-border, #cbd5e1);
  border-radius: var(--djong-radius-sm, 5px);
  background: var(--djong-bg, #ffffff);
  overflow: hidden;
}

.control:focus-within {
  outline: 2px solid var(--djong-focus-ring, #2563eb);
  outline-offset: 1px;
}

input {
  flex: 1 1 auto;
  border: none;
  background: transparent;
  color: var(--djong-fg, #0f172a);
  padding: 8px 10px;
  font: inherit;
  font-size: 0.875rem;
  outline: none;
  min-width: 0;
}

.toggle-btn {
  appearance: none;
  border: none;
  background: transparent;
  color: var(--djong-fg-muted, #475569);
  padding: 0 10px;
  cursor: pointer;
  font-size: 0.75rem;
}

.listbox {
  position: absolute;
  top: calc(100% + 4px);
  left: 0;
  right: 0;
  margin: 0;
  padding: 4px;
  list-style: none;
  background: var(--djong-bg, #ffffff);
  border: 1px solid var(--djong-border, #cbd5e1);
  border-radius: var(--djong-radius-sm, 5px);
  box-shadow: var(--djong-shadow, 0 8px 20px rgba(15, 23, 42, 0.14));
  max-height: 220px;
  overflow-y: auto;
  z-index: 400;
  display: none;
}

.listbox[data-open="true"] {
  display: block;
}

.option {
  padding: 8px 10px;
  border-radius: 4px;
  font-size: 0.875rem;
  cursor: pointer;
}

.option[data-active="true"],
.option:hover:not([aria-disabled="true"]) {
  background: var(--djong-bg-muted, #f1f5f9);
}

.option[aria-selected="true"] {
  font-weight: 600;
}

.option[aria-disabled="true"] {
  opacity: 0.5;
  cursor: not-allowed;
}

.empty {
  padding: 10px;
  font-size: 0.8125rem;
  color: var(--djong-fg-muted, #475569);
  text-align: center;
}
`;

let comboSeq = 0;

/**
 * Accessible, filterable combobox custom element (`<djong-combobox>`) with
 * fuzzy search, keyboard navigation, and light DOM `<option>` support.
 */
export class DjongCombobox extends BaseElement {
  static tagName = 'djong-combobox';
  static observedAttributes = ['value', 'placeholder', 'label', 'disabled', 'name'];

  /**
   * Initializes the combobox shadow DOM, ARIA relationships, and input/toggle event listeners.
   */
  constructor() {
    super();
    if (typeof HTMLElement === 'undefined') return;
    this._uid = ++comboSeq;
    this._options = [];
    this._filtered = [];
    this._isOpen = false;
    this._activeIndex = -1;

    this._root = this.attachShadow({ mode: 'open' });
    this._root.innerHTML = `
      <style>${STYLES}</style>
      <label class="field-label" part="label" for="djong-cb-input-${this._uid}" hidden></label>
      <div class="control" part="control">
        <input
          id="djong-cb-input-${this._uid}"
          type="text"
          part="input"
          role="combobox"
          autocomplete="off"
          aria-autocomplete="list"
          aria-expanded="false"
          aria-controls="djong-cb-list-${this._uid}"
        />
        <button type="button" class="toggle-btn" part="toggle" tabindex="-1" aria-label="Toggle options">v</button>
      </div>
      <ul id="djong-cb-list-${this._uid}" class="listbox" part="listbox" role="listbox" data-open="false"></ul>
    `;

    this._labelEl = this._root.querySelector('.field-label');
    this._input = this._root.querySelector('input');
    this._toggleBtn = this._root.querySelector('.toggle-btn');
    this._listbox = this._root.querySelector('.listbox');

    this._onDocClick = (event) => {
      if (this._isOpen && !event.composedPath().includes(this)) {
        this.close();
      }
    };

    this._input.addEventListener('focus', () => this.open());
    this._input.addEventListener('input', () => {
      this._isOpen = true;
      this._activeIndex = 0;
      this._renderOptions(this._input.value);
    });
    this._input.addEventListener('keydown', (event) => this._onKeyDown(event));
    this._toggleBtn.addEventListener('click', () => {
      if (this.disabled) return;
      if (this._isOpen) {
        this.close();
      } else {
        this.open();
        this._input.focus();
      }
    });
  }

  /**
   * Lifecycle hook invoked when the element is inserted into the DOM.
   * Loads light DOM options, syncs attributes/value, and registers outside-click handling.
   */
  connectedCallback() {
    this._readLightDomOptions();
    this._syncAttributes();
    this._syncInputFromValue();
    if (typeof document !== 'undefined') {
      document.addEventListener('click', this._onDocClick);
    }
  }

  /**
   * Lifecycle hook invoked when the element is removed from the DOM.
   * Cleans up the document click listener.
   */
  disconnectedCallback() {
    if (typeof document !== 'undefined') {
      document.removeEventListener('click', this._onDocClick);
    }
  }

  /**
   * Lifecycle hook invoked when an observed attribute changes.
   * Synchronizes label, placeholder, disabled state, and displayed input text.
   */
  attributeChangedCallback() {
    if (!this._input) return;
    this._syncAttributes();
    this._syncInputFromValue();
  }

  /**
   * Returns the normalized list of combobox options.
   *
   * @returns {Array<{ value: string, label: string, disabled: boolean }>}
   */
  get options() {
    return this._options || [];
  }

  /**
   * Replaces the combobox options from an array of strings or option objects.
   *
   * @param {Array<string | { value?: string, label?: string, disabled?: boolean }>} list
   */
  set options(list) {
    this._options = Array.isArray(list)
      ? list.map((item) =>
          typeof item === 'string'
            ? { value: item, label: item, disabled: false }
            : { value: String(item.value ?? item.label ?? ''), label: String(item.label ?? item.value ?? ''), disabled: Boolean(item.disabled) }
        )
      : [];
    this._syncInputFromValue();
    if (this._isOpen) {
      this._renderOptions(this._input.value);
    }
  }

  /**
   * Returns the currently selected option value.
   *
   * @returns {string}
   */
  get value() {
    return this.getAttribute('value') || '';
  }

  /**
   * Sets or clears the `value` attribute on the combobox element.
   *
   * @param {string | null | undefined} val
   */
  set value(val) {
    if (val === null || val === undefined || val === '') {
      this.removeAttribute('value');
    } else {
      this.setAttribute('value', String(val));
    }
  }

  /**
   * Indicates whether the combobox is disabled.
   *
   * @returns {boolean}
   */
  get disabled() {
    return this.hasAttribute('disabled');
  }

  /**
   * Enables or disables the combobox by toggling the `disabled` attribute.
   *
   * @param {boolean} val
   */
  set disabled(val) {
    if (val) {
      this.setAttribute('disabled', '');
    } else {
      this.removeAttribute('disabled');
    }
  }

  /**
   * Opens the options listbox and renders all available options.
   */
  open() {
    if (this.disabled || !this._listbox) return;
    this._isOpen = true;
    this._input.setAttribute('aria-expanded', 'true');
    this._listbox.setAttribute('data-open', 'true');
    this._renderOptions('');
  }

  /**
   * Closes the options listbox and restores the input display text from the selected value.
   */
  close() {
    if (!this._listbox) return;
    this._isOpen = false;
    this._input.setAttribute('aria-expanded', 'false');
    this._listbox.setAttribute('data-open', 'false');
    this._input.removeAttribute('aria-activedescendant');
    this._syncInputFromValue();
  }

  /**
   * Populates options from child `<option>` elements in the light DOM when no options are set.
   */
  _readLightDomOptions() {
    if (this._options.length > 0) return;
    const optionEls = Array.from(this.querySelectorAll('option'));
    if (optionEls.length === 0) return;
    this._options = optionEls.map((el) => ({
      value: el.getAttribute('value') ?? el.textContent.trim(),
      label: el.textContent.trim(),
      disabled: el.disabled
    }));
  }

  /**
   * Synchronizes the label, placeholder, and disabled state from host attributes to shadow DOM controls.
   */
  _syncAttributes() {
    const label = this.getAttribute('label');
    if (label) {
      this._labelEl.textContent = label;
      this._labelEl.hidden = false;
    } else {
      this._labelEl.hidden = true;
    }
    this._input.placeholder = this.getAttribute('placeholder') || 'Select an option...';
    this._input.disabled = this.disabled;
    this._toggleBtn.disabled = this.disabled;
  }

  /**
   * Updates the text input to display the label matching the current `value`.
   */
  _syncInputFromValue() {
    if (!this._input) return;
    const current = this._options.find((opt) => opt.value === this.value);
    if (current) {
      this._input.value = current.label;
    } else if (!this.value) {
      this._input.value = '';
    }
  }

  /**
   * Filters options using fuzzy matching and renders the listbox items.
   *
   * @param {string} query
   */
  _renderOptions(query) {
    if (!this._listbox || typeof document === 'undefined') return;
    this._filtered = fuzzyFilter(this._options, query, { keys: ['label', 'value'] });
    this._listbox.innerHTML = '';

    if (this._filtered.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'empty';
      empty.textContent = 'No matching options.';
      this._listbox.appendChild(empty);
      return;
    }

    if (this._activeIndex < 0 || this._activeIndex >= this._filtered.length) {
      this._activeIndex = 0;
    }

    this._filtered.forEach((opt, idx) => {
      const li = document.createElement('li');
      li.className = 'option';
      li.id = `djong-cb-opt-${this._uid}-${idx}`;
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', opt.value === this.value ? 'true' : 'false');
      li.setAttribute('data-active', idx === this._activeIndex ? 'true' : 'false');
      if (opt.disabled) {
        li.setAttribute('aria-disabled', 'true');
      }
      li.textContent = opt.label;
      li.addEventListener('mousedown', (event) => {
        event.preventDefault();
        if (!opt.disabled) {
          this._selectOption(opt);
        }
      });
      this._listbox.appendChild(li);
    });

    this._syncActiveOption();
  }

  /**
   * Updates the active highlight and `aria-activedescendant` attribute for the current option index.
   */
  _syncActiveOption() {
    const items = Array.from(this._listbox.querySelectorAll('[role="option"]'));
    items.forEach((el, idx) => {
      el.setAttribute('data-active', idx === this._activeIndex ? 'true' : 'false');
    });
    const active = items[this._activeIndex];
    if (active) {
      this._input.setAttribute('aria-activedescendant', active.id);
    }
  }

  /**
   * Selects an option, closes the listbox, and dispatches a `djong-change` event.
   *
   * @param {{ value: string, label: string, disabled: boolean }} opt
   */
  _selectOption(opt) {
    this.value = opt.value;
    this._input.value = opt.label;
    this.close();
    this.dispatchEvent(
      new CustomEvent('djong-change', {
        bubbles: true,
        composed: true,
        detail: { value: opt.value, option: opt }
      })
    );
  }

  /**
   * Handles keyboard navigation (`ArrowDown`, `ArrowUp`, `Home`, `End`, `Enter`, `Escape`) on the input.
   *
   * @param {KeyboardEvent} event
   */
  _onKeyDown(event) {
    if (!this._isOpen && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      this.open();
      return;
    }
    if (!this._isOpen) return;

    const count = this._filtered.length;
    if (event.key === 'ArrowDown' && count > 0) {
      event.preventDefault();
      this._activeIndex = (this._activeIndex + 1) % count;
      this._syncActiveOption();
    } else if (event.key === 'ArrowUp' && count > 0) {
      event.preventDefault();
      this._activeIndex = (this._activeIndex - 1 + count) % count;
      this._syncActiveOption();
    } else if (event.key === 'Home' && count > 0) {
      event.preventDefault();
      this._activeIndex = 0;
      this._syncActiveOption();
    } else if (event.key === 'End' && count > 0) {
      event.preventDefault();
      this._activeIndex = count - 1;
      this._syncActiveOption();
    } else if (event.key === 'Enter' && count > 0) {
      event.preventDefault();
      const opt = this._filtered[this._activeIndex];
      if (opt && !opt.disabled) {
        this._selectOption(opt);
      }
    } else if (event.key === 'Escape') {
      event.preventDefault();
      this.close();
    }
  }

  /**
   * Registers the `DjongCombobox` custom element if not already defined.
   *
   * @param {string} [tag=DjongCombobox.tagName]
   */
  static define(tag = DjongCombobox.tagName) {
    if (typeof customElements !== 'undefined' && !customElements.get(tag)) {
      customElements.define(tag, DjongCombobox);
    }
  }
}
