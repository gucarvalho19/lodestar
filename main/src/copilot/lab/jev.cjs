'use strict';
/**
 * Jev (TypeSafe's System One model) as the Build Lab's decision provider: a judgment about each candidate PoB2 already
 * simulated. It answers typed questions about one candidate at a time (does it serve the player's goal, does the gain
 * lean on something the build must keep up, does the stated mechanism explain what was measured) and returns
 * probabilities. It never produces a build number: damage, defense and every delta stay PoB2's.
 *
 * Off by default and only with the player's own key (TypeSafe console or Vercel AI Gateway), kept by the host with
 * safeStorage. What leaves the machine per candidate: the goal text, the hypothesis, the list of changes and PoB2's
 * measured numbers for that candidate. No build file, no account, no item text.
 *
 * API: POST <base>/v1/systemone { model, state, questions } -> { answers } (https://docs.typesafe.ai/api/system-one;
 * through Vercel: https://vercel.com/docs/ai-gateway/sdks-and-apis/typesafe).
 */
const ROUTES = Object.freeze({
  typesafe: { baseUrl: 'https://api.typesafe.ai', model: 'jev-1.16.0' },
  vercel: { baseUrl: 'https://ai-gateway.vercel.sh/typesafe', model: 'typesafe-ai/jev' },
});

/**
 * The questions and the weights: the only place that says how Jev's answers move a candidate. Each question asks one
 * thing (TypeSafe's guidance: atomic questions, composed in code).
 */
const QUESTIONS = Object.freeze({
  goal_fit: {
    type: 'score',
    instructions:
      "How well does this candidate serve the player's stated goal and limits, judging only by the measured changes in `measured` and the problems listed?",
    criteria: [
      'Works against the goal or breaks a limit the player stated',
      'Does little for the goal, or pays for it with something the player wanted to keep',
      'Serves the goal with an acceptable cost',
      'Serves the goal clearly, with no cost the player would object to',
    ],
  },
  upkeep_risk: {
    type: 'noul',
    instructions:
      'Does the measured gain depend on a resource, charge, buff, stack or condition that the build must generate or keep up in play, and that nothing in `candidate` or `measured` shows the build can sustain?',
    criteria: {
      true: 'The hypothesis, the changes or the warnings mention a cost or requirement (for example a resource the skill spends or needs, a condition on the enemy, a buff with uptime) with no sign the build provides it',
      false: 'The gain comes from always-on stats (passives, flat modifiers, level, gear) or the build is shown to provide what it needs',
    },
  },
  mechanism_explains: {
    type: 'noul',
    instructions: 'Is the mechanism given in `candidate.hypothesis` a plausible explanation of the direction of the measured changes?',
  },
});
const GOAL_FIT_MAX = QUESTIONS.goal_fit.criteria.length - 1;
/** How much a judgment can move the order: a risky gain keeps at least half of its score, a poor fit at least 60%. */
const WEIGHTS = Object.freeze({ upkeep: 0.5, fit_floor: 0.6 });

const clip = (v, n) => String(v ?? '').slice(0, n);
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** What Jev reads about one candidate: the hypothesis, the changes, and PoB2's numbers. */
function stateFor(exp, c) {
  return {
    goal: clip(exp.goal || exp.title, 600) || `improve the build (${exp.objective})`,
    objective: exp.objective,
    limits: exp.constraints,
    baseline: exp.baseline,
    candidate: {
      title: clip(c.title, 120),
      hypothesis: c.hypothesis ? { rationale: clip(c.hypothesis.rationale, 600), mechanics: c.hypothesis.mechanics || [], success_condition: clip(c.hypothesis.success_condition, 240), evidence: (c.hypothesis.evidence || []).map((e) => clip(e, 240)) } : null,
      changes: (c.change_list || []).map((x) => clip(x.text, 160)),
    },
    measured: {
      source: 'Path of Building 2 simulation',
      damage_change_pct: num(c.primary?.pct),
      defense_change_pct: num(c.defense?.pct),
      deltas: (c.deltas || []).slice(0, 14).map((d) => ({ stat: d.label || d.field, before: num(d.before), after: num(d.after), change_pct: num(d.pct), direction: d.direction })),
      new_problems: c.problems || [],
      warnings: (c.warnings || []).map((w) => clip(w, 240)),
    },
  };
}

/** Answers -> the judgment kept with the candidate. Missing answers stay null. */
function judgmentFrom(answers, { model, now }) {
  const fit = answers?.goal_fit;
  const risk = answers?.upkeep_risk;
  const mech = answers?.mechanism_explains;
  return {
    provider: 'jev',
    model: clip(model, 80),
    evidence: 'judgment', // an opinion of a model about a simulated result; never a measurement
    goal_fit: fit && num(fit.score) !== null ? { score: Math.round(fit.score * 100) / 100, max: GOAL_FIT_MAX, confidence: num(fit.confidence) } : null,
    upkeep_risk: risk && num(risk.noul) !== null ? Math.round(risk.noul * 100) / 100 : null,
    mechanism_explains: mech && num(mech.noul) !== null ? Math.round(mech.noul * 100) / 100 : null,
    at: now().toISOString(),
  };
}

/** The factor (0.3 to 1) a judgment applies to the heuristic score. Without a judgment the score stays as it is. */
function factorOf(j) {
  if (!j) return 1;
  const fit = j.goal_fit ? WEIGHTS.fit_floor + (1 - WEIGHTS.fit_floor) * Math.max(0, Math.min(1, j.goal_fit.score / j.goal_fit.max)) : 1;
  const upkeep = j.upkeep_risk === null ? 1 : 1 - WEIGHTS.upkeep * Math.max(0, Math.min(1, j.upkeep_risk));
  return Math.round(fit * upkeep * 1000) / 1000;
}

function errorOf(status, body) {
  const detail = clip(body?.message || body?.error?.message || body?.detail || '', 200);
  if (status === 401 || status === 403) return { code: 'UNAUTHORIZED', error: detail || 'The key was refused.' };
  if (status === 429) return { code: 'RATE_LIMITED', error: detail || 'Rate limit reached.' };
  if (status === 402) return { code: 'NO_CREDITS', error: detail || 'No credits.' };
  if (status === 404) return { code: 'MODEL_UNAVAILABLE', error: detail || 'Model or endpoint not found.' };
  return { code: 'PROVIDER_ERROR', error: detail || `HTTP ${status}` };
}

/**
 * @param {Function|boolean} opts.enabled the player's switch
 * @param {() => string} opts.getKey the player's key ('' = none)
 * @param {() => {route?: string, baseUrl?: string, model?: string}} [opts.settings]
 */
function createJev({ enabled = false, getKey = () => '', settings = () => ({}), fetchImpl, log = () => {}, now = () => new Date(), timeoutMs = 20_000, concurrency = 4 } = {}) {
  const doFetch = fetchImpl || globalThis.fetch;
  const isOn = () => (typeof enabled === 'function' ? enabled() === true : enabled === true);
  const usage = { requests: 0, input_tokens: 0, failures: 0 };
  let last = null; // { ok, code?, error?, at }

  function target() {
    const s = settings() || {};
    const route = ROUTES[s.route] ? s.route : 'typesafe';
    const baseUrl = String(s.baseUrl || ROUTES[route].baseUrl).replace(/\/+$/, '');
    return { route, baseUrl, model: String(s.model || ROUTES[route].model) };
  }

  async function ask(state, questions, { key = getKey(), signal } = {}) {
    const t = target();
    if (!key) return { ok: false, code: 'NO_KEY', error: 'No key saved.' };
    if (!/^https:\/\//i.test(t.baseUrl)) return { ok: false, code: 'INVALID_ARGS', error: 'The address must be https.' };
    let lastErr = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), timeoutMs);
      const onAbort = () => ctl.abort();
      signal?.addEventListener?.('abort', onAbort, { once: true });
      try {
        const res = await doFetch(`${t.baseUrl}/v1/systemone`, {
          method: 'POST',
          headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
          body: JSON.stringify({ model: t.model, state, questions }),
          signal: ctl.signal,
        });
        usage.requests += 1;
        const body = await res.json().catch(() => null);
        if (res.ok && body?.answers) {
          usage.input_tokens += Number(body.usage?.input_tokens) || 0;
          return { ok: true, answers: body.answers, model: body.model || t.model, usage: body.usage || null };
        }
        lastErr = errorOf(res.status, body);
        if (res.status !== 429 && res.status !== 529 && res.status < 500) break;
        const wait = Number(res.headers?.get?.('retry-after')) || 0;
        await new Promise((r) => setTimeout(r, Math.min(8000, wait > 0 ? wait * 1000 : 600 * 2 ** attempt)));
      } catch (err) {
        lastErr = { code: err?.name === 'AbortError' ? 'TIMEOUT' : 'NETWORK', error: clip(err?.message || err, 200) };
        if (signal?.aborted) break;
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener?.('abort', onAbort);
      }
    }
    usage.failures += 1;
    return { ok: false, ...lastErr };
  }

  /**
   * Judges every simulated candidate of an experiment that has no judgment yet. Never throws: a failure leaves the
   * candidates as they are and is recorded in `exp.decision`.
   */
  async function judge(exp, { signal } = {}) {
    if (!isOn() || !getKey()) return null;
    const todo = exp.candidates.filter((c) => c.status === 'simulated' && !c.judgment);
    const t = target();
    const out = { provider: 'jev', model: t.model, route: t.route, judged: 0, failed: 0, error: null, at: now().toISOString() };
    let next = 0;
    let stop = false;
    async function worker() {
      while (!stop && next < todo.length) {
        const c = todo[next++];
        const res = await ask(stateFor(exp, c), QUESTIONS, { signal });
        if (res.ok) {
          c.judgment = judgmentFrom(res.answers, { model: res.model, now });
          c.judgment.factor = factorOf(c.judgment);
          out.model = c.judgment.model;
          out.judged += 1;
        } else {
          out.failed += 1;
          out.error = { code: res.code, error: res.error };
          // A refused key or an empty balance will not get better on the next candidate.
          if (['UNAUTHORIZED', 'NO_CREDITS', 'NO_KEY', 'MODEL_UNAVAILABLE', 'INVALID_ARGS'].includes(res.code)) stop = true;
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(concurrency, todo.length) }, worker));
    out.judged = exp.candidates.filter((c) => c.status === 'simulated' && c.judgment).length;
    last = out.error ? { ok: false, ...out.error, at: out.at } : { ok: true, at: out.at };
    if (out.error) log('jev: judgment failed', out.error);
    exp.decision = out;
    return out;
  }

  /** Best first: PoB2's objective score times the judgment factor; ties by the measured number. */
  function rank(candidates, { objective = 'balanced' } = {}) {
    const key = (c) => [(Number(c.score) || 0) * factorOf(c.judgment), objective === 'defense' ? Number(c.defense?.pct) || 0 : Number(c.primary?.pct) || 0];
    return candidates.slice().sort((a, b) => {
      const [sa, ta] = key(a);
      const [sb, tb] = key(b);
      return sb - sa || tb - ta || String(a.id).localeCompare(String(b.id));
    });
  }

  /** One tiny request to check a key (saved or given). Costs a few hundred input tokens. Never throws. */
  async function testKey({ key } = {}) {
    const res = await ask('The player wants more damage.', { ping: { type: 'noul', instructions: 'Is this about damage?' } }, { key: key || getKey() });
    return res.ok ? { ok: true, model: res.model } : { ok: false, code: res.code, error: res.error };
  }

  function status() {
    const t = target();
    const key = !!getKey();
    return { switch: isOn(), key, enabled: isOn() && key, reason: !isOn() ? 'OFF' : key ? null : 'NO_KEY', route: t.route, model: t.model, usage: { ...usage }, last };
  }

  return { id: 'jev', active: () => isOn() && !!getKey(), judge, rank, testKey, status, keyChanged: () => (last = null) };
}

module.exports = { createJev, QUESTIONS, WEIGHTS, ROUTES, factorOf, stateFor };
