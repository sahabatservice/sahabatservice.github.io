/**
 * @djong/ui headless primitives.
 * Pure ES module logic with zero runtime dependencies and full SSR / Node.js compatibility.
 */

/**
 * SSR-safe base element class. Resolves to `HTMLElement` in browser environments
 * and falls back to an empty stub class in Node.js / SSR environments.
 */
export const BaseElement = typeof HTMLElement !== 'undefined' ? HTMLElement : class BaseElementStub {};

/**
 * Default light theme design tokens.
 */
export const DEFAULT_LIGHT_TOKENS = Object.freeze({
  bg: '#ffffff',
  'bg-subtle': '#f8fafc',
  'bg-muted': '#f1f5f9',
  fg: '#0f172a',
  'fg-muted': '#475569',
  border: '#cbd5e1',
  'border-strong': '#94a3b8',
  accent: '#0f172a',
  'accent-fg': '#ffffff',
  danger: '#dc2626',
  'danger-fg': '#ffffff',
  success: '#15803d',
  warning: '#b45309',
  info: '#0369a1',
  overlay: 'rgba(15, 23, 42, 0.45)',
  shadow: '0 10px 25px -5px rgba(15, 23, 42, 0.14), 0 4px 10px -4px rgba(15, 23, 42, 0.08)',
  radius: '8px',
  'radius-sm': '5px',
  'font-sans': 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
  'font-mono': 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
  'focus-ring': '#2563eb'
});

/**
 * Default dark theme design tokens.
 */
export const DEFAULT_DARK_TOKENS = Object.freeze({
  bg: '#0f172a',
  'bg-subtle': '#1e293b',
  'bg-muted': '#334155',
  fg: '#f8fafc',
  'fg-muted': '#94a3b8',
  border: '#334155',
  'border-strong': '#475569',
  accent: '#f8fafc',
  'accent-fg': '#0f172a',
  danger: '#ef4444',
  'danger-fg': '#ffffff',
  success: '#22c55e',
  warning: '#f59e0b',
  info: '#38bdf8',
  overlay: 'rgba(2, 6, 23, 0.7)',
  shadow: '0 12px 30px -5px rgba(0, 0, 0, 0.55), 0 4px 12px -4px rgba(0, 0, 0, 0.4)',
  radius: '8px',
  'radius-sm': '5px',
  'font-sans': 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
  'font-mono': 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
  'focus-ring': '#60a5fa'
});

/**
 * Computes a deterministic fuzzy match score for `query` against `target`.
 * Returns -1 when `query` does not match as an ordered subsequence of `target`.
 * Higher scores indicate closer matches (exact > prefix > word boundary > consecutive > subsequence).
 *
 * @param {string} query
 * @param {string} target
 * @returns {number}
 */
export function fuzzyScore(query, target) {
  const q = String(query ?? '').trim().toLowerCase();
  const t = String(target ?? '').toLowerCase();

  if (!q) return 0;
  if (!t) return -1;
  if (q === t) return 1000;

  let qi = 0;
  let score = 0;
  let consecutive = 0;

  for (let ti = 0; ti < t.length && qi < q.length; ti++) {
    if (t[ti] === q[qi]) {
      consecutive += 1;
      score += 10 + consecutive * 6;
      if (ti === 0) {
        score += 25;
      } else if (/[\s\-_./:]/.test(t[ti - 1])) {
        score += 18;
      }
      qi += 1;
    } else {
      consecutive = 0;
      score -= 1;
    }
  }

  if (qi !== q.length) return -1;

  if (t.startsWith(q)) {
    score += 60;
  } else if (t.includes(q)) {
    score += 30;
  }

  // Prefer shorter targets when match quality is otherwise equal.
  score -= Math.min(20, (t.length - q.length) * 0.25);
  return score;
}

/**
 * Filters and ranks an array of strings or objects using fuzzy matching.
 *
 * @template T
 * @param {T[]} items
 * @param {string} query
 * @param {{ keys?: string[], getText?: (item: T) => string, limit?: number }} [options]
 * @returns {T[]}
 */
export function fuzzyFilter(items, query, options = {}) {
  if (!Array.isArray(items)) return [];
  const q = String(query ?? '').trim();
  const limit = typeof options.limit === 'number' && options.limit > 0 ? options.limit : Infinity;

  if (!q) {
    return items.slice(0, limit);
  }

  const keys = Array.isArray(options.keys) ? options.keys : null;
  const getText = typeof options.getText === 'function' ? options.getText : null;

  const scored = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    let bestScore = -1;

    if (getText) {
      bestScore = fuzzyScore(q, getText(item));
    } else if (typeof item === 'string') {
      bestScore = fuzzyScore(q, item);
    } else if (item && typeof item === 'object') {
      const fields = keys && keys.length > 0 ? keys : Object.keys(item);
      for (const key of fields) {
        const val = item[key];
        if (val == null) continue;
        const text = Array.isArray(val) ? val.join(' ') : String(val);
        const s = fuzzyScore(q, text);
        if (s > bestScore) bestScore = s;
      }
    }

    if (bestScore >= 0) {
      scored.push({ item, score: bestScore, index: i });
    }
  }

  scored.sort((a, b) => (b.score - a.score) || (a.index - b.index));
  return scored.slice(0, limit).map((entry) => entry.item);
}

/**
 * Returns a new array of row objects sorted by `key` in `asc` or `desc` order.
 * Null and undefined values are always placed at the end.
 *
 * @template {Record<string, any>} T
 * @param {T[]} rows
 * @param {string} key
 * @param {'asc' | 'desc'} [direction='asc']
 * @returns {T[]}
 */
export function sortRows(rows, key, direction = 'asc') {
  if (!Array.isArray(rows)) return [];
  if (!key) return rows.slice();

  const factor = direction === 'desc' ? -1 : 1;

  return rows
    .map((row, index) => ({ row, index }))
    .sort((a, b) => {
      const av = a.row?.[key];
      const bv = b.row?.[key];

      const aNull = av === null || av === undefined || av === '';
      const bNull = bv === null || bv === undefined || bv === '';
      if (aNull && bNull) return a.index - b.index;
      if (aNull) return 1;
      if (bNull) return -1;

      let cmp = 0;
      if (typeof av === 'number' && typeof bv === 'number') {
        cmp = av - bv;
      } else if (av instanceof Date && bv instanceof Date) {
        cmp = av.getTime() - bv.getTime();
      } else if (typeof av === 'boolean' && typeof bv === 'boolean') {
        cmp = Number(av) - Number(bv);
      } else {
        const aNum = Number(av);
        const bNum = Number(bv);
        if (
          typeof av !== 'boolean' &&
          typeof bv !== 'boolean' &&
          !Number.isNaN(aNum) &&
          !Number.isNaN(bNum) &&
          String(av).trim() !== '' &&
          String(bv).trim() !== ''
        ) {
          cmp = aNum - bNum;
        } else {
          cmp = String(av).localeCompare(String(bv), undefined, { numeric: true, sensitivity: 'base' });
        }
      }

      if (cmp !== 0) return cmp * factor;
      return a.index - b.index;
    })
    .map((entry) => entry.row);
}

/**
 * Filters an array of row objects by case-insensitive substring match across specified keys (or all keys).
 *
 * @template {Record<string, any>} T
 * @param {T[]} rows
 * @param {string} query
 * @param {string[]} [keys]
 * @returns {T[]}
 */
export function filterRows(rows, query, keys) {
  if (!Array.isArray(rows)) return [];
  const q = String(query ?? '').trim().toLowerCase();
  if (!q) return rows.slice();

  return rows.filter((row) => {
    if (!row || typeof row !== 'object') return false;
    const targetKeys = Array.isArray(keys) && keys.length > 0 ? keys : Object.keys(row);
    for (const key of targetKeys) {
      const val = row[key];
      if (val != null && String(val).toLowerCase().includes(q)) {
        return true;
      }
    }
    return false;
  });
}

/**
 * Paginates an array of rows.
 *
 * @template T
 * @param {T[]} rows
 * @param {number} [page=1]
 * @param {number} [pageSize=10]
 * @returns {{ items: T[], page: number, pageSize: number, totalItems: number, totalPages: number, startIndex: number, endIndex: number }}
 */
export function paginateRows(rows, page = 1, pageSize = 10) {
  const list = Array.isArray(rows) ? rows : [];
  const safePageSize = Math.max(1, Math.floor(Number(pageSize) || 10));
  const totalItems = list.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / safePageSize));
  const safePage = Math.min(Math.max(1, Math.floor(Number(page) || 1)), totalPages);
  const startIndex = (safePage - 1) * safePageSize;
  const endIndex = Math.min(startIndex + safePageSize, totalItems);

  return {
    items: list.slice(startIndex, endIndex),
    page: safePage,
    pageSize: safePageSize,
    totalItems,
    totalPages,
    startIndex,
    endIndex
  };
}

/**
 * Escapes a single CSV cell according to RFC 4180.
 *
 * @param {unknown} value
 * @returns {string}
 */
function escapeCsvCell(value) {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Serializes row objects into an RFC 4180 CSV string.
 *
 * @param {Record<string, any>[]} rows
 * @param {Array<string | { key: string, label?: string }>} [columns]
 * @returns {string}
 */
export function toCsv(rows, columns) {
  const list = Array.isArray(rows) ? rows : [];
  let cols = [];

  if (Array.isArray(columns) && columns.length > 0) {
    cols = columns.map((col) =>
      typeof col === 'string'
        ? { key: col, label: col }
        : { key: col.key, label: col.label ?? col.key }
    );
  } else if (list.length > 0 && list[0] && typeof list[0] === 'object') {
    cols = Object.keys(list[0]).map((key) => ({ key, label: key }));
  }

  if (cols.length === 0) return '';

  const headerLine = cols.map((col) => escapeCsvCell(col.label)).join(',');
  const bodyLines = list.map((row) =>
    cols.map((col) => escapeCsvCell(row?.[col.key])).join(',')
  );

  return [headerLine, ...bodyLines].join('\r\n');
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Validates a single field value against declarative rules.
 *
 * @param {unknown} value
 * @param {Record<string, any>} [rules]
 * @param {Record<string, any>} [allValues]
 * @returns {string[]} Array of validation error messages (empty when valid).
 */
export function validateField(value, rules = {}, allValues = {}) {
  const errors = [];
  if (!rules || typeof rules !== 'object') return errors;

  const isEmpty =
    value === undefined ||
    value === null ||
    (typeof value === 'string' && value.trim() === '') ||
    (Array.isArray(value) && value.length === 0) ||
    value === false;

  if (rules.required && isEmpty) {
    errors.push(typeof rules.required === 'string' ? rules.required : 'This field is required.');
    return errors;
  }

  if (isEmpty) return errors;

  const str = String(value);

  if (typeof rules.minLength === 'number' && str.length < rules.minLength) {
    errors.push(rules.minLengthMessage || `Must be at least ${rules.minLength} characters.`);
  }

  if (typeof rules.maxLength === 'number' && str.length > rules.maxLength) {
    errors.push(rules.maxLengthMessage || `Must be at most ${rules.maxLength} characters.`);
  }

  if (typeof rules.min === 'number') {
    const num = Number(value);
    if (Number.isNaN(num) || num < rules.min) {
      errors.push(rules.minMessage || `Must be at least ${rules.min}.`);
    }
  }

  if (typeof rules.max === 'number') {
    const num = Number(value);
    if (Number.isNaN(num) || num > rules.max) {
      errors.push(rules.maxMessage || `Must be at most ${rules.max}.`);
    }
  }

  if (rules.email && !EMAIL_RE.test(str)) {
    errors.push(typeof rules.email === 'string' ? rules.email : 'Must be a valid email address.');
  }

  if (rules.url) {
    try {
      const parsed = new URL(str);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        errors.push(typeof rules.url === 'string' ? rules.url : 'Must be a valid http(s) URL.');
      }
    } catch {
      errors.push(typeof rules.url === 'string' ? rules.url : 'Must be a valid URL.');
    }
  }

  if (rules.pattern) {
    const re = rules.pattern instanceof RegExp ? rules.pattern : new RegExp(String(rules.pattern));
    if (!re.test(str)) {
      errors.push(rules.patternMessage || 'Value does not match the required format.');
    }
  }

  if (typeof rules.custom === 'function') {
    const result = rules.custom(value, allValues);
    if (typeof result === 'string' && result.length > 0) {
      errors.push(result);
    } else if (result === false) {
      errors.push(rules.customMessage || 'Invalid value.');
    }
  }

  return errors;
}

/**
 * Validates a map of field values against a declarative schema.
 *
 * @param {Record<string, any>} values
 * @param {Record<string, Record<string, any>>} schema
 * @returns {{ valid: boolean, errors: Record<string, string[]> }}
 */
export function validateFields(values = {}, schema = {}) {
  const errors = {};
  let valid = true;

  for (const [field, rules] of Object.entries(schema || {})) {
    const fieldErrors = validateField(values?.[field], rules, values);
    if (fieldErrors.length > 0) {
      errors[field] = fieldErrors;
      valid = false;
    }
  }

  return { valid, errors };
}

/**
 * Generates CSS custom properties (`--djong-*`) for a token map.
 *
 * @param {Record<string, string>} [tokens]
 * @param {{ selector?: string, prefix?: string }} [options]
 * @returns {string}
 */
export function createThemeCss(tokens = DEFAULT_LIGHT_TOKENS, options = {}) {
  const selector = String(options.selector || ':root').replace(/[{}<>]/g, '');
  const prefix = String(options.prefix || 'djong').replace(/[^a-zA-Z0-9_-]/g, '');
  const entries = Object.entries(tokens || {});
  if (entries.length === 0) return '';

  const declarations = entries
    .filter(([key]) => typeof key === 'string' && /^[-a-zA-Z0-9_]+$/.test(key))
    .map(([key, value]) => {
      const cleanKey = key.startsWith('--') ? key : `--${prefix}-${key}`;
      const cleanVal = String(value ?? '').replace(/[;{}<>]/g, '');
      return `  ${cleanKey}: ${cleanVal};`;
    })
    .join('\n');

  if (!declarations) return '';
  return `${selector} {\n${declarations}\n}`;
}

/**
 * Applies a theme mode ('light' | 'dark' | 'system') and/or custom token overrides.
 * In Node.js / SSR environments, returns the generated CSS string without touching DOM globals.
 *
 * @param {'light' | 'dark' | 'system' | Record<string, string>} [modeOrTokens='light']
 * @param {{ tokens?: Record<string, string>, target?: HTMLElement }} [options]
 * @returns {string} Generated CSS string for the active theme.
 */
export function theme(modeOrTokens = 'light', options = {}) {
  const isModeString = typeof modeOrTokens === 'string';
  const mode = isModeString ? modeOrTokens : 'custom';
  const baseTokens =
    mode === 'dark'
      ? DEFAULT_DARK_TOKENS
      : mode === 'light'
        ? DEFAULT_LIGHT_TOKENS
        : DEFAULT_LIGHT_TOKENS;

  const mergedTokens = isModeString
    ? { ...baseTokens, ...(options.tokens || {}) }
    : { ...DEFAULT_LIGHT_TOKENS, ...(modeOrTokens || {}) };

  const css =
    mode === 'system'
      ? [
          createThemeCss({ ...DEFAULT_LIGHT_TOKENS, ...(options.tokens || {}) }, { selector: ':root' }),
          `@media (prefers-color-scheme: dark) {\n${createThemeCss(
            { ...DEFAULT_DARK_TOKENS, ...(options.tokens || {}) },
            { selector: '  :root' }
          )}\n}`
        ].join('\n\n')
      : createThemeCss(mergedTokens, { selector: ':root' });

  if (typeof document !== 'undefined') {
    const target = options.target || document.documentElement;
    if (isModeString && target) {
      if (mode === 'system') {
        target.removeAttribute('data-djong-theme');
      } else {
        target.setAttribute('data-djong-theme', mode);
      }
    }

    let styleEl = document.querySelector('style[data-djong-theme-tokens]');
    if (!styleEl && document.head) {
      styleEl = document.createElement('style');
      styleEl.setAttribute('data-djong-theme-tokens', 'true');
      document.head.appendChild(styleEl);
    }
    if (styleEl) {
      styleEl.textContent = css;
    }
  }

  return css;
}

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'iframe',
  'object',
  'embed',
  '[contenteditable="true"]',
  '[tabindex]:not([tabindex="-1"])'
].join(', ');

/**
 * Creates a lightweight, SSR-safe focus trap for modal surfaces (dialogs, drawers, palettes).
 *
 * @param {HTMLElement | ShadowRoot | null} container
 * @param {{ initialFocus?: HTMLElement | string | null, returnFocus?: boolean }} [options]
 * @returns {{ activate: () => void, deactivate: () => void, isActive: () => boolean, getFocusable: () => HTMLElement[] }}
 */
export function createFocusTrap(container, options = {}) {
  let active = false;
  let previouslyFocused = null;
  const returnFocus = options.returnFocus !== false;

  function getFocusable() {
    if (!container || typeof container.querySelectorAll !== 'function') return [];
    return Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR)).filter((el) => {
      if (el.hasAttribute && el.hasAttribute('disabled')) return false;
      if (el.getAttribute && el.getAttribute('aria-hidden') === 'true') return false;
      return true;
    });
  }

  function handleKeyDown(event) {
    if (!active || event.key !== 'Tab') return;
    const focusables = getFocusable();
    if (focusables.length === 0) {
      event.preventDefault();
      return;
    }

    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const root = container && typeof container.getRootNode === 'function' ? container.getRootNode() : null;
    const activeEl =
      (root && 'activeElement' in root && root.activeElement) ||
      (typeof document !== 'undefined' ? document.activeElement : null);

    if (event.shiftKey) {
      if (activeEl === first || !focusables.includes(activeEl)) {
        event.preventDefault();
        last.focus();
      }
    } else if (activeEl === last || !focusables.includes(activeEl)) {
      event.preventDefault();
      first.focus();
    }
  }

  function activate() {
    if (active) return;
    active = true;
    if (typeof document !== 'undefined') {
      previouslyFocused = document.activeElement;
    }
    if (container && typeof container.addEventListener === 'function') {
      container.addEventListener('keydown', handleKeyDown);
    }

    let initial = null;
    if (typeof options.initialFocus === 'string' && container && typeof container.querySelector === 'function') {
      initial = container.querySelector(options.initialFocus);
    } else if (options.initialFocus && typeof options.initialFocus.focus === 'function') {
      initial = options.initialFocus;
    } else {
      const focusables = getFocusable();
      initial = focusables[0] || null;
    }

    if (initial && typeof initial.focus === 'function') {
      initial.focus();
    }
  }

  function deactivate() {
    if (!active) return;
    active = false;
    if (container && typeof container.removeEventListener === 'function') {
      container.removeEventListener('keydown', handleKeyDown);
    }
    if (returnFocus && previouslyFocused && typeof previouslyFocused.focus === 'function') {
      previouslyFocused.focus();
    }
    previouslyFocused = null;
  }

  return {
    activate,
    deactivate,
    isActive: () => active,
    getFocusable
  };
}
