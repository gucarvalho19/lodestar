'use strict';

// Public entry point of the copilot agent (main process, CommonJS; also runs
// in plain Node for scripts and tests).
const { createAgent } = require('./agent.cjs');
const { CopilotError } = require('../errors.cjs');
const { DEFAULTS } = require('./config.cjs');
const { createFakeToolbox } = require('./fake-toolbox.cjs');
const { createScriptedProvider } = require('./providers/scripted.cjs');
const { startMcpBridge } = require('./providers/mcp-bridge.cjs');
const { systemPrompt } = require('./system-prompt.cjs');

module.exports = {
  createAgent,
  CopilotError,
  AGENT_DEFAULTS: DEFAULTS,
  createFakeToolbox,
  createScriptedProvider,
  startMcpBridge,
  systemPrompt,
};
