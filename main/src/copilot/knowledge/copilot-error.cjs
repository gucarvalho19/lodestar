'use strict';
/**
 * CopilotError for the data layers (knowledge, market) and their tools.
 * Uses the core front's main/src/copilot/errors.cjs when it exists; until the integration, a local class with the same
 * fields (name 'CopilotError', code, message, details), so callers never see a difference.
 */
let CopilotError;
try {
  ({ CopilotError } = require('../errors.cjs'));
} catch {
  CopilotError = null;
}

if (typeof CopilotError !== 'function') {
  CopilotError = class CopilotError extends Error {
    constructor(code, message, details) {
      super(message);
      this.name = 'CopilotError';
      this.code = code;
      this.details = details;
    }
  };
}

module.exports = { CopilotError };
