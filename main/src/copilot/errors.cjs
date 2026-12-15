'use strict';
/**
 * Common error of the copilot. Tools throw it; the toolbox turns it into { ok: false, code, error, details }.
 * Pure Node.js (no Electron).
 */

/** Codes shared by every tool group. A group may use its own codes too (UPPER_SNAKE_CASE). */
const CODES = Object.freeze({
  INVALID_ARGS: 'INVALID_ARGS', // args do not match the tool's inputSchema, or are semantically wrong
  UNKNOWN_TOOL: 'UNKNOWN_TOOL',
  UNAVAILABLE: 'UNAVAILABLE', // the service the tool needs is missing or turned off
  NOT_FOUND: 'NOT_FOUND', // build, revision, item... does not exist
  TIMEOUT: 'TIMEOUT',
  CANCELLED: 'CANCELLED',
  POB_NOT_CONFIGURED: 'POB_NOT_CONFIGURED', // no PoB2 folder found (argument, saved config, LODESTAR_POB_PATH, discovery)
  ENGINE_ERROR: 'ENGINE_ERROR', // the PoB2 engine failed (details.engine_code has the engine's own code)
  NO_BUILD_LOADED: 'NO_BUILD_LOADED',
  IMPORT_FAILED: 'IMPORT_FAILED',
  ITEM_PARSE_FAILED: 'ITEM_PARSE_FAILED',
  CONFLICT: 'CONFLICT',
  NOT_MODELED: 'NOT_MODELED', // the question is valid but no tool calculates it (craft: Vaal, desecration...); the model must say so, not estimate
  INTERNAL: 'INTERNAL', // a bug: unexpected exception inside a tool
  // Voice and providers (details.reason refines UNAVAILABLE/PROVIDER_ERROR for the UI).
  DISABLED: 'DISABLED', // the feature is off in the settings
  INVALID_INPUT: 'INVALID_INPUT', // bad audio or text
  AUTH: 'AUTH', // a provider refused the key (401/403)
  RATE_LIMITED: 'RATE_LIMITED', // a provider answered 429
  ABORTED: 'ABORTED',
  PROVIDER_ERROR: 'PROVIDER_ERROR', // anything else a provider or a sidecar reported
});

class CopilotError extends Error {
  /**
   * @param {string} code UPPER_SNAKE_CASE, preferably one of CODES
   * @param {string} message English, for the model and the logs; never secrets
   * @param {object|null} [details] JSON-serializable
   */
  constructor(code, message, details = null) {
    super(String(message || code || 'Copilot error'));
    this.name = 'CopilotError';
    this.code = String(code || CODES.INTERNAL);
    this.details = details ?? null;
  }

  toJSON() {
    return { name: this.name, code: this.code, message: this.message, details: this.details };
  }
}

/** Duck-typed: other fronts may ship their own class with the same fields until the integration. */
function isCopilotError(err) {
  return !!err && typeof err === 'object' && err.name === 'CopilotError' && typeof err.code === 'string';
}

/** Any thrown value -> CopilotError. Engine errors (PobError: { code, message, details }) keep their code in details. */
function toCopilotError(err, fallbackCode = CODES.INTERNAL) {
  if (isCopilotError(err)) return err instanceof CopilotError ? err : new CopilotError(err.code, err.message, err.details);
  if (err && typeof err === 'object' && err.name === 'AbortError') return new CopilotError(CODES.CANCELLED, 'Operation cancelled.');
  if (err && typeof err === 'object' && err.name === 'PobError' && err.code) {
    return new CopilotError(CODES.ENGINE_ERROR, String(err.message || err.code), { engine_code: err.code, ...(err.details ? { engine_details: err.details } : {}) });
  }
  const message = err && typeof err === 'object' && err.message ? String(err.message) : String(err ?? 'Unknown error');
  return new CopilotError(fallbackCode, message, null);
}

module.exports = { CopilotError, CODES, isCopilotError, toCopilotError };
