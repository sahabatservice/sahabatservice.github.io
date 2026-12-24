/**
 * Typed environment schema definition, fail-fast validation, and secret redaction.
 * @module schema
 */

/**
 * Pattern matching common sensitive environment variable names.
 * @type {RegExp}
 */
const SENSITIVE_KEY_PATTERN = /SECRET|TOKEN|PASSWORD|KEY|PRIVATE/i;

/**
 * Redaction placeholder string.
 * @type {string}
 */
const REDACTED_VALUE = '[REDACTED]';

/**
 * Truthy string literals recognized by `env.boolean()`.
 * @type {ReadonlySet<string>}
 */
const TRUTHY_BOOLEANS = new Set(['true', '1', 'yes', 'on']);

/**
 * Falsy string literals recognized by `env.boolean()`.
 * @type {ReadonlySet<string>}
 */
const FALSY_BOOLEANS = new Set(['false', '0', 'no', 'off']);

/**
 * Error thrown by `defineEnv` when one or more environment variables fail validation.
 * Aggregates all missing and invalid variables in a single fail-fast error without
 * exposing secret values.
 */
export class EnvValidationError extends Error {
  /**
   * Creates an `EnvValidationError`.
   *
   * @param {Array<{ key: string, message: string }>} errors - Individual field validation failures.
   */
  constructor(errors) {
    const details = errors.map((item) => `  - ${item.key}: ${item.message}`).join('\n');
    super(`Environment validation failed (${errors.length} ${errors.length === 1 ? 'error' : 'errors'}):\n${details}`);
    this.name = 'EnvValidationError';
    /** @type {ReadonlyArray<Readonly<{ key: string, message: string }>>} */
    this.errors = Object.freeze(errors.map((item) => Object.freeze({ key: item.key, message: item.message })));
  }
}

/**
 * Recursively freezes plain objects and arrays so parsed config values cannot be mutated.
 *
 * @template T
 * @param {T} value - Value to freeze.
 * @returns {T} Frozen value.
 */
function deepFreeze(value) {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (!Object.isFrozen(value)) {
    Object.freeze(value);
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      deepFreeze(item);
    }
  } else {
    for (const prop of Object.values(value)) {
      deepFreeze(prop);
    }
  }
  return value;
}

/**
 * Immutable builder representing a single typed environment variable definition.
 *
 * @template T
 */
export class EnvField {
  /**
   * Creates a new `EnvField`.
   *
   * @param {object} config - Internal field configuration.
   * @param {(raw: string, isSecret: boolean) => T} config.parse - Parser and validator function.
   * @param {boolean} [config.isOptional=false] - Whether the variable may be omitted.
   * @param {boolean} [config.hasDefault=false] - Whether a default value is configured.
   * @param {T | undefined} [config.defaultValue=undefined] - Fallback value when unset.
   * @param {boolean} [config.isSecret=false] - Whether the value must be redacted and excluded from error messages.
   */
  constructor({ parse, isOptional = false, hasDefault = false, defaultValue = undefined, isSecret = false }) {
    /** @private */
    this._parse = parse;
    /** @type {boolean} */
    this.isOptional = isOptional;
    /** @type {boolean} */
    this.hasDefault = hasDefault;
    /** @type {T | undefined} */
    this.defaultValue = defaultValue;
    /** @type {boolean} */
    this.isSecret = isSecret;
    Object.freeze(this);
  }

  /**
   * Returns a new field definition that falls back to `value` when the variable is unset or empty.
   *
   * @param {T} value - Default value.
   * @returns {EnvField<T>} Cloned field with default configured.
   */
  default(value) {
    return new EnvField({
      parse: this._parse,
      isOptional: false,
      hasDefault: true,
      defaultValue: value,
      isSecret: this.isSecret,
    });
  }

  /**
   * Returns a new field definition that resolves to `undefined` when the variable is unset or empty.
   *
   * @returns {EnvField<T | undefined>} Cloned optional field.
   */
  optional() {
    return new EnvField({
      parse: this._parse,
      isOptional: true,
      hasDefault: false,
      defaultValue: undefined,
      isSecret: this.isSecret,
    });
  }

  /**
   * Marks the field as sensitive so its value is never printed in error messages
   * and is replaced with `"[REDACTED]"` by `redactEnv`.
   *
   * @returns {EnvField<T>} Cloned secret field.
   */
  secret() {
    return new EnvField({
      parse: this._parse,
      isOptional: this.isOptional,
      hasDefault: this.hasDefault,
      defaultValue: this.defaultValue,
      isSecret: true,
    });
  }

  /**
   * Parses and validates a raw environment variable value.
   *
   * @param {string | undefined} raw - Raw value from the source object.
   * @returns {T | undefined} Parsed and validated value.
   * @throws {Error} If the value is missing or invalid.
   */
  validate(raw) {
    if (raw === undefined || raw === '') {
      if (this.hasDefault) {
        return this.defaultValue;
      }
      if (this.isOptional) {
        return undefined;
      }
      throw new Error('Missing required environment variable');
    }

    return this._parse(String(raw), this.isSecret);
  }
}

/**
 * Formats a value snippet for non-secret error messages.
 *
 * @param {string} raw - Raw input string.
 * @param {boolean} isSecret - Whether the field is marked as secret.
 * @returns {string} Formatted snippet or empty string for secrets.
 */
function formatValueForError(raw, isSecret) {
  if (isSecret) {
    return '';
  }
  return ` (received "${raw}")`;
}

/**
 * Typed environment field builders.
 */
export const env = Object.freeze({
  /**
   * Defines a string environment variable.
   *
   * @param {object} [options] - String validation constraints.
   * @param {number} [options.min] - Minimum string length.
   * @param {number} [options.max] - Maximum string length.
   * @param {RegExp} [options.regex] - Regular expression the value must match.
   * @param {boolean} [options.secret=false] - Marks the field as secret.
   * @returns {EnvField<string>} String field definition.
   */
  string(options = {}) {
    const { min, max, regex, secret = false } = options;
    return new EnvField({
      isSecret: Boolean(secret),
      parse(raw, isSecret) {
        if (min !== undefined && raw.length < min) {
          throw new Error(`Expected string of length >= ${min} (received length ${raw.length})`);
        }
        if (max !== undefined && raw.length > max) {
          throw new Error(`Expected string of length <= ${max} (received length ${raw.length})`);
        }
        if (regex !== undefined && !regex.test(raw)) {
          throw new Error(`Value does not match pattern ${regex}${formatValueForError(raw, isSecret)}`);
        }
        return raw;
      },
    });
  },

  /**
   * Defines a numeric environment variable.
   *
   * @param {object} [options] - Numeric validation constraints.
   * @param {boolean} [options.int=false] - Requires an integer value.
   * @param {number} [options.min] - Minimum allowed numeric value.
   * @param {number} [options.max] - Maximum allowed numeric value.
   * @returns {EnvField<number>} Number field definition.
   */
  number(options = {}) {
    const { int = false, min, max } = options;
    return new EnvField({
      parse(raw, isSecret) {
        const trimmed = raw.trim();
        if (trimmed === '') {
          throw new Error('Expected a valid number');
        }
        const num = Number(trimmed);
        if (!Number.isFinite(num)) {
          throw new Error(`Expected a valid finite number${formatValueForError(raw, isSecret)}`);
        }
        if (int && !Number.isInteger(num)) {
          throw new Error(`Expected an integer${formatValueForError(raw, isSecret)}`);
        }
        if (min !== undefined && num < min) {
          throw new Error(`Expected number >= ${min}${formatValueForError(raw, isSecret)}`);
        }
        if (max !== undefined && num > max) {
          throw new Error(`Expected number <= ${max}${formatValueForError(raw, isSecret)}`);
        }
        return num;
      },
    });
  },

  /**
   * Defines a TCP/UDP network port environment variable (integer in range 1..65535).
   *
   * @returns {EnvField<number>} Port field definition.
   */
  port() {
    return new EnvField({
      parse(raw, isSecret) {
        const trimmed = raw.trim();
        const num = Number(trimmed);
        if (trimmed === '' || !Number.isInteger(num) || num < 1 || num > 65535) {
          throw new Error(`Expected a valid port integer between 1 and 65535${formatValueForError(raw, isSecret)}`);
        }
        return num;
      },
    });
  },

  /**
   * Defines a boolean environment variable.
   * Accepts `true`, `1`, `yes`, `on` (truthy) and `false`, `0`, `no`, `off` (falsy),
   * case-insensitively.
   *
   * @returns {EnvField<boolean>} Boolean field definition.
   */
  boolean() {
    return new EnvField({
      parse(raw, isSecret) {
        const normalized = raw.trim().toLowerCase();
        if (TRUTHY_BOOLEANS.has(normalized)) {
          return true;
        }
        if (FALSY_BOOLEANS.has(normalized)) {
          return false;
        }
        throw new Error(
          `Expected boolean (true/1/yes/on or false/0/no/off)${formatValueForError(raw, isSecret)}`
        );
      },
    });
  },

  /**
   * Defines a URL environment variable validated with the WHATWG `URL` parser.
   *
   * @param {object} [options] - URL validation constraints.
   * @param {string[]} [options.protocols] - Allowed URL protocols (e.g. `['https:', 'http:']` or `['https', 'http']`).
   * @returns {EnvField<string>} URL field definition.
   */
  url(options = {}) {
    const { protocols } = options;
    const normalizedProtocols = Array.isArray(protocols)
      ? protocols.map((p) => (p.endsWith(':') ? p.toLowerCase() : `${p.toLowerCase()}:`))
      : undefined;

    return new EnvField({
      parse(raw, isSecret) {
        let parsedUrl;
        try {
          parsedUrl = new URL(raw);
        } catch {
          throw new Error(`Expected a valid URL${formatValueForError(raw, isSecret)}`);
        }
        if (normalizedProtocols && !normalizedProtocols.includes(parsedUrl.protocol.toLowerCase())) {
          throw new Error(
            `Expected URL protocol to be one of [${normalizedProtocols.join(', ')}] (received "${parsedUrl.protocol}")`
          );
        }
        return raw;
      },
    });
  },

  /**
   * Defines an enumerated string environment variable restricted to an explicit allowlist.
   *
   * @template {readonly string[]} T
   * @param {T} values - Allowed string values.
   * @returns {EnvField<T[number]>} Enum field definition.
   * @throws {TypeError} If `values` is not a non-empty array of strings.
   */
  enum(values) {
    if (!Array.isArray(values) || values.length === 0) {
      throw new TypeError('env.enum() requires a non-empty array of allowed values');
    }
    const allowed = [...values];
    return new EnvField({
      parse(raw, isSecret) {
        if (!allowed.includes(raw)) {
          throw new Error(
            `Expected one of [${allowed.join(', ')}]${formatValueForError(raw, isSecret)}`
          );
        }
        return raw;
      },
    });
  },

  /**
   * Defines a JSON-encoded environment variable parsed via `JSON.parse`.
   *
   * @returns {EnvField<unknown>} JSON field definition.
   */
  json() {
    return new EnvField({
      parse(raw, isSecret) {
        try {
          return JSON.parse(raw);
        } catch {
          throw new Error(`Expected valid JSON${formatValueForError(raw, isSecret)}`);
        }
      },
    });
  },
});

/**
 * Validates environment variables against a schema and returns a deeply frozen
 * typed configuration object.
 *
 * Collects all missing and invalid variables before throwing `EnvValidationError`
 * so every configuration issue is surfaced in a single pass.
 *
 * @template {Record<string, EnvField<any>>} S
 * @param {S} schema - Map of environment variable names to `EnvField` definitions.
 * @param {object} [options] - Validation options.
 * @param {Record<string, string | undefined>} [options.source=process.env] - Source object containing raw env vars.
 * @param {boolean} [options.strict=false] - When `true`, rejects keys present in `source` that are not declared in `schema`.
 * @returns {Readonly<Record<string, any>>} Frozen validated configuration object.
 * @throws {TypeError} If `schema` is not an object or contains invalid field definitions.
 * @throws {EnvValidationError} If one or more variables fail validation.
 */
export function defineEnv(schema, options = {}) {
  if (schema === null || typeof schema !== 'object' || Array.isArray(schema)) {
    throw new TypeError('defineEnv expects a schema object');
  }

  const { source = (typeof process !== 'undefined' ? process.env : {}), strict = false } = options;

  /** @type {Record<string, unknown>} */
  const result = {};
  /** @type {Array<{ key: string, message: string }>} */
  const errors = [];

  for (const [key, field] of Object.entries(schema)) {
    if (!(field instanceof EnvField)) {
      throw new TypeError(`Schema entry "${key}" must be an EnvField created via env.*`);
    }

    const raw = Object.prototype.hasOwnProperty.call(source, key) ? source[key] : undefined;

    try {
      const value = field.validate(raw);
      Object.defineProperty(result, key, {
        value: deepFreeze(value),
        enumerable: true,
        writable: false,
        configurable: false,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      errors.push({ key, message });
    }
  }

  if (strict) {
    for (const key of Object.keys(source)) {
      if (!Object.prototype.hasOwnProperty.call(schema, key) && source[key] !== undefined) {
        errors.push({ key, message: 'Unexpected environment variable (strict mode)' });
      }
    }
  }

  if (errors.length > 0) {
    throw new EnvValidationError(errors);
  }

  return Object.freeze(result);
}

/**
 * Returns a log-safe shallow copy of a parsed environment object where fields
 * marked `.secret()` in `schema` and any key matching `SECRET|TOKEN|PASSWORD|KEY|PRIVATE`
 * (case-insensitive) are replaced with `"[REDACTED]"`.
 *
 * @param {Record<string, unknown>} parsed - Parsed environment configuration object.
 * @param {Record<string, EnvField<any>>} [schema={}] - Optional schema used to identify `.secret()` fields.
 * @returns {Record<string, unknown>} Sanitized object safe for logging.
 */
export function redactEnv(parsed, schema = {}) {
  /** @type {Record<string, unknown>} */
  const safe = {};

  for (const [key, value] of Object.entries(parsed)) {
    const field = schema && Object.prototype.hasOwnProperty.call(schema, key) ? schema[key] : undefined;
    const isSensitive =
      (field instanceof EnvField && field.isSecret) || SENSITIVE_KEY_PATTERN.test(key);

    Object.defineProperty(safe, key, {
      value: isSensitive && value !== undefined ? REDACTED_VALUE : value,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }

  return safe;
}
