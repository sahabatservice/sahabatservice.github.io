import { BaseElement } from '../primitives.js';

const STYLES = `
:host {
  display: block;
  font-family: var(--djong-font-sans, system-ui, -apple-system, sans-serif);
  color: var(--djong-fg, #0f172a);
}

.tablist {
  display: flex;
  gap: 4px;
  border-bottom: 1px solid var(--djong-border, #cbd5e1);
}

:host([orientation="vertical"]) .wrapper {
  display: grid;
  grid-template-columns: 180px 1fr;
  gap: 16px;
}

:host([orientation="vertical"]) .tablist {
  flex-direction: column;
  border-bottom: none;
  border-right: 1px solid var(--djong-border, #cbd5e1);
  padding-right: 8px;
}

::slotted([slot="tab"]) {
  appearance: none;
  background: transparent;
  border: none;
  border-bottom: 2px solid transparent;
  padding: 10px 14px;
  cursor: pointer;
  color: var(--djong-fg-muted, #475569);
  font: inherit;
  font-size: 0.875rem;
  font-weight: 500;
  text-align: left;
}

::slotted([slot="tab"][aria-selected="true"]) {
  color: var(--djong-fg, #0f172a);
  border-bottom-color: var(--djong-accent, #0f172a);
}

::slotted([slot="tab"]:focus-visible) {
  outline: 2px solid var(--djong-focus-ring, #2563eb);
  outline-offset: -2px;
  border-radius: var(--djong-radius-sm, 5px);
}

.panels {
  padding-top: 14px;
}

:host([orientation="vertical"]) .panels {
  padding-top: 0;
}
`;

let tabUid = 0;

/**
 * Accessible tabs custom element (`<djong-tabs>`) supporting horizontal and vertical
 * orientations, roving tabindex keyboard navigation, and slotted tab/panel pairs.
 */
export class DjongTabs extends BaseElement {
  static tagName = 'djong-tabs';
  static observedAttributes = ['value', 'orientation'];

  /**
   * Initializes the tabs shadow DOM, tab/panel slots, and click/keyboard event listeners.
   */
  constructor() {
    super();
    if (typeof HTMLElement === 'undefined') return;
    this._uid = ++tabUid;
    this._root = this.attachShadow({ mode: 'open' });
    this._root.innerHTML = `
      <style>${STYLES}</style>
      <div class="wrapper" part="wrapper">
        <div class="tablist" part="tablist" role="tablist">
          <slot name="tab"></slot>
        </div>
        <div class="panels" part="panels">
          <slot name="panel"></slot>
        </div>
      </div>
    `;

    this._tablist = this._root.querySelector('.tablist');
    this._tabSlot = this._root.querySelector('slot[name="tab"]');
    this._panelSlot = this._root.querySelector('slot[name="panel"]');

    this._tabSlot.addEventListener('slotchange', () => this._setupTabs());
    this._panelSlot.addEventListener('slotchange', () => this._setupTabs());
    this._tablist.addEventListener('click', (event) => this._onClick(event));
    this._tablist.addEventListener('keydown', (event) => this._onKeyDown(event));
  }

  /**
   * Lifecycle hook invoked when the element is connected to the DOM.
   * Synchronizes orientation and wires ARIA attributes for slotted tabs and panels.
   */
  connectedCallback() {
    this._syncOrientation();
    this._setupTabs();
  }

  /**
   * Lifecycle hook invoked when an observed attribute changes.
   *
   * @param {string} name
   * @param {string | null} oldValue
   * @param {string | null} newValue
   */
  attributeChangedCallback(name, oldValue, newValue) {
    if (oldValue === newValue || !this._tablist) return;
    if (name === 'value') {
      this._activateByValue(newValue, false);
    } else if (name === 'orientation') {
      this._syncOrientation();
    }
  }

  /**
   * Returns the active tab value from the `value` attribute.
   *
   * @returns {string}
   */
  get value() {
    return this.getAttribute('value') || '';
  }

  /**
   * Sets the active tab `value` attribute.
   *
   * @param {string} val
   */
  set value(val) {
    this.setAttribute('value', String(val));
  }

  /**
   * Returns all elements currently assigned to the `tab` slot.
   *
   * @returns {Element[]}
   */
  getTabs() {
    if (!this._tabSlot) return [];
    return this._tabSlot.assignedElements({ flatten: true });
  }

  /**
   * Returns all elements currently assigned to the `panel` slot.
   *
   * @returns {Element[]}
   */
  getPanels() {
    if (!this._panelSlot) return [];
    return this._panelSlot.assignedElements({ flatten: true });
  }

  /**
   * Selects a tab by numeric index or string key, updates `value`, and emits `djong-change`.
   *
   * @param {string | number} valueOrIndex
   */
  select(valueOrIndex) {
    const tabs = this.getTabs();
    if (tabs.length === 0) return;

    let targetIndex = 0;
    if (typeof valueOrIndex === 'number') {
      targetIndex = Math.max(0, Math.min(valueOrIndex, tabs.length - 1));
    } else {
      const idx = tabs.findIndex((tab, i) => (tab.dataset.tab || String(i)) === String(valueOrIndex));
      targetIndex = idx >= 0 ? idx : 0;
    }

    const tab = tabs[targetIndex];
    const nextValue = tab.dataset.tab || String(targetIndex);
    this.setAttribute('value', nextValue);
    this._applySelection(targetIndex, true);
  }

  /**
   * Synchronizes the `aria-orientation` attribute on the tablist container.
   */
  _syncOrientation() {
    if (!this._tablist) return;
    const orientation = this.getAttribute('orientation') === 'vertical' ? 'vertical' : 'horizontal';
    this._tablist.setAttribute('aria-orientation', orientation);
  }

  /**
   * Assigns IDs, ARIA roles, and `aria-controls`/`aria-labelledby` links between tabs and panels,
   * then activates the initial tab.
   */
  _setupTabs() {
    const tabs = this.getTabs();
    const panels = this.getPanels();

    tabs.forEach((tab, index) => {
      const key = tab.dataset.tab || String(index);
      const tabId = tab.id || `djong-tab-${this._uid}-${key}`;
      const panel = panels.find((p) => p.dataset.panel === key) || panels[index];
      const panelId = panel ? panel.id || `djong-panel-${this._uid}-${key}` : '';

      tab.id = tabId;
      tab.setAttribute('role', 'tab');
      if (panel) {
        panel.id = panelId;
        panel.setAttribute('role', 'tabpanel');
        panel.setAttribute('aria-labelledby', tabId);
        tab.setAttribute('aria-controls', panelId);
      }
    });

    const initialValue = this.getAttribute('value');
    if (initialValue) {
      this._activateByValue(initialValue, false);
    } else if (tabs.length > 0) {
      this._applySelection(0, false);
    }
  }

  /**
   * Finds the tab matching `value` (falling back to index 0) and applies selection.
   *
   * @param {string | null} value
   * @param {boolean} emit
   */
  _activateByValue(value, emit) {
    const tabs = this.getTabs();
    if (tabs.length === 0) return;
    const idx = tabs.findIndex((tab, i) => (tab.dataset.tab || String(i)) === String(value));
    this._applySelection(idx >= 0 ? idx : 0, emit);
  }

  /**
   * Updates `aria-selected`, `tabindex`, and panel `hidden` states for the given tab index,
   * optionally dispatching a `djong-change` event.
   *
   * @param {number} activeIndex
   * @param {boolean} emit
   */
  _applySelection(activeIndex, emit) {
    const tabs = this.getTabs();
    const panels = this.getPanels();
    if (tabs.length === 0) return;

    const activeTab = tabs[activeIndex];
    const activeKey = activeTab.dataset.tab || String(activeIndex);

    tabs.forEach((tab, index) => {
      const selected = index === activeIndex;
      tab.setAttribute('aria-selected', selected ? 'true' : 'false');
      tab.setAttribute('tabindex', selected ? '0' : '-1');
    });

    panels.forEach((panel, index) => {
      const panelKey = panel.dataset.panel ?? String(index);
      const isMatch = panelKey === activeKey || (!panel.dataset.panel && index === activeIndex);
      panel.hidden = !isMatch;
    });

    if (emit) {
      this.dispatchEvent(
        new CustomEvent('djong-change', {
          bubbles: true,
          composed: true,
          detail: { value: activeKey, index: activeIndex }
        })
      );
    }
  }

  /**
   * Handles tablist click events to select and focus the clicked tab.
   *
   * @param {MouseEvent} event
   */
  _onClick(event) {
    const tabs = this.getTabs();
    const clicked = tabs.find((tab) => tab === event.target || tab.contains(event.target));
    if (!clicked) return;
    const index = tabs.indexOf(clicked);
    if (index >= 0) {
      this.select(index);
      clicked.focus();
    }
  }

  /**
   * Handles arrow, `Home`, and `End` keys to navigate between tabs according to orientation.
   *
   * @param {KeyboardEvent} event
   */
  _onKeyDown(event) {
    const tabs = this.getTabs();
    if (tabs.length === 0) return;
    const currentIndex = tabs.findIndex((tab) => tab.getAttribute('aria-selected') === 'true');
    const isVertical = this.getAttribute('orientation') === 'vertical';
    const nextKey = isVertical ? 'ArrowDown' : 'ArrowRight';
    const prevKey = isVertical ? 'ArrowUp' : 'ArrowLeft';

    let nextIndex = null;
    if (event.key === nextKey) {
      nextIndex = (currentIndex + 1) % tabs.length;
    } else if (event.key === prevKey) {
      nextIndex = (currentIndex - 1 + tabs.length) % tabs.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = tabs.length - 1;
    }

    if (nextIndex !== null) {
      event.preventDefault();
      this.select(nextIndex);
      tabs[nextIndex].focus();
    }
  }

  /**
   * Registers the `DjongTabs` custom element if not already defined.
   *
   * @param {string} [tag=DjongTabs.tagName]
   */
  static define(tag = DjongTabs.tagName) {
    if (typeof customElements !== 'undefined' && !customElements.get(tag)) {
      customElements.define(tag, DjongTabs);
    }
  }
}
