// Usage: npm run test:campaign-timer
// Campaign timer (ui/src/features/campaign/timer.ts): counting, pauses, acts, end of the campaign and a new character.
import assert from 'node:assert/strict';

const T = await import('../ui/src/features/campaign/timer.ts');

let checked = 0;
let errors = 0;
const test = (name, fn) => {
  checked++;
  try {
    fn();
  } catch (err) {
    errors++;
    console.error(`FALHOU: ${name}\n  ${err.stack?.split('\n').slice(0, 3).join('\n  ')}`);
  }
};

const actOf = (id) => {
  if (id === 'g_endgame_town') return 8;
  const m = /^g(\d)_/.exec(id || '');
  return m ? Number(m[1]) : null;
};
let n = 0;
const area = (t, areaId, now, extra = {}) => T.timerArea(t, { areaId, actOf, lastAct: 6, enabled: true, autoStart: true, now, newId: () => `run-${++n}`, ...extra });
const env = (o = {}) => ({ detection: 'win32', running: true, afk: false, ...o });
const T0 = Date.UTC(2026, 11, 17, 12, 0, 0);

test('format: mm:ss and h:mm:ss', () => {
  assert.equal(T.formatSeconds(0), '00:00');
  assert.equal(T.formatSeconds(65.9), '01:05');
  assert.equal(T.formatSeconds(3600 + 62), '1:01:02');
  assert.equal(T.formatSeconds(-5), '00:00');
});
test('pause reasons, in order', () => {
  assert.equal(T.pauseReason({ enabled: false, manualPause: true, env: env() }), 'off');
  assert.equal(T.pauseReason({ enabled: true, manualPause: true, env: env({ running: false }) }), 'manual');
  assert.equal(T.pauseReason({ enabled: true, manualPause: false, env: env({ running: false }) }), 'nogame');
  assert.equal(T.pauseReason({ enabled: true, manualPause: false, env: env({ afk: true }) }), 'afk');
  assert.equal(T.pauseReason({ enabled: true, manualPause: false, env: env() }), '');
  assert.equal(T.pauseReason({ enabled: true, manualPause: false, env: env({ detection: 'none', running: null }) }), '', 'without detection the game is never "closed"');
  assert.equal(T.pauseReason({ enabled: true, manualPause: false, env: null }), '');
});
test('the first area starts a run; ticks count in the current act only while not paused', () => {
  let t = T.createTimer(null);
  assert.equal(T.timerStatus(t, ''), 'idle');
  t = area(t, 'g1_1', T0);
  assert.equal(T.timerStatus(t, ''), 'running');
  t = T.tick(t, 1, '');
  t = T.tick(t, 1, 'afk');
  t = T.tick(t, 1, '');
  assert.equal(T.actSeconds(t, 6), 2);
  assert.equal(T.timerStatus(t, 'afk'), 'paused');
});
test('a tick after sleep adds at most 2 s; a clock set back adds nothing', () => {
  let t = area(T.createTimer(null), 'g1_1', T0);
  t = T.tick(t, 3600, '');
  assert.equal(T.totalSeconds(t), T.MAX_TICK_S);
  t = T.tick(t, -50, '');
  assert.equal(T.totalSeconds(t), T.MAX_TICK_S);
});
test('acts advance one at a time; a jump of two is ignored', () => {
  let t = area(T.createTimer(null), 'g1_1', T0);
  t = area(t, 'g3_town', T0 + 1000);
  assert.equal(t.currentAct, 1, 'jumped two acts: probably another character');
  t = area(t, 'g2_town', T0 + 2000);
  assert.equal(t.currentAct, 2);
  t = T.tick(t, 1.5, '');
  assert.deepEqual(t.run.acts.slice(0, 2), [0, 1.5]);
  t = area(t, 'g1_town', T0 + 3000);
  assert.equal(t.currentAct, 2, 'going back does not move the act');
});
test('the endgame town finishes a run that reached the last act, not an earlier one', () => {
  let t = { ...area(T.createTimer(null), 'g1_1', T0), currentAct: 3 };
  t = area(t, 'g_endgame_town', T0 + 1000);
  assert.equal(t.run.finished, false);
  t = { ...t, currentAct: 6 };
  t = area(t, 'g_endgame_town', T0 + 2000);
  assert.equal(t.run.finished, true);
  assert.equal(t.run.lastAct, 6);
  assert.equal(T.timerStatus(t, ''), 'finished');
  const before = T.totalSeconds(t);
  assert.equal(T.totalSeconds(T.tick(t, 1, '')), before, 'a finished run does not count');
});
test('manual pause and resume; toggling an idle timer starts it; reset', () => {
  const start = { id: 'r1', now: T0, act: 2, lastAct: 6 };
  let t = T.togglePause(T.createTimer(null), start);
  assert.equal(t.currentAct, 2);
  assert.equal(t.manualPause, false);
  t = T.togglePause(t, start);
  assert.equal(t.manualPause, true);
  t = T.togglePause(t, start);
  assert.equal(t.manualPause, false);
  t = T.resetTimer(t);
  assert.equal(t.run, null);
});
test('auto-start off: the first area does not start a run', () => {
  const t = area(T.createTimer(null), 'g1_1', T0, { autoStart: false });
  assert.equal(t.run, null);
});
test('saved state is normalized (bad acts, bad current act)', () => {
  const t = T.createTimer({ run: { id: 'x', startedAt: new Date(T0).toISOString(), acts: [5, 'a', -3], finished: false }, currentAct: 99 });
  assert.deepEqual(t.run.acts, [5, 0, 0, 0, 0, 0]);
  assert.equal(t.currentAct, 1);
});
test('new character: restart, adopt or keep', () => {
  const base = { owner: 'a', character: 'a', level: 2, inFirstAct: true, startedAtMs: T0, nowMs: T0 + 60_000, totalSeconds: 60, currentAct: 1, firstAreaAt: 0 };
  assert.equal(T.restartDecision(base), 'keep', 'own level 2 early in the run');
  assert.equal(T.restartDecision({ ...base, totalSeconds: T.LEVEL2_LATE_S }), 'restart', 'level 2 again after 10 min: recreated');
  assert.equal(T.restartDecision({ ...base, character: 'b' }), 'adopt', 'young run, another name at level 2: swap the owner');
  assert.equal(T.restartDecision({ ...base, character: 'b', nowMs: T0 + 30 * 60_000, totalSeconds: 1500 }), 'restart');
  assert.equal(T.restartDecision({ ...base, character: 'b', level: 7 }), 'keep', 'party member leveling');
  assert.equal(T.restartDecision({ ...base, owner: undefined, character: 'b', level: 7 }), 'adopt');
  assert.equal(T.seedSeconds(T0 + 100_000, T0, T0 + 160_000), 60);
  assert.equal(T.seedSeconds(0, T0, T0 + 160_000), 0);
});
test('level-up of a new character restarts the run with the time it already played', () => {
  let t = area(T.createTimer(null), 'g1_1', T0, { owner: 'old' });
  t = { ...t, run: { ...t.run, acts: [2000, 0, 0, 0, 0, 0] }, currentAct: 1 };
  t = area(t, 'g2_town', T0 + 1000);
  t = area(t, 'g1_1', T0 + 3_000_000);
  const next = T.timerLevel(t, { charKey: 'new', level: 2, areaAct: 1, lastAct: 6, now: T0 + 3_030_000, newId: () => 'fresh' });
  assert.equal(next.run.id, 'fresh');
  assert.equal(next.run.owner, 'new');
  assert.equal(next.currentAct, 1);
  assert.equal(next.run.acts[0], 30);
});
test('the owner leveling in a later act confirms a jump', () => {
  let t = area(T.createTimer(null), 'g1_1', T0, { owner: 'me' });
  t = T.timerLevel(t, { charKey: 'me', level: 20, areaAct: 3, lastAct: 6, now: T0 + 10_000, newId: () => 'x' });
  assert.equal(t.currentAct, 3);
});

console.log(`${checked - errors}/${checked} verificações do cronômetro passaram.`);
process.exit(errors ? 1 : 0);
