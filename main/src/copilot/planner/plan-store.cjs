'use strict';
/**
 * Progression plans on disk: <data>/copilot/plans/<id>.json, through the copilot's JSON store (atomic writes,
 * no path escape). A plan keeps a revision counter and a short history of what each update changed.
 */
const { CopilotError, CODES } = require('../errors.cjs');

const DIR = 'plans';
const ID_RE = /^plan-[a-z0-9-]{1,120}$/;
const HISTORY_MAX = 50;

function createPlanStore(store) {
  if (!store) throw new CopilotError(CODES.UNAVAILABLE, 'The copilot data store is not available for plans.');

  const rel = (id) => {
    if (!ID_RE.test(String(id || ''))) throw new CopilotError(CODES.INVALID_ARGS, `Invalid plan id '${id}'.`);
    return `${DIR}/${id}.json`;
  };

  function list() {
    return store
      .list(DIR)
      .filter((f) => f.endsWith('.json'))
      .map((f) => store.readJson(`${DIR}/${f}`, null))
      .filter((p) => p && p.id)
      .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
  }

  function get(id) {
    const plan = store.readJson(rel(id), null);
    if (!plan) throw new CopilotError(CODES.NOT_FOUND, `Progression plan '${id}' not found.`);
    return plan;
  }

  function latestFor(buildId) {
    return list().find((p) => p.build?.id === buildId) || null;
  }

  function newId(buildId) {
    const base = `plan-${String(buildId || 'build').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 100) || 'build'}`;
    for (let n = 1; n < 10_000; n++) {
      const id = `${base}-${n}`;
      if (!store.exists(rel(id))) return id;
    }
    throw new CopilotError(CODES.CONFLICT, 'Too many plans for this build.');
  }

  function save(plan) {
    store.writeJson(rel(plan.id), plan);
    return plan;
  }

  /** Applies fn(plan) → { plan, changes } and records the change. */
  function update(id, fn, now = () => new Date()) {
    const current = get(id);
    const { plan, changes } = fn(structuredClone(current));
    const stamp = now().toISOString();
    plan.revision = (current.revision || 1) + 1;
    plan.updated_at = stamp;
    plan.history = [...(current.history || []), { at: stamp, revision: plan.revision, changes }].slice(-HISTORY_MAX);
    return save(plan);
  }

  function brief(p) {
    return { id: p.id, title: p.title, build: p.build, objective: p.objective, revision: p.revision, checkpoints: (p.checkpoints || []).length, created_at: p.created_at, updated_at: p.updated_at };
  }

  return { list, get, latestFor, newId, save, update, brief, dir: DIR };
}

module.exports = { createPlanStore, ID_RE };
