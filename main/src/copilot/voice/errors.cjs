'use strict';
// Same shape as the core front's CopilotError (main/src/copilot/errors.cjs): name, code, message, details.
// Kept here until the integration unifies both; swap this file for a re-export of the core one.

class CopilotError extends Error {
  constructor(code, message, details) {
    super(message);
    this.name = 'CopilotError';
    this.code = code;
    this.details = details;
  }

  toJSON() {
    return { name: this.name, code: this.code, message: this.message, details: this.details };
  }
}

/** Codes used by the voice front. `details.reason` refines UNAVAILABLE/PROVIDER_ERROR for the UI. */
const CODES = Object.freeze({
  DISABLED: 'DISABLED', // voice is off in the settings
  UNAVAILABLE: 'UNAVAILABLE', // a requirement is missing (runtime, model, key, GPU when forced)
  INVALID_INPUT: 'INVALID_INPUT', // bad audio or text
  AUTH: 'AUTH', // provider refused the key (401/403)
  RATE_LIMITED: 'RATE_LIMITED', // provider answered 429
  TIMEOUT: 'TIMEOUT',
  ABORTED: 'ABORTED',
  PROVIDER_ERROR: 'PROVIDER_ERROR', // anything else the provider or the sidecar reported
});

const isCopilotError = (err) => !!err && err.name === 'CopilotError' && typeof err.code === 'string';

module.exports = { CopilotError, CODES, isCopilotError };
