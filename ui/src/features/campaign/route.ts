// Route engine: which step of the campaign the player is on, moved by the zones read from the Client.txt and by the
// player's own clicks. Pure functions over plain objects (no React, no timers), tested by scripts/test-campaign-route.mjs.
// Ported from the Guia do Exilado (renderer/src/web/leveling/guide-engine.service.ts, MIT), removed in f66481b (D27).
import { CAMPAIGN_ACTS, ENDGAME_ACT, type Campaign, type FlatStep } from './model.ts';

/** A click moves the route; the zone the click was about may still arrive from the log: ignored for this long. */
export const MANUAL_GRACE_MS = 2000;
/** "Respawn at checkpoint" after a death regenerates an area: not a move along the route. */
export const RESPAWN_WINDOW_MS = 5 * 60 * 1000;
/** Skipped stages: how far ahead a zone may pull the route. */
export const SYNC_LOOKAHEAD = 8;
/** Steps removed from the guide, mapped to where a saved run resumes (1.0: Una is summoned in The Grim Tangle). */
const REMOVED_STEPS: Record<string, string> = { 'a1-10': 'a1-11' };

/** Saved between sessions. */
export interface RouteSaved {
  stepId: string | null;
  finished: boolean;
}

/** Only while the app runs. */
export interface RouteRuntime {
  /** Backwards only on app open or after the login screen (another character may be at another point). */
  allowBackward: boolean;
  respawnPending: number;
  lastAreaId: string | null;
  lastManual: number;
}

export interface RouteState {
  saved: RouteSaved;
  rt: RouteRuntime;
}

export function createRoute(saved?: Partial<RouteSaved> | null): RouteState {
  const id = typeof saved?.stepId === 'string' ? saved.stepId : null;
  return {
    saved: { stepId: (id && REMOVED_STEPS[id]) || id, finished: saved?.finished === true },
    rt: { allowBackward: true, respawnPending: 0, lastAreaId: null, lastManual: 0 },
  };
}

/** Index of the current step; a step that no longer exists resumes at the start of its act, not of the campaign. */
export function routeIndex(steps: FlatStep[], state: RouteState): number {
  if (!steps.length) return -1;
  const id = state.saved.stepId;
  if (!id) return 0;
  const i = steps.findIndex((s) => s.id === id);
  if (i >= 0) return i;
  const act = Number(/^a(\d+)-/.exec(id)?.[1]);
  return Math.max(0, steps.findIndex((s) => s.act === act));
}

export function currentStep(steps: FlatStep[], state: RouteState): FlatStep | null {
  return steps[routeIndex(steps, state)] ?? null;
}

function setIndex(steps: FlatStep[], state: RouteState, i: number, manual: boolean, now: number): RouteState {
  const step = steps[i];
  if (!step) return state;
  const cur = currentStep(steps, state);
  return {
    saved: { stepId: step.id, finished: step.id !== cur?.id ? false : state.saved.finished },
    rt: { ...state.rt, lastManual: manual ? now : state.rt.lastManual },
  };
}

const withFinished = (state: RouteState, finished: boolean): RouteState => (state.saved.finished === finished ? state : { ...state, saved: { ...state.saved, finished } });

// --- the player's clicks ------------------------------------------------------------------------

/** Next step; on the last one it finishes the campaign. */
export function routeNext(steps: FlatStep[], state: RouteState, now: number): RouteState {
  const i = routeIndex(steps, state);
  if (i < 0) return state;
  if (i < steps.length - 1) return setIndex(steps, state, i + 1, true, now);
  return withFinished(state, true);
}

export function routePrev(steps: FlatStep[], state: RouteState, now: number): RouteState {
  const i = routeIndex(steps, state);
  if (state.saved.finished && i === steps.length - 1) return withFinished({ ...state, rt: { ...state.rt, lastManual: now } }, false);
  return i > 0 ? setIndex(steps, state, i - 1, true, now) : state;
}

export function routeGoTo(steps: FlatStep[], state: RouteState, id: string, now: number): RouteState {
  const i = steps.findIndex((s) => s.id === id);
  return i >= 0 ? setIndex(steps, state, i, true, now) : state;
}

export function routeReset(steps: FlatStep[], state: RouteState, now: number): RouteState {
  return withFinished(setIndex(steps, state, 0, true, now), false);
}

// --- what the log says ----------------------------------------------------------------------------

/** Back at character selection: the next character may be at another point of the campaign. */
export function routeLogin(state: RouteState): RouteState {
  return { ...state, rt: { ...state.rt, allowBackward: true, respawnPending: 0, lastAreaId: null } };
}

/** The player's character died: the next area is the respawn. */
export function routeDeath(state: RouteState, now: number): RouteState {
  return { ...state, rt: { ...state.rt, respawnPending: now } };
}

export interface AreaContext {
  campaign: Campaign;
  autoAdvance: boolean;
  now: number;
}

/** A zone was entered (`initial`: the last zone found when the log was opened, not a live move). */
export function routeArea(state0: RouteState, ev: { areaId: string; initial: boolean }, ctx: AreaContext): RouteState {
  const { campaign: c, now } = ctx;
  const steps = c.steps;
  const { areaId, initial } = ev;
  const prevArea = state0.rt.lastAreaId;
  let state: RouteState = { ...state0, rt: { ...state0.rt, lastAreaId: areaId } };

  // Respawn after death (up to 5 min later): does not count as entering the destination.
  if (!initial && state.rt.respawnPending && now - state.rt.respawnPending < RESPAWN_WINDOW_MS) {
    return { ...state, rt: { ...state.rt, respawnPending: 0 } };
  }
  state = { ...state, rt: { ...state.rt, respawnPending: 0 } };
  const backward = state.rt.allowBackward || initial;
  // Kept through the hideout (no act) right after login: the first campaign area decides.
  if (c.actOf(areaId)) state = { ...state, rt: { ...state.rt, allowBackward: false } };
  // Same area again (Respawn at checkpoint, reload): the player did not go anywhere.
  if (!initial && prevArea === areaId) return state;
  if (!ctx.autoAdvance) return state;
  if (!initial && now - state.rt.lastManual < MANUAL_GRACE_MS) return state;
  const index = routeIndex(steps, state);
  const cur = steps[index];
  if (!cur) return state;
  const isLast = index === steps.length - 1;
  const last = steps[steps.length - 1]!;

  // At the last step's destination or past its act (endgame town): campaign over.
  const reached = c.actOf(areaId);
  if (isLast && (cur.target === areaId || (!!reached && reached > cur.act))) return withFinished(state, true);
  // Endgame town with the route in its last act: the rest was done without it. In an earlier act it is likely another
  // character, so nothing moves.
  if (reached && reached >= ENDGAME_ACT && cur.act === last.act) return withFinished(setIndex(steps, state, steps.length - 1, false, now), true);

  if (!initial && cur.target && cur.target === areaId) return setIndex(steps, state, index + 1, false, now);

  // Another act: forward always; backwards only on app open or after login, so a waypoint back to an earlier act does
  // not undo progress.
  const act = reached;
  if (act && act <= CAMPAIGN_ACTS && act !== cur.act && (act > cur.act || backward)) {
    let k = steps.findIndex((s) => s.act === act && s.area === areaId);
    if (k < 0) k = steps.findIndex((s) => s.act === act);
    return k >= 0 ? setIndex(steps, state, k, false, now) : state;
  }
  // Another character in the same act: if the area is unrelated to the current step, goes to its step.
  if (act && act === cur.act && backward && !c.isTown(areaId) && cur.area !== areaId && cur.target !== areaId) {
    const k = steps.findIndex((s) => s.act === act && s.area === areaId);
    if (k >= 0) return setIndex(steps, state, k, false, now);
  }
  if (initial) return state;

  // Skipped stages: look ahead for a step in this area (towns are ignored, the player returns to them all the time).
  if (c.isTown(areaId) || cur.area === areaId) return state;
  for (let k = index + 1; k < Math.min(steps.length, index + 1 + SYNC_LOOKAHEAD); k++) {
    if (steps[k]!.area === areaId) return setIndex(steps, state, k, false, now);
  }
  return state;
}
