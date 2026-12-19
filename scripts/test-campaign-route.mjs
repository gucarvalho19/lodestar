// Usage: npm run test:campaign-route
// Route engine of the campaign tracker (ui/src/features/campaign/route.ts) and the tracker store that joins it to the
// timer (tracker.ts), on the real route in content/campaign. Pure TypeScript imported straight by Node 24.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const { buildCampaign, parseRewards, stepRewards, optionalInfo, bonusSteps } = await import('../ui/src/features/campaign/model.ts');
const R = await import('../ui/src/features/campaign/route.ts');
const { Tracker } = await import('../ui/src/features/campaign/tracker.ts');

const json = (name) => JSON.parse(fs.readFileSync(path.join(root, 'content/campaign', name), 'utf8'));
const DATA = { areas: json('areas.json'), guide: json('guide.json'), guideEn: json('guide.en.json'), bonuses: json('bonuses.json'), bonusesEn: json('bonuses.en.json') };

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

const c = buildCampaign(DATA, 'pt-BR');
const steps = c.steps;
const id = (state) => R.currentStep(steps, state)?.id;
const ctx = (now = 1_000_000, autoAdvance = true) => ({ campaign: c, autoAdvance, now });
const live = (areaId) => ({ areaId, initial: false });

// --- data ---
test('data: the whole route loads, every step points at a known area', () => {
  assert.equal(c.acts.join(','), '1,2,3,4,5,6');
  assert.equal(c.lastAct, 6);
  assert.ok(steps.length > 90, `${steps.length} steps`);
  for (const s of steps) {
    assert.ok(c.area(s.area), `${s.id}: area ${s.area}`);
    if (s.target) assert.ok(c.area(s.target), `${s.id}: target ${s.target}`);
  }
  assert.equal(new Set(steps.map((s) => s.id)).size, steps.length, 'unique ids');
});
test('data: English titles come from guide.en.json, Portuguese is the base', () => {
  const en = buildCampaign(DATA, 'en');
  assert.equal(c.steps[0].title, 'Derrote The Bloated Miller');
  assert.equal(en.steps[0].title, 'Defeat The Bloated Miller');
  assert.equal(en.bonuses[0].title, '+10% Cold Resistance');
  assert.match(en.bonuses[0].how, /^Defeat/);
});
test('data: act of an area, towns, endgame', () => {
  assert.equal(c.actOf('g1_1'), 1);
  assert.equal(c.actOf('g_endgame_town'), 8);
  assert.equal(c.actOf('g7_9'), 7, 'unknown area of a later act comes from the id');
  assert.equal(c.actOf('hideout_foo'), null);
  assert.equal(c.isTown('g1_town'), true);
  assert.equal(c.isTown('hideoutfelled'), true);
  assert.equal(c.isTown('g1_2'), false);
  assert.equal(c.areaName('g1_2'), 'Clearfell');
});
test('data: rewards keep gems, books and bonuses; gold and DNT are left out', () => {
  assert.deepEqual(
    parseRewards('100 Gold, Uncut Support Gem, [DNT] Thing, Book of Specialisation, Passive Respec Points').map((r) => r.label),
    ['Uncut Support Gem', 'Book of Specialisation'],
  );
  const a102 = steps.find((s) => s.id === 'a1-02');
  assert.equal(stepRewards(a102)[0].items[0].label, 'Uncut Skill Gem (Level 1)');
  const opt = optionalInfo({ text: 'Acampamento misterioso', en: 'Mysterious Camp', items: 'Uncut Skill Gem' }, 'en');
  assert.equal(opt.text, 'Mysterious Camp');
  assert.equal(opt.items.length, 1);
});
test('data: each bonus maps to a step of its act', () => {
  for (const b of c.bonuses) {
    const { stepId, doneId } = bonusSteps(c, b);
    const s = steps.find((x) => x.id === stepId);
    assert.ok(s && s.act === b.act, `${b.title} (act ${b.act}) → ${stepId}`);
    assert.ok(steps.some((x) => x.id === doneId));
  }
});

// --- route engine ---
test('route: a fresh run starts at the first step', () => {
  const s = R.createRoute(null);
  assert.equal(R.routeIndex(steps, s), 0);
  assert.equal(id(s), 'a1-01');
});
test('route: entering the step target advances one step', () => {
  let s = R.createRoute(null);
  s = R.routeArea(s, live('g1_1'), ctx());
  assert.equal(id(s), 'a1-01', 'its own area does not move it');
  s = R.routeArea(s, live('g1_town'), ctx(1_010_000));
  assert.equal(id(s), 'a1-02');
  s = R.routeArea(s, live('g1_2'), ctx(1_020_000));
  assert.equal(id(s), 'a1-05');
});
test('route: auto-advance off keeps the step', () => {
  const s = R.routeArea(R.createRoute(null), live('g1_town'), ctx(1_000_000, false));
  assert.equal(id(s), 'a1-01');
});
test('route: respawn after a death is not a move', () => {
  let s = R.createRoute({ stepId: 'a1-01' });
  s = R.routeArea(s, live('g1_1'), ctx(1_000_000));
  s = R.routeDeath(s, 1_001_000);
  s = R.routeArea(s, live('g1_town'), ctx(1_002_000));
  assert.equal(id(s), 'a1-01', 'respawned in town: the boss is not done');
  s = R.routeArea(s, live('g1_1'), ctx(1_003_000));
  s = R.routeArea(s, live('g1_town'), ctx(1_004_000));
  assert.equal(id(s), 'a1-02', 'the next town entry counts');
});
test('route: the same area again (checkpoint, reload) does nothing', () => {
  let s = R.createRoute({ stepId: 'a1-05' });
  s = R.routeArea(s, live('g1_2'), ctx(1_000_000));
  const before = id(s);
  s = R.routeArea(s, live('g1_2'), ctx(1_100_000));
  assert.equal(id(s), before);
});
test('route: a zone right after a click is ignored (grace)', () => {
  let s = R.createRoute({ stepId: 'a1-01' });
  s = R.routeArea(s, live('g1_1'), ctx(1_000_000));
  s = R.routeNext(steps, s, 2_000_000);
  assert.equal(id(s), 'a1-02');
  s = R.routeArea(s, live('g1_2'), ctx(2_000_000 + R.MANUAL_GRACE_MS - 1));
  assert.equal(id(s), 'a1-02', 'inside the grace');
  s = R.routeArea(s, live('g1_town'), ctx(2_000_000 + R.MANUAL_GRACE_MS + 10));
  s = R.routeArea(s, live('g1_2'), ctx(2_000_000 + R.MANUAL_GRACE_MS + 20));
  assert.equal(id(s), 'a1-05', 'after the grace');
});
test('route: a later act pulls the route forward; an earlier act only after login', () => {
  let s = R.createRoute({ stepId: 'a1-05' });
  s = R.routeArea(s, live('g1_2'), ctx(1_000_000));
  s = R.routeArea(s, live('g2_town'), ctx(1_010_000));
  assert.equal(R.currentStep(steps, s).act, 2);
  const inAct2 = id(s);
  s = R.routeArea(s, live('g1_town'), ctx(1_020_000));
  assert.equal(id(s), inAct2, 'waypoint back to act 1 keeps the progress');
  s = R.routeLogin(s);
  s = R.routeArea(s, live('g1_4'), ctx(1_030_000));
  assert.equal(R.currentStep(steps, s).act, 1, 'another character after the login screen');
  assert.equal(R.currentStep(steps, s).area, 'g1_4');
});
test('route: the history read (initial) can go back to where the player is', () => {
  let s = R.createRoute({ stepId: 'a3-05' });
  s = R.routeArea(s, { areaId: 'g2_town', initial: true }, ctx());
  assert.equal(R.currentStep(steps, s).act, 2);
});
test('route: skipped stages are caught up by looking ahead, towns are not', () => {
  let s = R.createRoute({ stepId: 'a1-02' });
  s = R.routeArea(s, live('g1_town'), ctx(1_000_000));
  const ahead = steps.slice(2, 2 + R.SYNC_LOOKAHEAD).find((x) => !c.isTown(x.area) && x.area !== 'g1_2');
  s = R.routeArea(s, live(ahead.area), ctx(1_010_000));
  assert.equal(id(s), ahead.id);
});
test('route: the endgame town finishes the campaign from the last act', () => {
  let s = R.createRoute({ stepId: 'a6-03' });
  s = R.routeArea(s, live('g6_5'), ctx(1_000_000));
  s = R.routeArea(s, live('g_endgame_town'), ctx(1_010_000));
  assert.equal(id(s), steps[steps.length - 1].id);
  assert.equal(s.saved.finished, true);
  s = R.routePrev(steps, s, 1_020_000);
  assert.equal(s.saved.finished, false, 'going back un-finishes');
});
test('route: the endgame town from an early act is another character: nothing moves', () => {
  let s = R.createRoute({ stepId: 'a2-03' });
  s = R.routeArea(s, live('g_endgame_town'), ctx(1_000_000));
  assert.equal(id(s), 'a2-03');
  assert.equal(s.saved.finished, false);
});
test('route: next on the last step finishes; a removed step resumes where it moved', () => {
  let s = R.createRoute({ stepId: steps[steps.length - 1].id });
  s = R.routeNext(steps, s, 1);
  assert.equal(s.saved.finished, true);
  assert.equal(id(R.createRoute({ stepId: 'a1-10' })), 'a1-11');
  assert.equal(R.currentStep(steps, R.createRoute({ stepId: 'a3-99' })).id, steps.find((x) => x.act === 3).id);
});

// --- tracker store (route + timer + HUD snapshot) ---
function makeTracker() {
  let now = 5_000_000;
  let n = 0;
  const saves = [];
  const t = new Tracker({ now: () => now, newId: () => `run-${++n}`, save: (p, immediate) => saves.push({ p, immediate }) });
  const status = {
    settings: { tracking: true, hud: { enabled: true, pos: null }, log: { file: null }, route: { autoAdvance: true }, timer: { enabled: true, autoStart: true } },
    log: { state: 'reading', file: 'C:\\x\\Client.txt', manual: false, error: null },
    env: { detection: 'fake', focused: true, running: true, afk: false },
    hud: { visible: true },
  };
  t.setStatus(status);
  t.load(DATA, null);
  return { t, saves, status, advance: (ms) => (now += ms) };
}
test('tracker: entering the first area starts the timer and the route follows the log', () => {
  const { t, saves, advance } = makeTracker();
  t.handleLog({ type: 'area', areaId: 'g1_1', areaLevel: 1, initial: false });
  assert.equal(t.view().timerStatus, 'running');
  advance(1000);
  t.tick();
  advance(1000);
  t.tick();
  assert.equal(Math.round(t.view().actSeconds), 2);
  advance(1000);
  t.handleLog({ type: 'area', areaId: 'g1_town', areaLevel: 1, initial: false });
  assert.equal(t.view().current.id, 'a1-02');
  assert.ok(saves.some((s) => s.immediate && s.p.route.stepId === 'a1-02'), 'route change saved at once');
  const snap = t.hudSnapshot();
  assert.equal(snap.act, 1);
  assert.equal(snap.areaName, 'Clearfell Encampment');
  assert.equal(snap.destination, 'Clearfell');
  assert.equal(snap.nextTitle, steps[2].title);
  assert.equal(snap.logProblem, false);
});
test('tracker: a party member death does not hold the route', () => {
  const { t, advance } = makeTracker();
  t.handleLog({ type: 'area', areaId: 'g1_1', areaLevel: 1, initial: false });
  t.handleLog({ type: 'level', level: 3, charKey: 'me', initial: false });
  assert.equal(t.getState().timer.run.owner, 'me', 'run without owner adopts the first one above level 2');
  advance(3000);
  t.handleLog({ type: 'death', charKey: 'friend', initial: false });
  t.handleLog({ type: 'area', areaId: 'g1_town', areaLevel: 1, initial: false });
  assert.equal(t.view().current.id, 'a1-02');
  t.handleLog({ type: 'death', charKey: 'me', initial: false });
  t.handleLog({ type: 'area', areaId: 'g1_2', areaLevel: 2, initial: false });
  assert.equal(t.view().current.id, 'a1-02', 'own death: the next area is the respawn');
  assert.equal(t.getState().timer.run.deaths, 1);
});
test('tracker: HUD commands move the route and pause the timer; progress round-trips', () => {
  const { t } = makeTracker();
  t.command({ type: 'next' });
  t.command({ type: 'next' });
  assert.equal(t.view().current.id, steps[2].id);
  t.command({ type: 'pause' });
  assert.equal(t.view().timerStatus, 'running', 'pause on an idle timer starts it');
  t.command({ type: 'pause' });
  assert.equal(t.view().reason, 'manual');
  const p = t.progress();
  const t2 = new Tracker({ now: () => 0, newId: () => 'x', save: () => {} });
  t2.load(DATA, JSON.parse(JSON.stringify(p)));
  assert.equal(t2.view().current.id, steps[2].id);
  assert.equal(t2.getState().timer.manualPause, true);
});
test('tracker: a missing log shows on the HUD; events never carry names', () => {
  const { t, status } = makeTracker();
  t.setStatus({ ...status, log: { ...status.log, state: 'not-found' } });
  assert.equal(t.hudSnapshot().logProblem, true);
  assert.doesNotMatch(JSON.stringify(t.progress()), /Client\.txt/);
});

console.log(`${checked - errors}/${checked} verificações do motor da rota passaram.`);
process.exit(errors ? 1 : 0);
