// Campaign timer: time per act and total. Counts while the game is open; stops on manual pause, AFK, game closed or
// campaign end. Pure functions (no React, no setInterval), tested by scripts/test-campaign-timer.mjs.
// Ported from the Guia do Exilado (renderer/src/web/leveling/timer.service.ts and timer-reset.ts, MIT), removed in
// f66481b (D26). Records, the performance chart and the CSV export stayed out.
import { CAMPAIGN_ACTS, ENDGAME_ACT } from './model.ts';

export interface TimerRun {
  id: string;
  startedAt: string;
  /** Seconds per act, acts 1..CAMPAIGN_ACTS. */
  acts: number[];
  finished: boolean;
  /** Opaque key of the character that owns the run (ipc/campaign.ts); never the name. */
  owner?: string;
  deaths?: number;
  lastAct?: number;
}

export interface TimerState {
  run: TimerRun | null;
  currentAct: number;
  manualPause: boolean;
  /** Only while the app runs: last time the first area was entered coming from outside Act 1. */
  firstAreaAt: number;
  lastArea: string;
}

export type PauseReason = '' | 'off' | 'manual' | 'nogame' | 'afk';
export type TimerStatus = 'idle' | 'running' | 'paused' | 'finished';

/** Increments are capped: time the PC was asleep or frozen is not added, a clock set back adds nothing. */
export const MAX_TICK_S = 2;
const FIRST_AREA = 'g1_1';

export function createTimer(saved?: { run?: TimerRun | null; currentAct?: number; manualPause?: boolean } | null): TimerState {
  const run = saved?.run && Array.isArray(saved.run.acts) ? { ...saved.run, acts: normalizeActs(saved.run.acts) } : null;
  const act = Number(saved?.currentAct);
  return {
    run,
    currentAct: Number.isInteger(act) && act >= 1 && act <= CAMPAIGN_ACTS ? act : 1,
    manualPause: saved?.manualPause === true,
    firstAreaAt: 0,
    lastArea: '',
  };
}

function normalizeActs(acts: unknown[]): number[] {
  return Array.from({ length: CAMPAIGN_ACTS }, (_, i) => {
    const v = Number(acts[i]);
    return Number.isFinite(v) && v > 0 ? v : 0;
  });
}

export function formatSeconds(total: number): string {
  const s = Math.max(0, Math.floor(total));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const mm = String(m).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

export interface PauseInput {
  enabled: boolean;
  manualPause: boolean;
  /** From the main process (ipc/campaign.ts CampaignEnv). */
  env: { detection: 'win32' | 'fake' | 'none'; running: boolean | null; afk: boolean } | null;
}

/** Why the timer is not counting now, or ''. Alt-tab, hideout and the login screen still count. */
export function pauseReason({ enabled, manualPause, env }: PauseInput): PauseReason {
  if (!enabled) return 'off';
  if (manualPause) return 'manual';
  // Game closed: only counts while the game runs (when the detection works at all).
  if (env && env.detection !== 'none' && env.running === false) return 'nogame';
  if (env?.afk) return 'afk';
  return '';
}

export function timerStatus(t: TimerState, reason: PauseReason): TimerStatus {
  if (!t.run) return 'idle';
  if (t.run.finished) return 'finished';
  return reason ? 'paused' : 'running';
}

export function totalSeconds(t: TimerState): number {
  return (t.run?.acts ?? []).reduce((a, b) => a + b, 0);
}

export function actSeconds(t: TimerState, lastAct: number): number {
  const r = t.run;
  if (!r) return 0;
  return (r.finished ? r.acts[(r.lastAct ?? lastAct) - 1] : r.acts[t.currentAct - 1]) ?? 0;
}

export function tick(t: TimerState, deltaSeconds: number, reason: PauseReason): TimerState {
  const r = t.run;
  if (!r || r.finished || reason) return t;
  const delta = Math.max(0, Math.min(MAX_TICK_S, deltaSeconds));
  if (!delta) return t;
  const acts = [...r.acts];
  acts[t.currentAct - 1] = (acts[t.currentAct - 1] ?? 0) + delta;
  return { ...t, run: { ...r, acts } };
}

export interface StartInput {
  id: string;
  now: number;
  /** Act of the area the player is in (1 when unknown). */
  act: number;
  lastAct: number;
  owner?: string;
}

/** Starts a run, or resumes a paused one. */
export function start(t: TimerState, i: StartInput): TimerState {
  if (t.run && !t.run.finished) return { ...t, manualPause: false };
  return {
    ...t,
    run: { id: i.id, startedAt: new Date(i.now).toISOString(), acts: Array(CAMPAIGN_ACTS).fill(0), finished: false, owner: i.owner },
    currentAct: Math.min(i.lastAct, Math.max(1, i.act)),
    manualPause: false,
  };
}

export function togglePause(t: TimerState, i: StartInput): TimerState {
  if (!t.run || t.run.finished) return start(t, i);
  return { ...t, manualPause: !t.manualPause };
}

export function resetTimer(t: TimerState): TimerState {
  return { ...t, run: null, currentAct: 1, manualPause: false };
}

function finish(t: TimerState, lastAct: number): TimerState {
  if (!t.run) return t;
  // A run started before new acts got a route may have gone further than the last act it was made with.
  return { ...t, run: { ...t.run, finished: true, lastAct: Math.max(t.run.lastAct ?? lastAct, t.currentAct) } };
}

export interface AreaInput {
  areaId: string;
  actOf: (id: string) => number | null;
  lastAct: number;
  enabled: boolean;
  autoStart: boolean;
  now: number;
  newId: () => string;
  owner?: string;
}

/** A zone entered live (never the history read). */
export function timerArea(t0: TimerState, i: AreaInput): TimerState {
  let t = t0;
  // Coming back to the first area from Act 1 (town, death) is the same character; arriving from elsewhere is a fresh start.
  if (i.areaId === FIRST_AREA && i.actOf(t.lastArea) !== 1 && !/hideout/i.test(t.lastArea)) t = { ...t, firstAreaAt: i.now };
  t = { ...t, lastArea: i.areaId };
  if (i.enabled && i.autoStart && i.areaId === FIRST_AREA && (!t.run || t.run.finished)) {
    return start(t, { id: i.newId(), now: i.now, act: 1, lastAct: i.lastAct, owner: i.owner });
  }
  const r = t.run;
  if (!r || r.finished) return t;
  const act = i.actOf(i.areaId);
  if (!act) return t;
  if (act >= ENDGAME_ACT || act > i.lastAct) {
    // Past the last act: campaign over (only for a run that got there, not another character).
    return t.currentAct >= i.lastAct ? finish(t, i.lastAct) : t;
  }
  // One act at a time: a bigger jump is most likely another character.
  return act === t.currentAct + 1 ? { ...t, currentAct: act } : t;
}

export function timerDeath(t: TimerState): TimerState {
  if (!t.run || t.run.finished) return t;
  return { ...t, run: { ...t.run, deaths: (t.run.deaths ?? 0) + 1 } };
}

// --- a level-up may mean a new character ----------------------------------------------------------

const YOUNG_RUN_MS = 20 * 60_000;
const YOUNG_RUN_S = 1200;
// The first area entered this long after the run began belongs to another character.
const REENTRY_MS = 60_000;
// Level 2 comes in the first minutes; reaching it again after this much play is a recreated character.
export const LEVEL2_LATE_S = 600;
const MAX_SEED_S = 600;

export interface RestartInput {
  owner: string | undefined;
  character: string;
  level: number;
  inFirstAct: boolean;
  startedAtMs: number;
  nowMs: number;
  totalSeconds: number;
  currentAct: number;
  firstAreaAt: number;
}

export type RestartDecision = 'restart' | 'adopt' | 'keep';

export function restartDecision(i: RestartInput): RestartDecision {
  const young = i.nowMs - i.startedAtMs < YOUNG_RUN_MS && i.totalSeconds < YOUNG_RUN_S;
  const restartedArea = i.firstAreaAt > i.startedAtMs + REENTRY_MS;
  if (i.owner === i.character) {
    const late = i.totalSeconds >= LEVEL2_LATE_S;
    return i.level <= 2 && i.inFirstAct && (!young || restartedArea || late || i.currentAct > 1) ? 'restart' : 'keep';
  }
  if (!i.owner && i.level > 2) return 'adopt';
  if (i.level > 2 || !i.inFirstAct) return 'keep';
  return young && !restartedArea ? 'adopt' : 'restart';
}

/** Time already played by the new character, counted only from a first-area entry made after the old run began. */
export function seedSeconds(firstAreaAt: number, startedAtMs: number, nowMs: number): number {
  return firstAreaAt > startedAtMs ? Math.min(MAX_SEED_S, Math.max(0, (nowMs - firstAreaAt) / 1000)) : 0;
}

export interface LevelInput {
  charKey: string;
  level: number;
  /** Act of the area the player is in (null outside the campaign). */
  areaAct: number | null;
  lastAct: number;
  now: number;
  newId: () => string;
}

/** A live level-up: a new character restarts the run, the owner levelling in a later act confirms a jump. */
export function timerLevel(t: TimerState, i: LevelInput): TimerState {
  const r = t.run;
  if (!r || r.finished || !i.charKey) return t;
  const decision = restartDecision({
    owner: r.owner,
    character: i.charKey,
    level: i.level,
    // A party member at level 2 while you are in another act does not count as a new character.
    inFirstAct: (i.areaAct ?? 1) <= 1,
    startedAtMs: new Date(r.startedAt).getTime(),
    nowMs: i.now,
    totalSeconds: totalSeconds(t),
    currentAct: t.currentAct,
    firstAreaAt: t.firstAreaAt,
  });
  if (decision === 'restart') {
    const acts: number[] = Array(CAMPAIGN_ACTS).fill(0);
    acts[0] = seedSeconds(t.firstAreaAt, new Date(r.startedAt).getTime(), i.now);
    return { ...t, run: { id: i.newId(), startedAt: new Date(i.now).toISOString(), acts, finished: false, owner: i.charKey }, currentAct: 1, manualPause: false };
  }
  if (decision === 'adopt') return { ...t, run: { ...r, owner: i.charKey } };
  if (r.owner !== i.charKey) return t;
  // The owner levelling up in a later act confirms a jump that timerArea does not accept on its own (app closed a while).
  const act = i.areaAct ?? 0;
  return act <= i.lastAct && act > t.currentAct ? { ...t, currentAct: act } : t;
}
