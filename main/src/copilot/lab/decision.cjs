'use strict';
/**
 * Decision provider of the Build Lab: the piece that orders candidates (which to show first, which to simulate next).
 * The vision document (section 10.8) asks for an interchangeable interface, so a structured-decision model (Jev) or an
 * LLM can be compared with the local heuristic under the same budget before either becomes a dependency (19.2).
 *
 *   provider.rank(candidates, { objective }) => candidates, best first
 *
 * Only the local heuristic exists: it orders by the objective score PoB2's numbers give (optimize/common.cjs), then by
 * damage. It never invents a number. No other provider is wired until a benchmark shows a measurable gain.
 */
const heuristic = {
  id: 'heuristic-local',
  rank(candidates, { objective = 'balanced' } = {}) {
    const key = (c) => [Number(c.score) || 0, objective === 'defense' ? Number(c.defense?.pct) || 0 : Number(c.primary?.pct) || 0];
    return candidates.slice().sort((a, b) => {
      const [sa, ta] = key(a);
      const [sb, tb] = key(b);
      return sb - sa || tb - ta || String(a.id).localeCompare(String(b.id));
    });
  },
};

let current = heuristic;

/** Swaps the provider (tests, a future benchmark arm). `null` goes back to the heuristic. */
function setDecisionProvider(provider) {
  current = provider && typeof provider.rank === 'function' ? provider : heuristic;
}

const rankCandidates = (candidates, opts) => current.rank(candidates, opts);

module.exports = { rankCandidates, setDecisionProvider, heuristic };
