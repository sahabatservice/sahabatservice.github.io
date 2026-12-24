/**
 * @typedef {Object} ValidationIssue
 * @property {(string|number)[]} path - Path segments to the invalid value.
 * @property {string} code - Machine-readable error code.
 * @property {string} message - Human-readable validation failure description.
 */

/**
 * @typedef {Object} FlattenedErrors
 * @property {string[]} formErrors - Top-level validation error messages.
 * @property {Record<string, string[]>} fieldErrors - Field-keyed validation error messages.
 */

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Create a structured validation issue object.
 *
 * @param {(string|number)[]} path - Path segments to the invalid value.
 * @param {string} code - Machine-readable issue code.
 * @param {string} message - Human-readable error message.
 * @returns {ValidationIssue} Structured validation issue.
 */
export function createIssue(path, code, message) {
  return {
    path: Array.isArray(path) ? [...path] : [],
    code,
    message,
  };
}

/**
 * Error thrown when schema validation fails.
 */
export class ValidationError extends Error {
  /**
   * Create a new ValidationError.
   *
   * @param {ValidationIssue[]} issues - List of structured validation issues.
   */
  constructor(issues) {
    const normalized = Array.isArray(issues) ? issues.map((issue) => ({
      path: Array.isArray(issue.path) ? [...issue.path] : [],
      code: String(issue.code || 'custom'),
      message: String(issue.message || 'Validation failed'),
    })) : [];

    const summary = normalized.length === 0
      ? 'Validation failed'
      : normalized
          .map((issue) => {
            const loc = issue.path.length > 0 ? `${issue.path.join('.')}: ` : '';
            return `${loc}${issue.message}`;
          })
          .join('; ');

    super(summary);
    this.name = 'ValidationError';
    /** @type {ValidationIssue[]} */
    this.issues = normalized;
  }

  /**
   * Flatten structured issues into form-level and field-level error maps.
   *
   * @returns {FlattenedErrors} Flattened validation errors.
   */
  flatten() {
    /** @type {string[]} */
    const formErrors = [];
    /** @type {Record<string, string[]>} */
    const fieldErrors = {};

    for (const issue of this.issues) {
      if (issue.path.length === 0) {
        formErrors.push(issue.message);
        continue;
      }

      const key = issue.path.join('.');
      if (FORBIDDEN_KEYS.has(key)) {
        formErrors.push(`${key}: ${issue.message}`);
        continue;
      }

      if (!Object.prototype.hasOwnProperty.call(fieldErrors, key)) {
        Object.defineProperty(fieldErrors, key, {
          value: [],
          enumerable: true,
          writable: true,
          configurable: true,
        });
      }
      fieldErrors[key].push(issue.message);
    }

    return { formErrors, fieldErrors };
  }
}
