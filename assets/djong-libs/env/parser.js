/**
 * Zero-dependency .env file parser with prototype-pollution protection.
 * @module parser
 */

/**
 * Keys explicitly rejected to prevent prototype pollution.
 * @type {ReadonlySet<string>}
 */
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Pattern for valid POSIX-style environment variable identifiers.
 * @type {RegExp}
 */
const VALID_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * Validates an environment variable key against prototype-pollution vectors
 * and identifier syntax rules.
 *
 * @param {string} key - Candidate variable name.
 * @param {number} line - 1-based line number for error reporting.
 * @throws {SyntaxError} If the key is forbidden or syntactically invalid.
 */
function assertValidKey(key, line) {
  if (FORBIDDEN_KEYS.has(key)) {
    throw new SyntaxError(`Line ${line}: Forbidden environment variable key "${key}"`);
  }
  if (!VALID_KEY_PATTERN.test(key)) {
    throw new SyntaxError(`Line ${line}: Invalid environment variable key "${key}"`);
  }
}

/**
 * Parses `.env` formatted text into a plain key-value object.
 *
 * Supports `KEY=VALUE`, `export KEY=VALUE`, single/double/backtick quotes,
 * escape sequences (`\n`, `\r`, `\t`, `\"`, `\\`) inside double quotes,
 * multiline quoted values, inline `#` comments, UTF-8 BOM stripping, and
 * rejects prototype-pollution keys (`__proto__`, `constructor`, `prototype`)
 * as well as invalid key names.
 *
 * @param {string | Buffer} input - Raw `.env` file content.
 * @returns {Record<string, string>} Parsed environment variables.
 * @throws {TypeError} If `input` is not a string or Buffer.
 * @throws {SyntaxError} If the input contains invalid keys or unterminated quotes.
 */
export function parseEnv(input) {
  const isBuf = typeof Buffer !== 'undefined' && Buffer.isBuffer(input);
  if (typeof input !== 'string' && !isBuf) {
    throw new TypeError('parseEnv expects a string or Buffer');
  }

  let text = typeof input === 'string' ? input : input.toString('utf8');

  // Strip UTF-8 BOM if present
  if (text.charCodeAt(0) === 0xfeff) {
    text = text.slice(1);
  }

  // Normalize CRLF and CR line endings to LF
  text = text.replace(/\r\n?/g, '\n');

  /** @type {Record<string, string>} */
  const result = {};
  const len = text.length;
  let i = 0;
  let line = 1;

  while (i < len) {
    // Skip leading horizontal whitespace
    while (i < len && (text[i] === ' ' || text[i] === '\t')) {
      i += 1;
    }

    // Skip blank lines
    if (i < len && text[i] === '\n') {
      i += 1;
      line += 1;
      continue;
    }

    if (i >= len) {
      break;
    }

    // Skip full-line comments
    if (text[i] === '#') {
      while (i < len && text[i] !== '\n') {
        i += 1;
      }
      if (i < len && text[i] === '\n') {
        i += 1;
        line += 1;
      }
      continue;
    }

    const entryLine = line;

    // Optional `export` prefix followed by horizontal whitespace
    if (
      text.startsWith('export', i) &&
      i + 6 < len &&
      (text[i + 6] === ' ' || text[i + 6] === '\t')
    ) {
      i += 6;
      while (i < len && (text[i] === ' ' || text[i] === '\t')) {
        i += 1;
      }
    }

    // Read key up to `=` or end of line
    const keyStart = i;
    while (i < len && text[i] !== '=' && text[i] !== '\n') {
      i += 1;
    }

    if (i >= len || text[i] !== '=') {
      const rawLine = text.slice(keyStart, i).trim();
      throw new SyntaxError(`Line ${entryLine}: Missing "=" assignment in "${rawLine}"`);
    }

    const key = text.slice(keyStart, i).trim();
    assertValidKey(key, entryLine);

    // Consume `=`
    i += 1;

    // Skip horizontal whitespace after `=`
    while (i < len && (text[i] === ' ' || text[i] === '\t')) {
      i += 1;
    }

    let value = '';

    if (i < len && (text[i] === '"' || text[i] === "'" || text[i] === '`')) {
      const quote = text[i];
      i += 1;
      let closed = false;

      while (i < len) {
        const ch = text[i];

        if (quote === '"' && ch === '\\' && i + 1 < len) {
          const next = text[i + 1];
          if (next === 'n') {
            value += '\n';
            i += 2;
            continue;
          }
          if (next === 'r') {
            value += '\r';
            i += 2;
            continue;
          }
          if (next === 't') {
            value += '\t';
            i += 2;
            continue;
          }
          if (next === '"' || next === '\\') {
            value += next;
            i += 2;
            continue;
          }
        }

        if (ch === quote) {
          closed = true;
          i += 1;
          break;
        }

        if (ch === '\n') {
          line += 1;
        }

        value += ch;
        i += 1;
      }

      if (!closed) {
        throw new SyntaxError(`Line ${entryLine}: Unterminated ${quote} quote for key "${key}"`);
      }

      // Skip trailing horizontal whitespace after closing quote
      while (i < len && (text[i] === ' ' || text[i] === '\t')) {
        i += 1;
      }

      // Allow inline comment or end of line after closing quote
      if (i < len && text[i] === '#') {
        while (i < len && text[i] !== '\n') {
          i += 1;
        }
      } else if (i < len && text[i] !== '\n') {
        throw new SyntaxError(
          `Line ${line}: Unexpected trailing characters after quoted value for key "${key}"`
        );
      }

      if (i < len && text[i] === '\n') {
        i += 1;
        line += 1;
      }
    } else {
      // Unquoted value: stops at newline or `#` inline comment
      const valStart = i;
      while (i < len && text[i] !== '\n' && text[i] !== '#') {
        i += 1;
      }
      value = text.slice(valStart, i).trimEnd();

      // Skip remainder of line if inline comment was encountered
      if (i < len && text[i] === '#') {
        while (i < len && text[i] !== '\n') {
          i += 1;
        }
      }

      if (i < len && text[i] === '\n') {
        i += 1;
        line += 1;
      }
    }

    Object.defineProperty(result, key, {
      value,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }

  return result;
}
