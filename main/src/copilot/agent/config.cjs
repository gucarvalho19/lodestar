'use strict';

// Agent settings. getConfig() (injected) may return any subset; missing
// fields fall back to these defaults.
const DEFAULTS = Object.freeze({
  // 'auto' picks claude-code when the CLI exists, then anthropic, then openai-compatible.
  provider: 'auto',
  claudeCode: {
    path: '', // empty = look for the CLI on PATH and in ~/.local/bin
    model: '', // empty = the CLI's own default model
    effort: '', // low | medium | high | xhigh | max; empty = CLI default
  },
  anthropic: {
    model: 'claude-opus-5-5',
    effort: 'medium', // output_config.effort; empty = API default
    maxTokens: 16000,
    baseUrl: '', // empty = https://api.anthropic.com
    fallbacks: true, // server-side refusal fallbacks on models that support them
    eagerInputStreaming: true,
  },
  openaiCompatible: {
    baseUrl: '', // e.g. https://api.openai.com/v1 or http://localhost:11434/v1 (Ollama)
    model: '',
    effort: '', // low | medium | high, sent as reasoning_effort; empty = not sent
    maxTokens: 4096,
  },
  limits: {
    maxToolSteps: 24, // tool calls per turn (a lab campaign researches, then tests)
    toolTimeoutMs: 240_000, // an experiment campaign waits for PoB2
    confirmTimeoutMs: 5 * 60_000,
    turnTimeoutMs: 10 * 60_000,
    maxToolResultChars: 16_000,
    contextChars: 12_000, // <app_context> of the current turn
    historyMaxTurns: 12,
    historyMaxChars: 60_000,
    historyToolResultChars: 2_000,
    historyContextChars: 1_500,
  },
  // Tools that change saved state; each call waits for agent.confirm(). save_build_planner_file writes a .build into
  // the game's BuildPlanner folder; update_progression_plan changes a saved plan (and can recompute it).
  writeTools: ['restore_revision', 'equip_item', 'save_revision', 'delete_*', 'save_build_planner_file', 'update_progression_plan'],
});

function isPlainObject(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function mergeDeep(base, over) {
  if (!isPlainObject(over)) return structuredClone(base);
  const out = {};
  for (const key of Object.keys(base)) {
    const b = base[key];
    const o = over[key];
    if (isPlainObject(b)) out[key] = mergeDeep(b, o);
    else if (o === undefined || o === null) out[key] = Array.isArray(b) ? [...b] : b;
    else out[key] = Array.isArray(o) ? [...o] : o;
  }
  return out;
}

async function resolveConfig(getConfig) {
  let raw = {};
  try {
    raw = (await getConfig?.()) || {};
  } catch {
    raw = {};
  }
  const cfg = mergeDeep(DEFAULTS, raw);
  const lim = cfg.limits;
  lim.maxToolSteps = clampInt(lim.maxToolSteps, 1, 50, DEFAULTS.limits.maxToolSteps);
  lim.toolTimeoutMs = clampInt(lim.toolTimeoutMs, 1_000, 30 * 60_000, DEFAULTS.limits.toolTimeoutMs);
  lim.confirmTimeoutMs = clampInt(lim.confirmTimeoutMs, 1_000, 60 * 60_000, DEFAULTS.limits.confirmTimeoutMs);
  lim.turnTimeoutMs = clampInt(lim.turnTimeoutMs, 5_000, 2 * 60 * 60_000, DEFAULTS.limits.turnTimeoutMs);
  lim.maxToolResultChars = clampInt(lim.maxToolResultChars, 500, 200_000, DEFAULTS.limits.maxToolResultChars);
  lim.contextChars = clampInt(lim.contextChars, 500, 200_000, DEFAULTS.limits.contextChars);
  lim.historyMaxTurns = clampInt(lim.historyMaxTurns, 0, 200, DEFAULTS.limits.historyMaxTurns);
  lim.historyMaxChars = clampInt(lim.historyMaxChars, 1_000, 2_000_000, DEFAULTS.limits.historyMaxChars);
  lim.historyToolResultChars = clampInt(lim.historyToolResultChars, 100, 200_000, DEFAULTS.limits.historyToolResultChars);
  lim.historyContextChars = clampInt(lim.historyContextChars, 0, 200_000, DEFAULTS.limits.historyContextChars);
  if (!Array.isArray(cfg.writeTools)) cfg.writeTools = [...DEFAULTS.writeTools];
  return cfg;
}

function clampInt(v, min, max, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

// 'delete_*' style patterns; '*' matches any run of characters.
function matchesToolPattern(name, pattern) {
  if (typeof pattern !== 'string' || !pattern) return false;
  if (!pattern.includes('*')) return name === pattern;
  const re = new RegExp(`^${pattern.split('*').map(escapeRe).join('.*')}$`);
  return re.test(name);
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isWriteTool(tool, patterns) {
  if (!tool) return false;
  if (tool.requiresConfirmation === true) return true;
  if (tool.annotations && tool.annotations.destructiveHint === true) return true;
  return (patterns || []).some((p) => matchesToolPattern(tool.name, p));
}

module.exports = { DEFAULTS, resolveConfig, mergeDeep, matchesToolPattern, isWriteTool };
