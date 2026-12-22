// The first-steps guide (docs/decisoes.md D40): which step comes next and what the player chose to leave for later.
// The facts come from the backend (copilot.status and list_builds); only the player's own choices are kept here, in
// localStorage, next to the other preferences of the window. Nothing leaves the computer.
import { useSyncExternalStore } from 'react';

export const STEPS = ['pob', 'ai', 'reference', 'character', 'compare'] as const;
export type StepId = (typeof STEPS)[number];
export const isStep = (v: unknown): v is StepId => (STEPS as readonly unknown[]).includes(v);

/** What is already in place, read from the backend. */
export interface Facts {
  /** PoB2 is set and answers. */
  pob: boolean;
  /** A provider is chosen and the agent is on. */
  ai: boolean;
  /** A build is marked as the reference. */
  reference: boolean;
  /** A build is marked as the player's character. */
  character: boolean;
  /** How many builds the list has, with or without a role. */
  builds: number;
}

/** What the player chose. */
export interface Saved {
  /** The guide was opened at least once. */
  seen: boolean;
  /** Steps left for later. A skipped step that gets done counts as done. */
  skipped: StepId[];
  /** "Not now" on the Overview: the next step is no longer suggested there. */
  dismissed: boolean;
}

export const EMPTY: Saved = { seen: false, skipped: [], dismissed: false };

export type StepState = 'done' | 'skipped' | 'todo';

/** The comparison needs both builds: it is done when both roles are filled. */
export function stepState(step: StepId, facts: Facts, saved: Saved): StepState {
  const done = step === 'compare' ? facts.reference && facts.character : facts[step];
  if (done) return 'done';
  return saved.skipped.includes(step) ? 'skipped' : 'todo';
}

/** The first step that is neither done nor left for later; null when nothing is pending. */
export function nextStep(facts: Facts, saved: Saved): StepId | null {
  return STEPS.find((s) => stepState(s, facts, saved) === 'todo') ?? null;
}

/** Where the guide opens: at what is missing; with nothing pending, at the comparison. */
export function openingStep(facts: Facts, saved: Saved): StepId {
  return nextStep(facts, saved) ?? 'compare';
}

/**
 * The app opens the guide by itself only on a first use: it was never opened and there is no build yet. Someone who
 * already has builds is never taken there; the Overview points at what is missing instead.
 */
export function shouldAutoOpen(facts: Facts, saved: Saved): boolean {
  return !saved.seen && facts.builds === 0;
}

/**
 * The one step the Overview suggests. Nothing once both builds are there (the comparison itself is on the Overview),
 * and nothing after "not now".
 */
export function overviewStep(facts: Facts, saved: Saved): Exclude<StepId, 'compare'> | null {
  if (saved.dismissed) return null;
  const step = nextStep(facts, saved);
  return step === 'compare' ? null : step;
}

export function countDone(facts: Facts): number {
  return STEPS.filter((s) => stepState(s, facts, EMPTY) === 'done').length;
}

// ---- the player's choices ------------------------------------------------------------------------------------------
const KEY = 'lodestar:onboarding';

export function parseSaved(raw: string | null): Saved {
  if (!raw) return EMPTY;
  try {
    const v = JSON.parse(raw) as Partial<Saved> | null;
    if (!v || typeof v !== 'object') return EMPTY;
    return { seen: v.seen === true, skipped: Array.isArray(v.skipped) ? v.skipped.filter(isStep) : [], dismissed: v.dismissed === true };
  } catch {
    return EMPTY;
  }
}

let cache: { raw: string | null; value: Saved } | null = null;
const listeners = new Set<() => void>();

function read(): Saved {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(KEY);
  } catch {
    // No storage (a locked-down profile): the guide still works, it just does not remember.
  }
  if (!cache || cache.raw !== raw) cache = { raw, value: parseSaved(raw) };
  return cache.value;
}

function write(next: Saved): void {
  const raw = JSON.stringify(next);
  try {
    localStorage.setItem(KEY, raw);
  } catch {
    // Kept for this session only.
  }
  cache = { raw, value: next };
  for (const fn of listeners) fn();
}

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};

export function useOnboarding(): Saved {
  return useSyncExternalStore(subscribe, read);
}

/** Opening the guide counts as seen and brings the Overview's suggestion back. */
export function markSeen(): void {
  const s = read();
  if (!s.seen || s.dismissed) write({ ...s, seen: true, dismissed: false });
}

export function skipStep(step: StepId): void {
  const s = read();
  if (!s.skipped.includes(step)) write({ ...s, seen: true, skipped: [...s.skipped, step] });
}

export function resumeStep(step: StepId): void {
  const s = read();
  if (s.skipped.includes(step)) write({ ...s, skipped: s.skipped.filter((x) => x !== step) });
}

export function dismissOverview(): void {
  write({ ...read(), dismissed: true });
}
