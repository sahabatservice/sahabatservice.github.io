import { ValidationError, createIssue } from './errors.js';

/**
 * Draft 2020-12 JSON Schema dialect URI.
 * @type {string}
 */
export const JSON_SCHEMA_DRAFT_2020_12 = 'https://json-schema.org/draft/2020-12/schema';

/**
 * Default maximum recursion depth to defend against deeply nested DoS payloads.
 * @type {number}
 */
export const DEFAULT_MAX_DEPTH = 64;

/**
 * Property names blocked to prevent prototype pollution.
 * @type {Set<string>}
 */
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Fixed-length, non-backtracking UUID regex.
 * @type {RegExp}
 */
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Single-pass character class for email local-part characters.
 * @type {RegExp}
 */
const EMAIL_LOCAL_REGEX = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+$/;

/**
 * Single-pass character class for DNS label characters.
 * @type {RegExp}
 */
const DOMAIN_LABEL_REGEX = /^[A-Za-z0-9-]+$/;

/**
 * Single-pass character class for top-level domain labels.
 * @type {RegExp}
 */
const TLD_REGEX = /^[A-Za-z]{2,}$/;

/**
 * Safely define an own enumerable data property without triggering prototype setters.
 *
 * @param {Record<string, unknown>} target - Target plain object.
 * @param {string} key - Property name.
 * @param {unknown} value - Property value.
 * @returns {void}
 */
function safeSet(target, key, value) {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

/**
 * Check whether a value is a non-null, non-array plain-like object.
 *
 * @param {unknown} value - Value to inspect.
 * @returns {boolean} True if value is a non-null, non-array object.
 */
function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Linear-time, ReDoS-safe email address validator.
 *
 * @param {string} value - Candidate email string.
 * @returns {boolean} True when value is a syntactically valid email address.
 */
function isValidEmail(value) {
  if (value.length === 0 || value.length > 254) {
    return false;
  }

  const atIndex = value.indexOf('@');
  if (atIndex <= 0 || atIndex !== value.lastIndexOf('@')) {
    return false;
  }

  const local = value.slice(0, atIndex);
  const domain = value.slice(atIndex + 1);

  if (local.length === 0 || local.length > 64 || domain.length === 0 || domain.length > 253) {
    return false;
  }

  if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) {
    return false;
  }

  if (!EMAIL_LOCAL_REGEX.test(local)) {
    return false;
  }

  if (domain.startsWith('.') || domain.endsWith('.') || !domain.includes('.')) {
    return false;
  }

  const labels = domain.split('.');
  for (let i = 0; i < labels.length; i += 1) {
    const label = labels[i];
    if (label.length === 0 || label.length > 63) {
      return false;
    }
    if (label.startsWith('-') || label.endsWith('-')) {
      return false;
    }
    if (!DOMAIN_LABEL_REGEX.test(label)) {
      return false;
    }
  }

  const tld = labels[labels.length - 1];
  return TLD_REGEX.test(tld);
}

/**
 * Linear-time, ReDoS-safe URL validator backed by the WHATWG URL parser.
 *
 * @param {string} value - Candidate URL string.
 * @returns {boolean} True when value is a valid URL.
 */
function isValidUrl(value) {
  if (value.length === 0 || value.length > 2048) {
    return false;
  }
  try {
    const parsed = new URL(value);
    return parsed.protocol.length > 0;
  } catch {
    return false;
  }
}

/**
 * Describe the runtime type of a value for error messages.
 *
 * @param {unknown} value - Input value.
 * @returns {string} Type label.
 */
function getTypeLabel(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (value instanceof Date) return 'date';
  if (typeof value === 'number' && Number.isNaN(value)) return 'NaN';
  return typeof value;
}

/**
 * Normalize a key list or key selection map into a Set of allowed key names.
 *
 * @param {string[] | Record<string, boolean>} keys - Keys to select.
 * @returns {Set<string>} Normalized key set.
 */
function normalizeKeySet(keys) {
  if (Array.isArray(keys)) {
    return new Set(keys);
  }
  const set = new Set();
  if (isPlainObject(keys)) {
    for (const key of Object.keys(keys)) {
      if (keys[key]) {
        set.add(key);
      }
    }
  }
  return set;
}

/**
 * @typedef {Object} ParseOptions
 * @property {number} [maxDepth=64] - Maximum allowed nesting depth.
 */

/**
 * @typedef {Object} ParseContext
 * @property {(string|number)[]} path - Current path segments.
 * @property {number} depth - Current recursion depth.
 * @property {number} maxDepth - Maximum recursion depth.
 * @property {import('./errors.js').ValidationIssue[]} issues - Accumulated issues.
 */

/**
 * @typedef {Object} SafeParseSuccess
 * @property {true} success - Indicates validation succeeded.
 * @property {any} data - Parsed and validated output value.
 */

/**
 * @typedef {Object} SafeParseFailure
 * @property {false} success - Indicates validation failed.
 * @property {ValidationError} error - Structured validation error.
 */

/**
 * @typedef {SafeParseSuccess | SafeParseFailure} SafeParseResult
 */

/**
 * @typedef {Object} Refinement
 * @property {(value: any) => boolean} check - Predicate returning true when valid.
 * @property {string} message - Error message when refinement fails.
 */

/**
 * Base immutable schema class providing shared parsing, modifier, and JSON Schema methods.
 */
export class BaseSchema {
  /**
   * Create a base schema instance.
   *
   * @param {Object} [config] - Base configuration.
   * @param {string} [config.description] - Optional schema description.
   * @param {Refinement[]} [config.refinements] - Post-validation refinement predicates.
   */
  constructor(config = {}) {
    /** @type {string | undefined} */
    this._description = config.description;
    /** @type {Refinement[]} */
    this._refinements = config.refinements ? [...config.refinements] : [];
  }

  /**
   * Clone this schema with overridden configuration fields.
   * Subclasses must override this method to preserve immutability.
   *
   * @param {Record<string, unknown>} _overrides - Config fields to override.
   * @returns {this} New schema instance.
   */
  _clone(_overrides) {
    throw new Error('_clone must be implemented by subclasses');
  }

  /**
   * Internal validation routine implemented by subclasses.
   *
   * @param {unknown} _input - Raw input value.
   * @param {ParseContext} _ctx - Parse context.
   * @returns {{ ok: boolean, value?: unknown }} Parse outcome.
   */
  _parse(_input, _ctx) {
    throw new Error('_parse must be implemented by subclasses');
  }

  /**
   * Internal JSON Schema representation without the root `$schema` header.
   *
   * @returns {Record<string, unknown>} JSON Schema node.
   */
  _toJsonSchema() {
    throw new Error('_toJsonSchema must be implemented by subclasses');
  }

  /**
   * Execute parsing with depth guard and refinements.
   *
   * @param {unknown} input - Raw input value.
   * @param {ParseContext} ctx - Parse context.
   * @returns {{ ok: boolean, value?: unknown }} Parse outcome.
   */
  _run(input, ctx) {
    if (ctx.depth > ctx.maxDepth) {
      ctx.issues.push(
        createIssue(
          ctx.path,
          'max_depth_exceeded',
          `Maximum nesting depth of ${ctx.maxDepth} exceeded`,
        ),
      );
      return { ok: false };
    }

    const result = this._parse(input, ctx);
    if (!result.ok) {
      return result;
    }

    let ok = true;
    for (const refinement of this._refinements) {
      let passed = false;
      try {
        passed = Boolean(refinement.check(result.value));
      } catch {
        passed = false;
      }
      if (!passed) {
        ctx.issues.push(createIssue(ctx.path, 'custom', refinement.message));
        ok = false;
      }
    }

    return ok ? { ok: true, value: result.value } : { ok: false };
  }

  /**
   * Parse and validate input, returning the parsed value or throwing ValidationError.
   *
   * @param {unknown} input - Input value to validate.
   * @param {ParseOptions} [options] - Optional parse settings.
   * @returns {any} Validated value.
   */
  parse(input, options = {}) {
    const result = this.safeParse(input, options);
    if (!result.success) {
      throw result.error;
    }
    return result.data;
  }

  /**
   * Parse and validate input without throwing.
   *
   * @param {unknown} input - Input value to validate.
   * @param {ParseOptions} [options] - Optional parse settings.
   * @returns {SafeParseResult} Result object with success flag and data or error.
   */
  safeParse(input, options = {}) {
    const maxDepth =
      typeof options.maxDepth === 'number' && Number.isInteger(options.maxDepth) && options.maxDepth >= 0
        ? options.maxDepth
        : DEFAULT_MAX_DEPTH;

    /** @type {ParseContext} */
    const ctx = {
      path: [],
      depth: 0,
      maxDepth,
      issues: [],
    };

    const outcome = this._run(input, ctx);
    if (!outcome.ok || ctx.issues.length > 0) {
      return {
        success: false,
        error: new ValidationError(ctx.issues),
      };
    }

    return {
      success: true,
      data: outcome.value,
    };
  }

  /**
   * Mark this schema as optional (accepts `undefined`).
   *
   * @returns {OptionalSchema} Wrapped optional schema.
   */
  optional() {
    return new OptionalSchema(this);
  }

  /**
   * Mark this schema as nullable (accepts `null`).
   *
   * @returns {NullableSchema} Wrapped nullable schema.
   */
  nullable() {
    return new NullableSchema(this);
  }

  /**
   * Provide a fallback value or factory when input is `undefined`.
   *
   * @param {unknown} defaultValue - Static default value or zero-argument factory function.
   * @returns {DefaultSchema} Wrapped schema with default behavior.
   */
  default(defaultValue) {
    return new DefaultSchema(this, defaultValue);
  }

  /**
   * Attach a human-readable description exported to JSON Schema.
   *
   * @param {string} text - Description text.
   * @returns {this} Cloned schema with description.
   */
  describe(text) {
    return this._clone({ description: String(text) });
  }

  /**
   * Add a custom validation refinement predicate.
   *
   * @param {(value: any) => boolean} fn - Validation predicate.
   * @param {string} [message='Invalid input'] - Failure message when predicate returns false.
   * @returns {this} Cloned schema with added refinement.
   */
  refine(fn, message = 'Invalid input') {
    return this._clone({
      refinements: [...this._refinements, { check: fn, message }],
    });
  }

  /**
   * Transform the validated output value using a mapping function.
   *
   * @param {(value: any) => any} fn - Transformation function.
   * @returns {TransformSchema} Wrapped transform schema.
   */
  transform(fn) {
    return new TransformSchema(this, fn);
  }

  /**
   * Indicate whether this schema accepts `undefined` as an omitted object property.
   *
   * @returns {boolean} True when optional or defaulted.
   */
  _isOptional() {
    return false;
  }

  /**
   * Apply description metadata to a generated JSON Schema node.
   *
   * @param {Record<string, unknown>} node - JSON Schema node.
   * @returns {Record<string, unknown>} Enriched JSON Schema node.
   */
  _applyMeta(node) {
    if (this._description !== undefined) {
      return { ...node, description: this._description };
    }
    return node;
  }

  /**
   * Export this schema as a JSON Schema Draft 2020-12 document.
   *
   * @param {{ includeDialect?: boolean }} [options] - Export options.
   * @returns {Record<string, unknown>} JSON Schema Draft 2020-12 object.
   */
  toJsonSchema(options = {}) {
    const includeDialect = options.includeDialect !== false;
    const body = this._toJsonSchema();
    if (includeDialect) {
      return {
        $schema: JSON_SCHEMA_DRAFT_2020_12,
        ...body,
      };
    }
    return body;
  }
}

/**
 * Schema for validating string values with chainable transforms and constraints.
 */
export class StringSchema extends BaseSchema {
  /**
   * Create a StringSchema.
   *
   * @param {Object} [config] - String schema configuration.
   * @param {boolean} [config.coerce=false] - Whether to coerce non-string inputs.
   * @param {Array<Record<string, any>>} [config.steps] - Ordered transforms and checks.
   * @param {string} [config.description] - Optional description.
   * @param {Refinement[]} [config.refinements] - Optional refinements.
   */
  constructor(config = {}) {
    super(config);
    this._coerce = Boolean(config.coerce);
    this._steps = config.steps ? [...config.steps] : [];
  }

  /**
   * Clone this StringSchema with overrides.
   *
   * @param {Record<string, unknown>} overrides - Fields to override.
   * @returns {StringSchema} Cloned schema.
   */
  _clone(overrides = {}) {
    return new StringSchema({
      coerce: overrides.coerce !== undefined ? overrides.coerce : this._coerce,
      steps: overrides.steps !== undefined ? overrides.steps : this._steps,
      description: overrides.description !== undefined ? overrides.description : this._description,
      refinements: overrides.refinements !== undefined ? overrides.refinements : this._refinements,
    });
  }

  /**
   * Append a transform or constraint step immutably.
   *
   * @param {Record<string, any>} step - Step descriptor.
   * @returns {StringSchema} New StringSchema instance.
   */
  _addStep(step) {
    return this._clone({ steps: [...this._steps, step] });
  }

  /**
   * Require a minimum string length.
   *
   * @param {number} length - Minimum length (inclusive).
   * @param {string} [message] - Custom error message.
   * @returns {StringSchema} Cloned schema.
   */
  min(length, message) {
    return this._addStep({
      kind: 'min',
      value: length,
      message: message || `String must contain at least ${length} character(s)`,
    });
  }

  /**
   * Require a maximum string length.
   *
   * @param {number} length - Maximum length (inclusive).
   * @param {string} [message] - Custom error message.
   * @returns {StringSchema} Cloned schema.
   */
  max(length, message) {
    return this._addStep({
      kind: 'max',
      value: length,
      message: message || `String must contain at most ${length} character(s)`,
    });
  }

  /**
   * Require an exact string length.
   *
   * @param {number} length - Exact required length.
   * @param {string} [message] - Custom error message.
   * @returns {StringSchema} Cloned schema.
   */
  length(length, message) {
    return this._addStep({
      kind: 'length',
      value: length,
      message: message || `String must contain exactly ${length} character(s)`,
    });
  }

  /**
   * Require a non-empty string (minimum length 1).
   *
   * @param {string} [message] - Custom error message.
   * @returns {StringSchema} Cloned schema.
   */
  nonempty(message) {
    return this.min(1, message || 'String must not be empty');
  }

  /**
   * Require a valid email address using a linear-time validator.
   *
   * @param {string} [message] - Custom error message.
   * @returns {StringSchema} Cloned schema.
   */
  email(message) {
    return this._addStep({
      kind: 'email',
      message: message || 'Invalid email address',
    });
  }

  /**
   * Require a valid URL using the WHATWG URL parser.
   *
   * @param {string} [message] - Custom error message.
   * @returns {StringSchema} Cloned schema.
   */
  url(message) {
    return this._addStep({
      kind: 'url',
      message: message || 'Invalid URL',
    });
  }

  /**
   * Require a valid UUID string.
   *
   * @param {string} [message] - Custom error message.
   * @returns {StringSchema} Cloned schema.
   */
  uuid(message) {
    return this._addStep({
      kind: 'uuid',
      message: message || 'Invalid UUID',
    });
  }

  /**
   * Require the string to match a regular expression.
   *
   * @param {RegExp} pattern - Regular expression to match.
   * @param {string} [message] - Custom error message.
   * @returns {StringSchema} Cloned schema.
   */
  regex(pattern, message) {
    return this._addStep({
      kind: 'regex',
      value: pattern,
      message: message || 'Invalid string format',
    });
  }

  /**
   * Require the string to start with a given prefix.
   *
   * @param {string} prefix - Required prefix.
   * @param {string} [message] - Custom error message.
   * @returns {StringSchema} Cloned schema.
   */
  startsWith(prefix, message) {
    return this._addStep({
      kind: 'startsWith',
      value: prefix,
      message: message || `String must start with "${prefix}"`,
    });
  }

  /**
   * Require the string to end with a given suffix.
   *
   * @param {string} suffix - Required suffix.
   * @param {string} [message] - Custom error message.
   * @returns {StringSchema} Cloned schema.
   */
  endsWith(suffix, message) {
    return this._addStep({
      kind: 'endsWith',
      value: suffix,
      message: message || `String must end with "${suffix}"`,
    });
  }

  /**
   * Trim leading and trailing whitespace before subsequent checks.
   *
   * @returns {StringSchema} Cloned schema.
   */
  trim() {
    return this._addStep({ kind: 'trim' });
  }

  /**
   * Convert the string to lowercase before subsequent checks.
   *
   * @returns {StringSchema} Cloned schema.
   */
  toLowerCase() {
    return this._addStep({ kind: 'toLowerCase' });
  }

  /**
   * Convert the string to uppercase before subsequent checks.
   *
   * @returns {StringSchema} Cloned schema.
   */
  toUpperCase() {
    return this._addStep({ kind: 'toUpperCase' });
  }

  /**
   * Validate and transform a string input.
   *
   * @param {unknown} input - Raw input.
   * @param {ParseContext} ctx - Parse context.
   * @returns {{ ok: boolean, value?: string }} Parse result.
   */
  _parse(input, ctx) {
    let val = input;
    if (this._coerce && typeof val !== 'string') {
      if (val === null || val === undefined) {
        ctx.issues.push(
          createIssue(ctx.path, 'invalid_type', `Expected string, received ${getTypeLabel(input)}`),
        );
        return { ok: false };
      }
      val = String(val);
    }

    if (typeof val !== 'string') {
      ctx.issues.push(
        createIssue(ctx.path, 'invalid_type', `Expected string, received ${getTypeLabel(input)}`),
      );
      return { ok: false };
    }

    let ok = true;
    for (const step of this._steps) {
      switch (step.kind) {
        case 'trim':
          val = val.trim();
          break;
        case 'toLowerCase':
          val = val.toLowerCase();
          break;
        case 'toUpperCase':
          val = val.toUpperCase();
          break;
        case 'min':
          if (val.length < step.value) {
            ctx.issues.push(createIssue(ctx.path, 'too_small', step.message));
            ok = false;
          }
          break;
        case 'max':
          if (val.length > step.value) {
            ctx.issues.push(createIssue(ctx.path, 'too_big', step.message));
            ok = false;
          }
          break;
        case 'length':
          if (val.length !== step.value) {
            ctx.issues.push(createIssue(ctx.path, 'invalid_length', step.message));
            ok = false;
          }
          break;
        case 'email':
          if (!isValidEmail(val)) {
            ctx.issues.push(createIssue(ctx.path, 'invalid_string', step.message));
            ok = false;
          }
          break;
        case 'url':
          if (!isValidUrl(val)) {
            ctx.issues.push(createIssue(ctx.path, 'invalid_string', step.message));
            ok = false;
          }
          break;
        case 'uuid':
          if (!UUID_REGEX.test(val)) {
            ctx.issues.push(createIssue(ctx.path, 'invalid_string', step.message));
            ok = false;
          }
          break;
        case 'regex':
          step.value.lastIndex = 0;
          if (!step.value.test(val)) {
            ctx.issues.push(createIssue(ctx.path, 'invalid_string', step.message));
            ok = false;
          }
          break;
        case 'startsWith':
          if (!val.startsWith(step.value)) {
            ctx.issues.push(createIssue(ctx.path, 'invalid_string', step.message));
            ok = false;
          }
          break;
        case 'endsWith':
          if (!val.endsWith(step.value)) {
            ctx.issues.push(createIssue(ctx.path, 'invalid_string', step.message));
            ok = false;
          }
          break;
        default:
          break;
      }
    }

    return ok ? { ok: true, value: val } : { ok: false };
  }

  /**
   * Build the JSON Schema node for this string schema.
   *
   * @returns {Record<string, unknown>} JSON Schema node.
   */
  _toJsonSchema() {
    /** @type {Record<string, unknown>} */
    const schema = { type: 'string' };

    for (const step of this._steps) {
      if (step.kind === 'min') {
        schema.minLength =
          typeof schema.minLength === 'number' ? Math.max(schema.minLength, step.value) : step.value;
      } else if (step.kind === 'max') {
        schema.maxLength =
          typeof schema.maxLength === 'number' ? Math.min(schema.maxLength, step.value) : step.value;
      } else if (step.kind === 'length') {
        schema.minLength = step.value;
        schema.maxLength = step.value;
      } else if (step.kind === 'email') {
        schema.format = 'email';
      } else if (step.kind === 'url') {
        schema.format = 'uri';
      } else if (step.kind === 'uuid') {
        schema.format = 'uuid';
      } else if (step.kind === 'regex') {
        schema.pattern = step.value.source;
      }
    }

    return this._applyMeta(schema);
  }
}

/**
 * Schema for validating numeric values.
 */
export class NumberSchema extends BaseSchema {
  /**
   * Create a NumberSchema.
   *
   * @param {Object} [config] - Number schema configuration.
   * @param {boolean} [config.coerce=false] - Whether to coerce non-number inputs.
   * @param {Array<Record<string, any>>} [config.checks] - Numeric constraints.
   * @param {string} [config.description] - Optional description.
   * @param {Refinement[]} [config.refinements] - Optional refinements.
   */
  constructor(config = {}) {
    super(config);
    this._coerce = Boolean(config.coerce);
    this._checks = config.checks ? [...config.checks] : [];
  }

  /**
   * Clone this NumberSchema with overrides.
   *
   * @param {Record<string, unknown>} overrides - Fields to override.
   * @returns {NumberSchema} Cloned schema.
   */
  _clone(overrides = {}) {
    return new NumberSchema({
      coerce: overrides.coerce !== undefined ? overrides.coerce : this._coerce,
      checks: overrides.checks !== undefined ? overrides.checks : this._checks,
      description: overrides.description !== undefined ? overrides.description : this._description,
      refinements: overrides.refinements !== undefined ? overrides.refinements : this._refinements,
    });
  }

  /**
   * Append a numeric check immutably.
   *
   * @param {Record<string, any>} check - Check descriptor.
   * @returns {NumberSchema} Cloned schema.
   */
  _addCheck(check) {
    return this._clone({ checks: [...this._checks, check] });
  }

  /**
   * Require an integer value.
   *
   * @param {string} [message] - Custom error message.
   * @returns {NumberSchema} Cloned schema.
   */
  int(message) {
    return this._addCheck({
      kind: 'int',
      message: message || 'Expected integer, received float',
    });
  }

  /**
   * Require a minimum value (inclusive).
   *
   * @param {number} value - Minimum bound.
   * @param {string} [message] - Custom error message.
   * @returns {NumberSchema} Cloned schema.
   */
  min(value, message) {
    return this._addCheck({
      kind: 'min',
      value,
      message: message || `Number must be greater than or equal to ${value}`,
    });
  }

  /**
   * Require a maximum value (inclusive).
   *
   * @param {number} value - Maximum bound.
   * @param {string} [message] - Custom error message.
   * @returns {NumberSchema} Cloned schema.
   */
  max(value, message) {
    return this._addCheck({
      kind: 'max',
      value,
      message: message || `Number must be less than or equal to ${value}`,
    });
  }

  /**
   * Require a strictly positive value (> 0).
   *
   * @param {string} [message] - Custom error message.
   * @returns {NumberSchema} Cloned schema.
   */
  positive(message) {
    return this._addCheck({
      kind: 'positive',
      message: message || 'Number must be greater than 0',
    });
  }

  /**
   * Require a non-negative value (>= 0).
   *
   * @param {string} [message] - Custom error message.
   * @returns {NumberSchema} Cloned schema.
   */
  nonnegative(message) {
    return this._addCheck({
      kind: 'nonnegative',
      message: message || 'Number must be greater than or equal to 0',
    });
  }

  /**
   * Require a finite number (rejects Infinity and -Infinity).
   *
   * @param {string} [message] - Custom error message.
   * @returns {NumberSchema} Cloned schema.
   */
  finite(message) {
    return this._addCheck({
      kind: 'finite',
      message: message || 'Number must be finite',
    });
  }

  /**
   * Validate a numeric input.
   *
   * @param {unknown} input - Raw input.
   * @param {ParseContext} ctx - Parse context.
   * @returns {{ ok: boolean, value?: number }} Parse result.
   */
  _parse(input, ctx) {
    let val = input;
    if (this._coerce && typeof val !== 'number') {
      if (val === null || val === undefined || (typeof val === 'string' && val.trim() === '')) {
        ctx.issues.push(
          createIssue(ctx.path, 'invalid_type', `Expected number, received ${getTypeLabel(input)}`),
        );
        return { ok: false };
      }
      val = Number(val);
    }

    if (typeof val !== 'number' || Number.isNaN(val)) {
      ctx.issues.push(
        createIssue(ctx.path, 'invalid_type', `Expected number, received ${getTypeLabel(input)}`),
      );
      return { ok: false };
    }

    let ok = true;
    for (const check of this._checks) {
      if (check.kind === 'int' && !Number.isInteger(val)) {
        ctx.issues.push(createIssue(ctx.path, 'invalid_type', check.message));
        ok = false;
      } else if (check.kind === 'min' && val < check.value) {
        ctx.issues.push(createIssue(ctx.path, 'too_small', check.message));
        ok = false;
      } else if (check.kind === 'max' && val > check.value) {
        ctx.issues.push(createIssue(ctx.path, 'too_big', check.message));
        ok = false;
      } else if (check.kind === 'positive' && !(val > 0)) {
        ctx.issues.push(createIssue(ctx.path, 'too_small', check.message));
        ok = false;
      } else if (check.kind === 'nonnegative' && !(val >= 0)) {
        ctx.issues.push(createIssue(ctx.path, 'too_small', check.message));
        ok = false;
      } else if (check.kind === 'finite' && !Number.isFinite(val)) {
        ctx.issues.push(createIssue(ctx.path, 'not_finite', check.message));
        ok = false;
      }
    }

    return ok ? { ok: true, value: val } : { ok: false };
  }

  /**
   * Build the JSON Schema node for this number schema.
   *
   * @returns {Record<string, unknown>} JSON Schema node.
   */
  _toJsonSchema() {
    const isInt = this._checks.some((c) => c.kind === 'int');
    /** @type {Record<string, unknown>} */
    const schema = { type: isInt ? 'integer' : 'number' };

    for (const check of this._checks) {
      if (check.kind === 'min') {
        schema.minimum =
          typeof schema.minimum === 'number' ? Math.max(schema.minimum, check.value) : check.value;
      } else if (check.kind === 'max') {
        schema.maximum =
          typeof schema.maximum === 'number' ? Math.min(schema.maximum, check.value) : check.value;
      } else if (check.kind === 'positive') {
        schema.exclusiveMinimum = 0;
      } else if (check.kind === 'nonnegative') {
        schema.minimum = typeof schema.minimum === 'number' ? Math.max(schema.minimum, 0) : 0;
      }
    }

    return this._applyMeta(schema);
  }
}

/**
 * Schema for validating boolean values.
 */
export class BooleanSchema extends BaseSchema {
  /**
   * Create a BooleanSchema.
   *
   * @param {Object} [config] - Boolean schema configuration.
   * @param {boolean} [config.coerce=false] - Whether to coerce common truthy/falsy representations.
   * @param {string} [config.description] - Optional description.
   * @param {Refinement[]} [config.refinements] - Optional refinements.
   */
  constructor(config = {}) {
    super(config);
    this._coerce = Boolean(config.coerce);
  }

  /**
   * Clone this BooleanSchema with overrides.
   *
   * @param {Record<string, unknown>} overrides - Fields to override.
   * @returns {BooleanSchema} Cloned schema.
   */
  _clone(overrides = {}) {
    return new BooleanSchema({
      coerce: overrides.coerce !== undefined ? overrides.coerce : this._coerce,
      description: overrides.description !== undefined ? overrides.description : this._description,
      refinements: overrides.refinements !== undefined ? overrides.refinements : this._refinements,
    });
  }

  /**
   * Validate a boolean input.
   *
   * @param {unknown} input - Raw input.
   * @param {ParseContext} ctx - Parse context.
   * @returns {{ ok: boolean, value?: boolean }} Parse result.
   */
  _parse(input, ctx) {
    let val = input;
    if (this._coerce && typeof val !== 'boolean') {
      if (typeof val === 'string') {
        const normalized = val.trim().toLowerCase();
        if (normalized === 'true' || normalized === '1' || normalized === 'yes') {
          val = true;
        } else if (normalized === 'false' || normalized === '0' || normalized === 'no' || normalized === '') {
          val = false;
        } else {
          ctx.issues.push(
            createIssue(ctx.path, 'invalid_type', `Expected boolean, received string "${input}"`),
          );
          return { ok: false };
        }
      } else if (typeof val === 'number') {
        val = val !== 0 && !Number.isNaN(val);
      } else if (val === null || val === undefined) {
        ctx.issues.push(
          createIssue(ctx.path, 'invalid_type', `Expected boolean, received ${getTypeLabel(input)}`),
        );
        return { ok: false };
      } else {
        val = Boolean(val);
      }
    }

    if (typeof val !== 'boolean') {
      ctx.issues.push(
        createIssue(ctx.path, 'invalid_type', `Expected boolean, received ${getTypeLabel(input)}`),
      );
      return { ok: false };
    }

    return { ok: true, value: val };
  }

  /**
   * Build the JSON Schema node for this boolean schema.
   *
   * @returns {Record<string, unknown>} JSON Schema node.
   */
  _toJsonSchema() {
    return this._applyMeta({ type: 'boolean' });
  }
}

/**
 * Schema for validating Date instances (and coerced date inputs).
 */
export class DateSchema extends BaseSchema {
  /**
   * Create a DateSchema.
   *
   * @param {Object} [config] - Date schema configuration.
   * @param {boolean} [config.coerce=false] - Whether to coerce ISO strings and timestamps.
   * @param {string} [config.description] - Optional description.
   * @param {Refinement[]} [config.refinements] - Optional refinements.
   */
  constructor(config = {}) {
    super(config);
    this._coerce = Boolean(config.coerce);
  }

  /**
   * Clone this DateSchema with overrides.
   *
   * @param {Record<string, unknown>} overrides - Fields to override.
   * @returns {DateSchema} Cloned schema.
   */
  _clone(overrides = {}) {
    return new DateSchema({
      coerce: overrides.coerce !== undefined ? overrides.coerce : this._coerce,
      description: overrides.description !== undefined ? overrides.description : this._description,
      refinements: overrides.refinements !== undefined ? overrides.refinements : this._refinements,
    });
  }

  /**
   * Validate a Date input.
   *
   * @param {unknown} input - Raw input.
   * @param {ParseContext} ctx - Parse context.
   * @returns {{ ok: boolean, value?: Date }} Parse result.
   */
  _parse(input, ctx) {
    let val = input;
    if (this._coerce && !(val instanceof Date)) {
      if (typeof val === 'string' || typeof val === 'number') {
        val = new Date(val);
      } else {
        ctx.issues.push(
          createIssue(ctx.path, 'invalid_type', `Expected date, received ${getTypeLabel(input)}`),
        );
        return { ok: false };
      }
    }

    if (!(val instanceof Date) || Number.isNaN(val.getTime())) {
      ctx.issues.push(createIssue(ctx.path, 'invalid_date', 'Invalid date'));
      return { ok: false };
    }

    return { ok: true, value: val };
  }

  /**
   * Build the JSON Schema node for this date schema.
   *
   * @returns {Record<string, unknown>} JSON Schema node.
   */
  _toJsonSchema() {
    return this._applyMeta({ type: 'string', format: 'date-time' });
  }
}

/**
 * Schema for validating an exact literal primitive value.
 */
export class LiteralSchema extends BaseSchema {
  /**
   * Create a LiteralSchema.
   *
   * @param {string | number | boolean | null} value - Expected literal value.
   * @param {Object} [config] - Base configuration.
   */
  constructor(value, config = {}) {
    super(config);
    this._value = value;
  }

  /**
   * Clone this LiteralSchema with overrides.
   *
   * @param {Record<string, unknown>} overrides - Fields to override.
   * @returns {LiteralSchema} Cloned schema.
   */
  _clone(overrides = {}) {
    return new LiteralSchema(this._value, {
      description: overrides.description !== undefined ? overrides.description : this._description,
      refinements: overrides.refinements !== undefined ? overrides.refinements : this._refinements,
    });
  }

  /**
   * Validate input against the exact literal value.
   *
   * @param {unknown} input - Raw input.
   * @param {ParseContext} ctx - Parse context.
   * @returns {{ ok: boolean, value?: any }} Parse result.
   */
  _parse(input, ctx) {
    if (input !== this._value) {
      ctx.issues.push(
        createIssue(
          ctx.path,
          'invalid_literal',
          `Expected literal ${JSON.stringify(this._value)}, received ${JSON.stringify(input)}`,
        ),
      );
      return { ok: false };
    }
    return { ok: true, value: input };
  }

  /**
   * Build the JSON Schema node for this literal schema.
   *
   * @returns {Record<string, unknown>} JSON Schema node.
   */
  _toJsonSchema() {
    return this._applyMeta({ const: this._value });
  }
}

/**
 * Schema for validating membership in a fixed list of primitive values.
 */
export class EnumSchema extends BaseSchema {
  /**
   * Create an EnumSchema.
   *
   * @param {readonly (string | number | boolean)[]} values - Allowed enum values.
   * @param {Object} [config] - Base configuration.
   */
  constructor(values, config = {}) {
    super(config);
    this._values = [...values];
    this._valueSet = new Set(this._values);
  }

  /**
   * Clone this EnumSchema with overrides.
   *
   * @param {Record<string, unknown>} overrides - Fields to override.
   * @returns {EnumSchema} Cloned schema.
   */
  _clone(overrides = {}) {
    return new EnumSchema(this._values, {
      description: overrides.description !== undefined ? overrides.description : this._description,
      refinements: overrides.refinements !== undefined ? overrides.refinements : this._refinements,
    });
  }

  /**
   * Validate input against the allowed enum set.
   *
   * @param {unknown} input - Raw input.
   * @param {ParseContext} ctx - Parse context.
   * @returns {{ ok: boolean, value?: any }} Parse result.
   */
  _parse(input, ctx) {
    if (!this._valueSet.has(/** @type {any} */ (input))) {
      ctx.issues.push(
        createIssue(
          ctx.path,
          'invalid_enum_value',
          `Invalid enum value. Expected one of ${this._values.map((v) => JSON.stringify(v)).join(' | ')}`,
        ),
      );
      return { ok: false };
    }
    return { ok: true, value: input };
  }

  /**
   * Build the JSON Schema node for this enum schema.
   *
   * @returns {Record<string, unknown>} JSON Schema node.
   */
  _toJsonSchema() {
    return this._applyMeta({ enum: [...this._values] });
  }
}

/**
 * Schema for validating arrays and their elements.
 */
export class ArraySchema extends BaseSchema {
  /**
   * Create an ArraySchema.
   *
   * @param {BaseSchema} itemSchema - Schema applied to each array element.
   * @param {Object} [config] - Array configuration.
   * @param {Array<Record<string, any>>} [config.checks] - Length constraints.
   * @param {string} [config.description] - Optional description.
   * @param {Refinement[]} [config.refinements] - Optional refinements.
   */
  constructor(itemSchema, config = {}) {
    super(config);
    this._itemSchema = itemSchema;
    this._checks = config.checks ? [...config.checks] : [];
  }

  /**
   * Clone this ArraySchema with overrides.
   *
   * @param {Record<string, unknown>} overrides - Fields to override.
   * @returns {ArraySchema} Cloned schema.
   */
  _clone(overrides = {}) {
    return new ArraySchema(this._itemSchema, {
      checks: overrides.checks !== undefined ? overrides.checks : this._checks,
      description: overrides.description !== undefined ? overrides.description : this._description,
      refinements: overrides.refinements !== undefined ? overrides.refinements : this._refinements,
    });
  }

  /**
   * Require a minimum number of array elements.
   *
   * @param {number} length - Minimum length.
   * @param {string} [message] - Custom error message.
   * @returns {ArraySchema} Cloned schema.
   */
  min(length, message) {
    return this._clone({
      checks: [
        ...this._checks,
        {
          kind: 'min',
          value: length,
          message: message || `Array must contain at least ${length} element(s)`,
        },
      ],
    });
  }

  /**
   * Require a maximum number of array elements.
   *
   * @param {number} length - Maximum length.
   * @param {string} [message] - Custom error message.
   * @returns {ArraySchema} Cloned schema.
   */
  max(length, message) {
    return this._clone({
      checks: [
        ...this._checks,
        {
          kind: 'max',
          value: length,
          message: message || `Array must contain at most ${length} element(s)`,
        },
      ],
    });
  }

  /**
   * Require at least one element in the array.
   *
   * @param {string} [message] - Custom error message.
   * @returns {ArraySchema} Cloned schema.
   */
  nonempty(message) {
    return this.min(1, message || 'Array must not be empty');
  }

  /**
   * Validate an array input and all its items.
   *
   * @param {unknown} input - Raw input.
   * @param {ParseContext} ctx - Parse context.
   * @returns {{ ok: boolean, value?: unknown[] }} Parse result.
   */
  _parse(input, ctx) {
    if (!Array.isArray(input)) {
      ctx.issues.push(
        createIssue(ctx.path, 'invalid_type', `Expected array, received ${getTypeLabel(input)}`),
      );
      return { ok: false };
    }

    let ok = true;
    for (const check of this._checks) {
      if (check.kind === 'min' && input.length < check.value) {
        ctx.issues.push(createIssue(ctx.path, 'too_small', check.message));
        ok = false;
      } else if (check.kind === 'max' && input.length > check.value) {
        ctx.issues.push(createIssue(ctx.path, 'too_big', check.message));
        ok = false;
      }
    }

    const out = new Array(input.length);
    for (let i = 0; i < input.length; i += 1) {
      const childCtx = {
        path: [...ctx.path, i],
        depth: ctx.depth + 1,
        maxDepth: ctx.maxDepth,
        issues: ctx.issues,
      };
      const itemRes = this._itemSchema._run(input[i], childCtx);
      if (itemRes.ok) {
        out[i] = itemRes.value;
      } else {
        ok = false;
      }
    }

    return ok ? { ok: true, value: out } : { ok: false };
  }

  /**
   * Build the JSON Schema node for this array schema.
   *
   * @returns {Record<string, unknown>} JSON Schema node.
   */
  _toJsonSchema() {
    /** @type {Record<string, unknown>} */
    const schema = {
      type: 'array',
      items: this._itemSchema._toJsonSchema(),
    };

    for (const check of this._checks) {
      if (check.kind === 'min') {
        schema.minItems =
          typeof schema.minItems === 'number' ? Math.max(schema.minItems, check.value) : check.value;
      } else if (check.kind === 'max') {
        schema.maxItems =
          typeof schema.maxItems === 'number' ? Math.min(schema.maxItems, check.value) : check.value;
      }
    }

    return this._applyMeta(schema);
  }
}

/**
 * Schema for validating structured objects with prototype-pollution protection.
 */
export class ObjectSchema extends BaseSchema {
  /**
   * Create an ObjectSchema.
   *
   * @param {Record<string, BaseSchema>} shape - Property schema map.
   * @param {Object} [config] - Object schema configuration.
   * @param {'strip' | 'strict' | 'passthrough'} [config.unknownKeys='strip'] - Unknown key policy.
   * @param {string} [config.description] - Optional description.
   * @param {Refinement[]} [config.refinements] - Optional refinements.
   */
  constructor(shape, config = {}) {
    super(config);
    /** @type {Record<string, BaseSchema>} */
    this._shape = Object.create(null);
    for (const key of Object.keys(shape)) {
      if (!FORBIDDEN_KEYS.has(key)) {
        safeSet(this._shape, key, shape[key]);
      }
    }
    this._unknownKeys = config.unknownKeys || 'strip';
  }

  /**
   * Clone this ObjectSchema with overrides.
   *
   * @param {Record<string, unknown>} overrides - Fields to override.
   * @returns {ObjectSchema} Cloned schema.
   */
  _clone(overrides = {}) {
    return new ObjectSchema(
      /** @type {Record<string, BaseSchema>} */ (
        overrides.shape !== undefined ? overrides.shape : this._shape
      ),
      {
        unknownKeys: /** @type {'strip' | 'strict' | 'passthrough'} */ (
          overrides.unknownKeys !== undefined ? overrides.unknownKeys : this._unknownKeys
        ),
        description: overrides.description !== undefined ? overrides.description : this._description,
        refinements: overrides.refinements !== undefined ? overrides.refinements : this._refinements,
      },
    );
  }

  /**
   * Reject any unrecognized or forbidden keys on input objects.
   *
   * @returns {ObjectSchema} Cloned strict object schema.
   */
  strict() {
    return this._clone({ unknownKeys: 'strict' });
  }

  /**
   * Preserve unrecognized safe keys while still stripping forbidden prototype keys.
   *
   * @returns {ObjectSchema} Cloned passthrough object schema.
   */
  passthrough() {
    return this._clone({ unknownKeys: 'passthrough' });
  }

  /**
   * Make all properties in the object schema optional.
   *
   * @returns {ObjectSchema} Cloned partial object schema.
   */
  partial() {
    /** @type {Record<string, BaseSchema>} */
    const nextShape = Object.create(null);
    for (const key of Object.keys(this._shape)) {
      const prop = this._shape[key];
      safeSet(nextShape, key, prop._isOptional() ? prop : prop.optional());
    }
    return this._clone({ shape: nextShape });
  }

  /**
   * Create a new ObjectSchema containing only the specified keys.
   *
   * @param {string[] | Record<string, boolean>} keys - Keys to retain.
   * @returns {ObjectSchema} Cloned picked object schema.
   */
  pick(keys) {
    const selected = normalizeKeySet(keys);
    /** @type {Record<string, BaseSchema>} */
    const nextShape = Object.create(null);
    for (const key of Object.keys(this._shape)) {
      if (selected.has(key)) {
        safeSet(nextShape, key, this._shape[key]);
      }
    }
    return this._clone({ shape: nextShape });
  }

  /**
   * Create a new ObjectSchema excluding the specified keys.
   *
   * @param {string[] | Record<string, boolean>} keys - Keys to remove.
   * @returns {ObjectSchema} Cloned omitted object schema.
   */
  omit(keys) {
    const excluded = normalizeKeySet(keys);
    /** @type {Record<string, BaseSchema>} */
    const nextShape = Object.create(null);
    for (const key of Object.keys(this._shape)) {
      if (!excluded.has(key)) {
        safeSet(nextShape, key, this._shape[key]);
      }
    }
    return this._clone({ shape: nextShape });
  }

  /**
   * Extend this object schema with additional or overridden property schemas.
   *
   * @param {Record<string, BaseSchema>} extraShape - Properties to add or override.
   * @returns {ObjectSchema} Cloned extended object schema.
   */
  extend(extraShape) {
    /** @type {Record<string, BaseSchema>} */
    const nextShape = Object.create(null);
    for (const key of Object.keys(this._shape)) {
      safeSet(nextShape, key, this._shape[key]);
    }
    for (const key of Object.keys(extraShape)) {
      if (!FORBIDDEN_KEYS.has(key)) {
        safeSet(nextShape, key, extraShape[key]);
      }
    }
    return this._clone({ shape: nextShape });
  }

  /**
   * Validate an object input against this schema's shape and key policy.
   *
   * @param {unknown} input - Raw input.
   * @param {ParseContext} ctx - Parse context.
   * @returns {{ ok: boolean, value?: Record<string, unknown> }} Parse result.
   */
  _parse(input, ctx) {
    if (!isPlainObject(input)) {
      ctx.issues.push(
        createIssue(ctx.path, 'invalid_type', `Expected object, received ${getTypeLabel(input)}`),
      );
      return { ok: false };
    }

    const record = /** @type {Record<string, unknown>} */ (input);
    const out = {};
    let ok = true;

    const shapeKeys = Object.keys(this._shape);
    const knownKeySet = new Set(shapeKeys);

    for (const key of shapeKeys) {
      const hasOwn = Object.prototype.hasOwnProperty.call(record, key);
      const rawValue = hasOwn ? record[key] : undefined;
      const childCtx = {
        path: [...ctx.path, key],
        depth: ctx.depth + 1,
        maxDepth: ctx.maxDepth,
        issues: ctx.issues,
      };
      const res = this._shape[key]._run(rawValue, childCtx);
      if (!res.ok) {
        ok = false;
      } else if (res.value !== undefined || hasOwn) {
        safeSet(out, key, res.value);
      }
    }

    const inputKeys = Object.keys(record);
    /** @type {string[]} */
    const unrecognized = [];

    for (const key of inputKeys) {
      if (FORBIDDEN_KEYS.has(key)) {
        if (this._unknownKeys === 'strict') {
          unrecognized.push(key);
        }
        continue;
      }
      if (!knownKeySet.has(key)) {
        if (this._unknownKeys === 'strict') {
          unrecognized.push(key);
        } else if (this._unknownKeys === 'passthrough') {
          safeSet(out, key, record[key]);
        }
      }
    }

    if (unrecognized.length > 0) {
      ctx.issues.push(
        createIssue(
          ctx.path,
          'unrecognized_keys',
          `Unrecognized key(s) in object: ${unrecognized.map((k) => `'${k}'`).join(', ')}`,
        ),
      );
      ok = false;
    }

    return ok ? { ok: true, value: out } : { ok: false };
  }

  /**
   * Build the JSON Schema node for this object schema.
   *
   * @returns {Record<string, unknown>} JSON Schema node.
   */
  _toJsonSchema() {
    const properties = {};
    /** @type {string[]} */
    const required = [];

    for (const key of Object.keys(this._shape)) {
      const propSchema = this._shape[key];
      safeSet(properties, key, propSchema._toJsonSchema());
      if (!propSchema._isOptional()) {
        required.push(key);
      }
    }

    /** @type {Record<string, unknown>} */
    const schema = {
      type: 'object',
      properties,
    };

    if (required.length > 0) {
      schema.required = required;
    }

    if (this._unknownKeys === 'strict') {
      schema.additionalProperties = false;
    } else if (this._unknownKeys === 'passthrough') {
      schema.additionalProperties = true;
    }

    return this._applyMeta(schema);
  }
}

/**
 * Schema for validating dynamic key-value records with prototype-pollution protection.
 */
export class RecordSchema extends BaseSchema {
  /**
   * Create a RecordSchema.
   *
   * @param {BaseSchema} valueSchema - Schema applied to each property value.
   * @param {Object} [config] - Base configuration.
   */
  constructor(valueSchema, config = {}) {
    super(config);
    this._valueSchema = valueSchema;
  }

  /**
   * Clone this RecordSchema with overrides.
   *
   * @param {Record<string, unknown>} overrides - Fields to override.
   * @returns {RecordSchema} Cloned schema.
   */
  _clone(overrides = {}) {
    return new RecordSchema(this._valueSchema, {
      description: overrides.description !== undefined ? overrides.description : this._description,
      refinements: overrides.refinements !== undefined ? overrides.refinements : this._refinements,
    });
  }

  /**
   * Validate a record object and all its values, blocking forbidden prototype keys.
   *
   * @param {unknown} input - Raw input.
   * @param {ParseContext} ctx - Parse context.
   * @returns {{ ok: boolean, value?: Record<string, unknown> }} Parse result.
   */
  _parse(input, ctx) {
    if (!isPlainObject(input)) {
      ctx.issues.push(
        createIssue(ctx.path, 'invalid_type', `Expected object, received ${getTypeLabel(input)}`),
      );
      return { ok: false };
    }

    const record = /** @type {Record<string, unknown>} */ (input);
    const out = {};
    let ok = true;

    for (const key of Object.keys(record)) {
      if (FORBIDDEN_KEYS.has(key)) {
        ctx.issues.push(
          createIssue([...ctx.path, key], 'forbidden_key', `Forbidden property key '${key}'`),
        );
        ok = false;
        continue;
      }

      const childCtx = {
        path: [...ctx.path, key],
        depth: ctx.depth + 1,
        maxDepth: ctx.maxDepth,
        issues: ctx.issues,
      };
      const res = this._valueSchema._run(record[key], childCtx);
      if (res.ok) {
        safeSet(out, key, res.value);
      } else {
        ok = false;
      }
    }

    return ok ? { ok: true, value: out } : { ok: false };
  }

  /**
   * Build the JSON Schema node for this record schema.
   *
   * @returns {Record<string, unknown>} JSON Schema node.
   */
  _toJsonSchema() {
    return this._applyMeta({
      type: 'object',
      additionalProperties: this._valueSchema._toJsonSchema(),
    });
  }
}

/**
 * Schema for validating a value against any of several alternative schemas.
 */
export class UnionSchema extends BaseSchema {
  /**
   * Create a UnionSchema.
   *
   * @param {BaseSchema[]} options - Member schemas.
   * @param {Object} [config] - Base configuration.
   */
  constructor(options, config = {}) {
    super(config);
    this._options = [...options];
  }

  /**
   * Clone this UnionSchema with overrides.
   *
   * @param {Record<string, unknown>} overrides - Fields to override.
   * @returns {UnionSchema} Cloned schema.
   */
  _clone(overrides = {}) {
    return new UnionSchema(this._options, {
      description: overrides.description !== undefined ? overrides.description : this._description,
      refinements: overrides.refinements !== undefined ? overrides.refinements : this._refinements,
    });
  }

  /**
   * Validate input against each union member in order.
   *
   * @param {unknown} input - Raw input.
   * @param {ParseContext} ctx - Parse context.
   * @returns {{ ok: boolean, value?: unknown }} Parse result.
   */
  _parse(input, ctx) {
    for (const option of this._options) {
      /** @type {ParseContext} */
      const branchCtx = {
        path: [...ctx.path],
        depth: ctx.depth + 1,
        maxDepth: ctx.maxDepth,
        issues: [],
      };
      const res = option._run(input, branchCtx);
      if (res.ok && branchCtx.issues.length === 0) {
        return { ok: true, value: res.value };
      }
    }

    ctx.issues.push(createIssue(ctx.path, 'invalid_union', 'Invalid input: did not match any union member'));
    return { ok: false };
  }

  /**
   * Build the JSON Schema node for this union schema.
   *
   * @returns {Record<string, unknown>} JSON Schema node.
   */
  _toJsonSchema() {
    return this._applyMeta({
      anyOf: this._options.map((opt) => opt._toJsonSchema()),
    });
  }
}

/**
 * Schema for validating tagged object unions using an indexed discriminator property.
 */
export class DiscriminatedUnionSchema extends BaseSchema {
  /**
   * Create a DiscriminatedUnionSchema.
   *
   * @param {string} discriminator - Discriminator property key.
   * @param {ObjectSchema[]} options - Member ObjectSchema instances.
   * @param {Object} [config] - Base configuration.
   */
  constructor(discriminator, options, config = {}) {
    super(config);
    this._discriminator = discriminator;
    this._options = [...options];
    /** @type {Map<unknown, ObjectSchema>} */
    this._optionMap = new Map();

    for (const option of this._options) {
      if (!(option instanceof ObjectSchema)) {
        throw new TypeError('discriminatedUnion options must be ObjectSchema instances');
      }
      const keySchema = option._shape[discriminator];
      if (keySchema instanceof LiteralSchema) {
        this._optionMap.set(keySchema._value, option);
      } else if (keySchema instanceof EnumSchema) {
        for (const val of keySchema._values) {
          this._optionMap.set(val, option);
        }
      } else {
        throw new TypeError(
          `Discriminator property "${discriminator}" must use v.literal() or v.enum()`,
        );
      }
    }
  }

  /**
   * Clone this DiscriminatedUnionSchema with overrides.
   *
   * @param {Record<string, unknown>} overrides - Fields to override.
   * @returns {DiscriminatedUnionSchema} Cloned schema.
   */
  _clone(overrides = {}) {
    return new DiscriminatedUnionSchema(this._discriminator, this._options, {
      description: overrides.description !== undefined ? overrides.description : this._description,
      refinements: overrides.refinements !== undefined ? overrides.refinements : this._refinements,
    });
  }

  /**
   * Validate input by dispatching on the discriminator property.
   *
   * @param {unknown} input - Raw input.
   * @param {ParseContext} ctx - Parse context.
   * @returns {{ ok: boolean, value?: unknown }} Parse result.
   */
  _parse(input, ctx) {
    if (!isPlainObject(input)) {
      ctx.issues.push(
        createIssue(ctx.path, 'invalid_type', `Expected object, received ${getTypeLabel(input)}`),
      );
      return { ok: false };
    }

    const record = /** @type {Record<string, unknown>} */ (input);
    const hasKey = Object.prototype.hasOwnProperty.call(record, this._discriminator);
    const discValue = hasKey ? record[this._discriminator] : undefined;
    const matched = this._optionMap.get(discValue);

    if (!matched) {
      const expected = [...this._optionMap.keys()].map((k) => JSON.stringify(k)).join(' | ');
      ctx.issues.push(
        createIssue(
          [...ctx.path, this._discriminator],
          'invalid_union_discriminator',
          `Invalid discriminator value. Expected ${expected}`,
        ),
      );
      return { ok: false };
    }

    return matched._run(input, {
      path: ctx.path,
      depth: ctx.depth + 1,
      maxDepth: ctx.maxDepth,
      issues: ctx.issues,
    });
  }

  /**
   * Build the JSON Schema node for this discriminated union schema.
   *
   * @returns {Record<string, unknown>} JSON Schema node.
   */
  _toJsonSchema() {
    return this._applyMeta({
      oneOf: this._options.map((opt) => opt._toJsonSchema()),
    });
  }
}

/**
 * Wrapper schema permitting `undefined`.
 */
export class OptionalSchema extends BaseSchema {
  /**
   * Create an OptionalSchema.
   *
   * @param {BaseSchema} inner - Wrapped inner schema.
   * @param {Object} [config] - Base configuration.
   */
  constructor(inner, config = {}) {
    super(config);
    this._inner = inner;
  }

  /**
   * Clone this OptionalSchema with overrides.
   *
   * @param {Record<string, unknown>} overrides - Fields to override.
   * @returns {OptionalSchema} Cloned schema.
   */
  _clone(overrides = {}) {
    return new OptionalSchema(this._inner, {
      description: overrides.description !== undefined ? overrides.description : this._description,
      refinements: overrides.refinements !== undefined ? overrides.refinements : this._refinements,
    });
  }

  /**
   * Indicate that this schema accepts `undefined`.
   *
   * @returns {boolean} Always true.
   */
  _isOptional() {
    return true;
  }

  /**
   * Validate optional input.
   *
   * @param {unknown} input - Raw input.
   * @param {ParseContext} ctx - Parse context.
   * @returns {{ ok: boolean, value?: unknown }} Parse result.
   */
  _parse(input, ctx) {
    if (input === undefined) {
      return { ok: true, value: undefined };
    }
    return this._inner._run(input, ctx);
  }

  /**
   * Build the JSON Schema node for this optional schema.
   *
   * @returns {Record<string, unknown>} JSON Schema node.
   */
  _toJsonSchema() {
    return this._applyMeta(this._inner._toJsonSchema());
  }
}

/**
 * Wrapper schema permitting `null`.
 */
export class NullableSchema extends BaseSchema {
  /**
   * Create a NullableSchema.
   *
   * @param {BaseSchema} inner - Wrapped inner schema.
   * @param {Object} [config] - Base configuration.
   */
  constructor(inner, config = {}) {
    super(config);
    this._inner = inner;
  }

  /**
   * Clone this NullableSchema with overrides.
   *
   * @param {Record<string, unknown>} overrides - Fields to override.
   * @returns {NullableSchema} Cloned schema.
   */
  _clone(overrides = {}) {
    return new NullableSchema(this._inner, {
      description: overrides.description !== undefined ? overrides.description : this._description,
      refinements: overrides.refinements !== undefined ? overrides.refinements : this._refinements,
    });
  }

  /**
   * Delegate optionality check to inner schema.
   *
   * @returns {boolean} True if inner schema is optional.
   */
  _isOptional() {
    return this._inner._isOptional();
  }

  /**
   * Validate nullable input.
   *
   * @param {unknown} input - Raw input.
   * @param {ParseContext} ctx - Parse context.
   * @returns {{ ok: boolean, value?: unknown }} Parse result.
   */
  _parse(input, ctx) {
    if (input === null) {
      return { ok: true, value: null };
    }
    return this._inner._run(input, ctx);
  }

  /**
   * Build the JSON Schema node for this nullable schema.
   *
   * @returns {Record<string, unknown>} JSON Schema node.
   */
  _toJsonSchema() {
    const inner = this._inner._toJsonSchema();
    if (typeof inner.type === 'string') {
      return this._applyMeta({ ...inner, type: [inner.type, 'null'] });
    }
    return this._applyMeta({ anyOf: [inner, { type: 'null' }] });
  }
}

/**
 * Wrapper schema supplying a default value when input is `undefined`.
 */
export class DefaultSchema extends BaseSchema {
  /**
   * Create a DefaultSchema.
   *
   * @param {BaseSchema} inner - Wrapped inner schema.
   * @param {unknown} defaultValue - Static default value or factory function.
   * @param {Object} [config] - Base configuration.
   */
  constructor(inner, defaultValue, config = {}) {
    super(config);
    this._inner = inner;
    this._defaultValue = defaultValue;
  }

  /**
   * Clone this DefaultSchema with overrides.
   *
   * @param {Record<string, unknown>} overrides - Fields to override.
   * @returns {DefaultSchema} Cloned schema.
   */
  _clone(overrides = {}) {
    return new DefaultSchema(this._inner, this._defaultValue, {
      description: overrides.description !== undefined ? overrides.description : this._description,
      refinements: overrides.refinements !== undefined ? overrides.refinements : this._refinements,
    });
  }

  /**
   * Indicate that this schema accepts omitted (`undefined`) object properties.
   *
   * @returns {boolean} Always true.
   */
  _isOptional() {
    return true;
  }

  /**
   * Validate input, substituting the default value when input is `undefined`.
   *
   * @param {unknown} input - Raw input.
   * @param {ParseContext} ctx - Parse context.
   * @returns {{ ok: boolean, value?: unknown }} Parse result.
   */
  _parse(input, ctx) {
    if (input === undefined) {
      const value =
        typeof this._defaultValue === 'function' ? this._defaultValue() : this._defaultValue;
      return { ok: true, value };
    }
    return this._inner._run(input, ctx);
  }

  /**
   * Build the JSON Schema node including the static default when applicable.
   *
   * @returns {Record<string, unknown>} JSON Schema node.
   */
  _toJsonSchema() {
    const inner = this._inner._toJsonSchema();
    if (typeof this._defaultValue !== 'function') {
      return this._applyMeta({ ...inner, default: this._defaultValue });
    }
    return this._applyMeta(inner);
  }
}

/**
 * Wrapper schema applying a post-validation output transformation.
 */
export class TransformSchema extends BaseSchema {
  /**
   * Create a TransformSchema.
   *
   * @param {BaseSchema} inner - Wrapped inner schema.
   * @param {(value: any) => any} transformFn - Output transformation function.
   * @param {Object} [config] - Base configuration.
   */
  constructor(inner, transformFn, config = {}) {
    super(config);
    this._inner = inner;
    this._transformFn = transformFn;
  }

  /**
   * Clone this TransformSchema with overrides.
   *
   * @param {Record<string, unknown>} overrides - Fields to override.
   * @returns {TransformSchema} Cloned schema.
   */
  _clone(overrides = {}) {
    return new TransformSchema(this._inner, this._transformFn, {
      description: overrides.description !== undefined ? overrides.description : this._description,
      refinements: overrides.refinements !== undefined ? overrides.refinements : this._refinements,
    });
  }

  /**
   * Delegate optionality check to inner schema.
   *
   * @returns {boolean} True if inner schema is optional.
   */
  _isOptional() {
    return this._inner._isOptional();
  }

  /**
   * Parse with inner schema then apply the transformation function.
   *
   * @param {unknown} input - Raw input.
   * @param {ParseContext} ctx - Parse context.
   * @returns {{ ok: boolean, value?: unknown }} Parse result.
   */
  _parse(input, ctx) {
    const res = this._inner._run(input, ctx);
    if (!res.ok) {
      return res;
    }
    try {
      return { ok: true, value: this._transformFn(res.value) };
    } catch (err) {
      ctx.issues.push(
        createIssue(
          ctx.path,
          'custom',
          err instanceof Error ? err.message : 'Transform failed',
        ),
      );
      return { ok: false };
    }
  }

  /**
   * Build the JSON Schema node representing the input contract.
   *
   * @returns {Record<string, unknown>} JSON Schema node.
   */
  _toJsonSchema() {
    return this._applyMeta(this._inner._toJsonSchema());
  }
}

/**
 * Create a string schema.
 *
 * @returns {StringSchema} New StringSchema instance.
 */
export function string() {
  return new StringSchema();
}

/**
 * Create a number schema.
 *
 * @returns {NumberSchema} New NumberSchema instance.
 */
export function number() {
  return new NumberSchema();
}

/**
 * Create a boolean schema.
 *
 * @returns {BooleanSchema} New BooleanSchema instance.
 */
export function boolean() {
  return new BooleanSchema();
}

/**
 * Create a Date schema.
 *
 * @returns {DateSchema} New DateSchema instance.
 */
export function date() {
  return new DateSchema();
}

/**
 * Create a literal value schema.
 *
 * @param {string | number | boolean | null} value - Exact literal value.
 * @returns {LiteralSchema} New LiteralSchema instance.
 */
export function literal(value) {
  return new LiteralSchema(value);
}

/**
 * Create an enum schema from an array of allowed primitive values.
 *
 * @param {readonly (string | number | boolean)[]} values - Allowed values.
 * @returns {EnumSchema} New EnumSchema instance.
 */
export function enumSchema(values) {
  return new EnumSchema(values);
}

/**
 * Create an array schema.
 *
 * @param {BaseSchema} itemSchema - Schema for array elements.
 * @returns {ArraySchema} New ArraySchema instance.
 */
export function array(itemSchema) {
  return new ArraySchema(itemSchema);
}

/**
 * Create an object schema.
 *
 * @param {Record<string, BaseSchema>} shape - Property schema map.
 * @returns {ObjectSchema} New ObjectSchema instance.
 */
export function object(shape) {
  return new ObjectSchema(shape);
}

/**
 * Create a dynamic record schema.
 *
 * @param {BaseSchema} valueSchema - Schema for record property values.
 * @returns {RecordSchema} New RecordSchema instance.
 */
export function record(valueSchema) {
  return new RecordSchema(valueSchema);
}

/**
 * Create a union schema from alternative schemas.
 *
 * @param {BaseSchema[]} schemas - Candidate schemas.
 * @returns {UnionSchema} New UnionSchema instance.
 */
export function union(schemas) {
  return new UnionSchema(schemas);
}

/**
 * Create a discriminated union schema keyed on a shared property.
 *
 * @param {string} key - Discriminator property name.
 * @param {ObjectSchema[]} schemas - Member object schemas.
 * @returns {DiscriminatedUnionSchema} New DiscriminatedUnionSchema instance.
 */
export function discriminatedUnion(key, schemas) {
  return new DiscriminatedUnionSchema(key, schemas);
}

/**
 * Export a schema as a JSON Schema Draft 2020-12 document.
 *
 * @param {BaseSchema} schema - Schema instance to convert.
 * @param {{ includeDialect?: boolean }} [options] - Export options.
 * @returns {Record<string, unknown>} JSON Schema Draft 2020-12 object.
 */
export function toJsonSchema(schema, options) {
  return schema.toJsonSchema(options);
}

/**
 * Coercing schema builders that convert compatible inputs before validation.
 */
export const coerce = Object.freeze({
  /**
   * Create a coercing string schema.
   *
   * @returns {StringSchema} Coercing StringSchema.
   */
  string() {
    return new StringSchema({ coerce: true });
  },

  /**
   * Create a coercing number schema.
   *
   * @returns {NumberSchema} Coercing NumberSchema.
   */
  number() {
    return new NumberSchema({ coerce: true });
  },

  /**
   * Create a coercing boolean schema.
   *
   * @returns {BooleanSchema} Coercing BooleanSchema.
   */
  boolean() {
    return new BooleanSchema({ coerce: true });
  },

  /**
   * Create a coercing Date schema.
   *
   * @returns {DateSchema} Coercing DateSchema.
   */
  date() {
    return new DateSchema({ coerce: true });
  },
});

/**
 * Primary schema builder namespace.
 */
export const v = Object.freeze({
  string,
  number,
  boolean,
  date,
  literal,
  enum: enumSchema,
  array,
  object,
  record,
  union,
  discriminatedUnion,
  coerce,
  toJsonSchema,
});
