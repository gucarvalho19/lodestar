'use strict';

// Same shape as the core front's CopilotError (main/src/copilot/errors.cjs).
// Until the fronts are integrated the agent keeps its own copy; the
// integrator can re-export the core class from here.
class CopilotError extends Error {
  constructor(code, message, details) {
    super(message);
    this.name = 'CopilotError';
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

function isCopilotError(err) {
  return !!err && err.name === 'CopilotError' && typeof err.code === 'string';
}

module.exports = { CopilotError, isCopilotError };
