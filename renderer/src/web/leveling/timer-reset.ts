// Decides when a level-up means a new character, so the campaign run starts over. Pure: tested by `npm run test:timer`.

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
  // Last time the first area was entered coming from outside Act 1 (0 = unknown).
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

// Time already played by the new character, counted only from a first-area entry made after the old run began.
export function seedSeconds(firstAreaAt: number, startedAtMs: number, nowMs: number): number {
  return firstAreaAt > startedAtMs ? Math.min(MAX_SEED_S, Math.max(0, (nowMs - firstAreaAt) / 1000)) : 0;
}
