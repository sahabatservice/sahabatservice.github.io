/**
 * @djong/ui - Zero-dependency, accessible, SSR-safe Web Components & headless UI primitives.
 */

export {
  BaseElement,
  DEFAULT_LIGHT_TOKENS,
  DEFAULT_DARK_TOKENS,
  createFocusTrap,
  createThemeCss,
  filterRows,
  fuzzyFilter,
  fuzzyScore,
  paginateRows,
  sortRows,
  theme,
  toCsv,
  validateField,
  validateFields
} from './primitives.js';

export { DjongDialog } from './components/dialog.js';
export { DjongDrawer } from './components/drawer.js';
export { DjongTabs } from './components/tabs.js';
export { DjongToast, toast } from './components/toast.js';
export { DjongCommand } from './components/command.js';
export { DjongTable } from './components/table.js';
export { DjongCombobox } from './components/combobox.js';
export { DjongForm } from './components/form.js';

import { DjongDialog } from './components/dialog.js';
import { DjongDrawer } from './components/drawer.js';
import { DjongTabs } from './components/tabs.js';
import { DjongToast } from './components/toast.js';
import { DjongCommand } from './components/command.js';
import { DjongTable } from './components/table.js';
import { DjongCombobox } from './components/combobox.js';
import { DjongForm } from './components/form.js';

export const COMPONENT_REGISTRY = Object.freeze({
  'djong-dialog': DjongDialog,
  'djong-drawer': DjongDrawer,
  'djong-tabs': DjongTabs,
  'djong-toast': DjongToast,
  'djong-command': DjongCommand,
  'djong-table': DjongTable,
  'djong-combobox': DjongCombobox,
  'djong-form': DjongForm
});

/**
 * Registers all `@djong/ui` custom elements in the browser's `customElements` registry.
 * Safe no-op in Node.js / SSR environments.
 *
 * @param {{ prefix?: string }} [options]
 * @returns {string[]} List of tag names registered or verified.
 */
export function registerAll(options = {}) {
  const prefix = options.prefix || 'djong';
  const tags = [];

  for (const [defaultTag, ComponentClass] of Object.entries(COMPONENT_REGISTRY)) {
    const tag = prefix === 'djong' ? defaultTag : defaultTag.replace(/^djong-/, `${prefix}-`);
    tags.push(tag);
    if (typeof customElements !== 'undefined' && !customElements.get(tag)) {
      customElements.define(tag, ComponentClass);
    }
  }

  return tags;
}
