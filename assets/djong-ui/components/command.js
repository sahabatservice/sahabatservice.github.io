import { BaseElement, createFocusTrap, fuzzyFilter } from '../primitives.js';

const STYLES = `
:host {
  display: contents;
  font-family: var(--djong-font-sans, system-ui, -apple-system, sans-serif);
}

.backdrop {
  position: fixed;
  inset: 0;
  background: var(--djong-overlay, rgba(15, 23, 42, 0.45));
  display: none;
  align-items: flex-start;
  justify-content: center;
  padding-top: min(14vh, 120px);
  z-index: 950;
}

.backdrop[data-open="true"] {
  display: flex;
}

.palette {
  width: min(92vw, 560px);
  background: var(--djong-bg, #ffffff);
  color: var(--djong-fg, #0f172a);
  border: 1px solid var(--djong-border, #cbd5e1);
  border-radius: var(--djong-radius, 8px);
  box-shadow: var(--djong-shadow, 0 12px 30px rgba(15, 23, 42, 0.2));
  overflow: hidden;
}

.search-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px 14px;
  border-bottom: 1px solid var(--djong-border, #cbd5e1);
}

.search-input {
  flex: 1 1 auto;
  border: none;
  background: transparent;
  color: var(--djong-fg, #0f172a);
  font: inherit;
  font-size: 0.95rem;
  outline: none;
}

.kbd {
  font-family: var(--djong-font-mono, monospace);
  font-size: 0.72rem;
  padding: 2px 6px;
  border: 1px solid var(--djong-border, #cbd5e1);
  border-radius: 4px;
  color: var(--djong-fg-muted, #475569);
  background: var(--djong-bg-subtle, #f8fafc);
}

.list {
  max-height: 320px;
  overflow-y: auto;
  padding: 6px;
  margin: 0;
  list-style: none;
}

.group-label {
  padding: 6px 10px 4px;
  font-size: 0.72rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--djong-fg-muted, #475569);
}

.item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 9px 10px;
  border-radius: var(--djong-radius-sm, 5px);
  cursor: pointer;
  font-size: 0.875rem;
}

.item[aria-selected="true"],
.item:hover {
  background: var(--djong-bg-muted, #f1f5f9);
}

.item-meta {
  font-size: 0.75rem;
  color: var(--djong-fg-muted, #475569);
}

.empty {
  padding: 24px 12px;
  text-align: center;
  font-size: 0.875rem;
  color: var(--djong-fg-muted, #475569);
}
`;

/**
 * Accessible command palette custom element (`<djong-command>`) with
 * Cmd/Ctrl+K shortcut support, fuzzy search, grouped commands, and focus trapping.
 */
export class DjongCommand extends BaseElement {
  static tagName = 'djong-command';
  static observedAttributes = ['open', 'placeholder', 'shortcut'];

  /**
   * Initializes the command palette shadow DOM, focus trap, and keyboard/backdrop listeners.
   */
  constructor() {
    super();
    if (typeof HTMLElement === 'undefined') return;
    this._items = [];
    this._filtered = [];
    this._activeIndex = 0;

    this._root = this.attachShadow({ mode: 'open' });
    this._root.innerHTML = `
      <style>${STYLES}</style>
      <div class="backdrop" part="backdrop" data-open="false">
        <div class="palette" part="palette" role="dialog" aria-modal="true" aria-label="Command palette">
          <div class="search-row" part="search-row">
            <input
              type="text"
              class="search-input"
              part="input"
              role="combobox"
              aria-expanded="true"
              aria-autocomplete="list"
              aria-controls="djong-command-list"
              placeholder="Type a command or search..."
            />
            <span class="kbd">ESC</span>
          </div>
          <ul id="djong-command-list" class="list" part="list" role="listbox"></ul>
        </div>
      </div>
    `;

    this._backdrop = this._root.querySelector('.backdrop');
    this._palette = this._root.querySelector('.palette');
    this._input = this._root.querySelector('.search-input');
    this._list = this._root.querySelector('.list');
    this._trap = createFocusTrap(this._palette, { initialFocus: this._input });

    this._onGlobalKeyDown = (event) => {
      if (this.getAttribute('shortcut') !== 'false' && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        this.toggle();
      } else if (event.key === 'Escape' && this.open) {
        event.preventDefault();
        this.close();
      }
    };

    this._backdrop.addEventListener('click', (event) => {
      if (event.target === this._backdrop) {
        this.close();
      }
    });

    this._input.addEventListener('input', () => {
      this._activeIndex = 0;
      this._renderList();
    });

    this._input.addEventListener('keydown', (event) => this._onInputKeyDown(event));
  }

  /**
   * Lifecycle hook invoked when the element is connected to the DOM.
   * Loads inline JSON commands, renders the initial list, and binds global keyboard shortcuts.
   */
  connectedCallback() {
    this._loadInlineJson();
    this._syncPlaceholder();
    this._renderList();
    if (typeof document !== 'undefined') {
      document.addEventListener('keydown', this._onGlobalKeyDown);
    }
    if (this.hasAttribute('open')) {
      this._syncOpen(true);
    }
  }

  /**
   * Lifecycle hook invoked when the element is removed from the DOM.
   * Removes the global keyboard listener and deactivates the focus trap.
   */
  disconnectedCallback() {
    if (typeof document !== 'undefined') {
      document.removeEventListener('keydown', this._onGlobalKeyDown);
    }
    this._trap?.deactivate();
  }

  /**
   * Lifecycle hook invoked when an observed attribute changes.
   *
   * @param {string} name
   * @param {string | null} oldValue
   * @param {string | null} newValue
   */
  attributeChangedCallback(name, oldValue, newValue) {
    if (oldValue === newValue || !this._backdrop) return;
    if (name === 'open') {
      this._syncOpen(newValue !== null);
    } else if (name === 'placeholder') {
      this._syncPlaceholder();
    }
  }

  /**
   * Indicates whether the command palette is currently open.
   *
   * @returns {boolean}
   */
  get open() {
    return this.hasAttribute('open');
  }

  /**
   * Opens or closes the command palette by toggling the `open` attribute.
   *
   * @param {boolean} val
   */
  set open(val) {
    if (val) {
      this.setAttribute('open', '');
    } else {
      this.removeAttribute('open');
    }
  }

  /**
   * Returns the registered list of command items.
   *
   * @returns {Array<Record<string, any>>}
   */
  get items() {
    return this._items || [];
  }

  /**
   * Replaces the command items displayed in the palette.
   *
   * @param {Array<Record<string, any>>} list
   */
  set items(list) {
    this.setItems(list);
  }

  /**
   * Sets the command items, resets the active index, and re-renders the list.
   *
   * @param {Array<Record<string, any>>} list
   */
  setItems(list) {
    this._items = Array.isArray(list) ? list.slice() : [];
    this._activeIndex = 0;
    this._renderList();
  }

  /**
   * Opens the command palette.
   */
  show() {
    this.open = true;
  }

  /**
   * Closes the command palette.
   */
  close() {
    this.open = false;
  }

  /**
   * Toggles the command palette between open and closed states.
   */
  toggle() {
    this.open = !this.open;
  }

  /**
   * Parses command items from a child `<script type="application/json">` tag if no items are set.
   */
  _loadInlineJson() {
    if (this._items.length > 0) return;
    const script = this.querySelector('script[type="application/json"]');
    if (!script) return;
    try {
      const parsed = JSON.parse(script.textContent || '[]');
      if (Array.isArray(parsed)) {
        this._items = parsed;
      }
    } catch {
      // Ignore malformed inline JSON
    }
  }

  /**
   * Synchronizes the `placeholder` attribute to the search input element.
   */
  _syncPlaceholder() {
    if (!this._input) return;
    const placeholder = this.getAttribute('placeholder');
    if (placeholder) {
      this._input.placeholder = placeholder;
    }
  }

  /**
   * Updates backdrop visibility, focus trap state, and dispatches `djong-open` or `djong-close`.
   *
   * @param {boolean} isOpen
   */
  _syncOpen(isOpen) {
    if (!this._backdrop) return;
    this._backdrop.setAttribute('data-open', isOpen ? 'true' : 'false');
    if (isOpen) {
      this._input.value = '';
      this._activeIndex = 0;
      this._renderList();
      this._trap.activate();
      this.dispatchEvent(new CustomEvent('djong-open', { bubbles: true, composed: true }));
    } else {
      this._trap.deactivate();
      this.dispatchEvent(new CustomEvent('djong-close', { bubbles: true, composed: true }));
    }
  }

  /**
   * Filters command items against the current search query and renders grouped results.
   */
  _renderList() {
    if (!this._list || !this._input || typeof document === 'undefined') return;
    const query = this._input.value;
    this._filtered = fuzzyFilter(this._items, query, {
      keys: ['label', 'group', 'keywords', 'description']
    });

    this._list.innerHTML = '';

    if (this._filtered.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'empty';
      empty.textContent = 'No matching commands.';
      this._list.appendChild(empty);
      this._input.removeAttribute('aria-activedescendant');
      return;
    }

    if (this._activeIndex >= this._filtered.length) {
      this._activeIndex = 0;
    }

    let lastGroup = null;
    this._filtered.forEach((item, index) => {
      if (item.group && item.group !== lastGroup) {
        lastGroup = item.group;
        const groupEl = document.createElement('li');
        groupEl.className = 'group-label';
        groupEl.setAttribute('role', 'presentation');
        groupEl.textContent = String(item.group);
        this._list.appendChild(groupEl);
      }

      const li = document.createElement('li');
      li.className = 'item';
      li.id = `djong-cmd-opt-${index}`;
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', index === this._activeIndex ? 'true' : 'false');

      const labelSpan = document.createElement('span');
      labelSpan.textContent = String(item.label ?? item.id ?? '');
      li.appendChild(labelSpan);

      if (item.shortcut || item.description) {
        const meta = document.createElement('span');
        meta.className = item.shortcut ? 'kbd' : 'item-meta';
        meta.textContent = String(item.shortcut || item.description);
        li.appendChild(meta);
      }

      li.addEventListener('mouseenter', () => {
        this._activeIndex = index;
        this._updateActiveOption();
      });

      li.addEventListener('click', () => this._selectIndex(index));
      this._list.appendChild(li);
    });

    this._updateActiveOption();
  }

  /**
   * Synchronizes `aria-selected`, `aria-activedescendant`, and scroll position for the active item.
   */
  _updateActiveOption() {
    if (!this._list || !this._input) return;
    const options = Array.from(this._list.querySelectorAll('[role="option"]'));
    options.forEach((opt, idx) => {
      opt.setAttribute('aria-selected', idx === this._activeIndex ? 'true' : 'false');
    });
    const active = options[this._activeIndex];
    if (active) {
      this._input.setAttribute('aria-activedescendant', active.id);
      if (typeof active.scrollIntoView === 'function') {
        active.scrollIntoView({ block: 'nearest' });
      }
    }
  }

  /**
   * Handles arrow key navigation and `Enter` selection within the search input.
   *
   * @param {KeyboardEvent} event
   */
  _onInputKeyDown(event) {
    const count = this._filtered.length;
    if (count === 0) return;

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      this._activeIndex = (this._activeIndex + 1) % count;
      this._updateActiveOption();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      this._activeIndex = (this._activeIndex - 1 + count) % count;
      this._updateActiveOption();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      this._selectIndex(this._activeIndex);
    }
  }

  /**
   * Closes the palette, invokes the selected item's action callback if present,
   * and dispatches a `djong-select` event.
   *
   * @param {number} index
   */
  _selectIndex(index) {
    const item = this._filtered[index];
    if (!item) return;
    this.close();
    if (typeof item.action === 'function') {
      item.action(item);
    }
    this.dispatchEvent(
      new CustomEvent('djong-select', {
        bubbles: true,
        composed: true,
        detail: { item }
      })
    );
  }

  /**
   * Registers the `DjongCommand` custom element if not already defined.
   *
   * @param {string} [tag=DjongCommand.tagName]
   */
  static define(tag = DjongCommand.tagName) {
    if (typeof customElements !== 'undefined' && !customElements.get(tag)) {
      customElements.define(tag, DjongCommand);
    }
  }
}
