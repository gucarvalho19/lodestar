'use strict';

const { CopilotError } = require('../../errors.cjs');
const { sleep } = require('../util.cjs');

// Fake provider driven by a script, for tests. `script(req, turnIndex)`
// returns the steps of one turn (or `script` is an array, one entry per
// turn). Each step may have:
//   text: string | string[]   streamed as text deltas
//   tools: [{ name, args, id }] called through the gate, in order
//   error: { code, message, details }  the provider fails with this error
//   hang: true                waits until the turn is cancelled
//   delayMs: number           waits before the step
//   until: (observed) => bool  repeat the step's tool calls while false (max 50)
// `observed` keeps every tool result the "model" saw; `requests` keeps what
// each turn received (system prompt, user text, history).
function createScriptedProvider({ id = 'scripted', script, ready = true } = {}) {
  const observed = [];
  const requests = [];
  let turn = 0;

  return {
    id,
    label: 'Roteiro de teste',
    secretName: null,
    observed,
    requests,

    async status() {
      return ready
        ? { ready: true, model: 'scripted-1', egress: 'Nada sai da máquina (provedor de teste).' }
        : { ready: false, reasonCode: 'NOT_READY', reason: 'desligado no teste', egress: 'Nada sai da máquina.' };
    },

    async run(req) {
      const { gate, recorder, signal } = req;
      requests.push({ system: req.system, userText: req.userText, selection: req.selection, tools: (await gate.list()).map((d) => d.name) });
      const steps = typeof script === 'function' ? script(req, turn) : script[turn] || [];
      turn += 1;
      for (const step of steps || []) {
        if (signal?.aborted) throw new CopilotError('CANCELLED', 'Cancelado.');
        if (step.delayMs) await sleep(step.delayMs, signal).catch(() => {});
        if (step.hang) {
          await new Promise((resolve) => {
            if (signal?.aborted) return resolve();
            signal?.addEventListener('abort', resolve, { once: true });
          });
        }
        if (signal?.aborted) throw new CopilotError('CANCELLED', 'Cancelado.');
        if (step.error) throw new CopilotError(step.error.code || 'PROVIDER_ERROR', step.error.message || 'erro do roteiro', step.error.details ?? null);
        for (const chunk of [].concat(step.text || [])) recorder.appendText(chunk);
        let rounds = 0;
        do {
          for (const t of step.tools || []) {
            const r = await gate.call(t.name, t.args, { callId: t.id });
            observed.push({ name: t.name, ...r });
          }
          rounds += 1;
        } while (step.until && !step.until(observed) && rounds < 50);
      }
      return { model: 'scripted-1', usage: { input_tokens: 1, output_tokens: 1 }, stopReason: 'end_turn' };
    },

    async test() {
      return { model: 'scripted-1', text: 'OK' };
    },
  };
}

module.exports = { createScriptedProvider };
