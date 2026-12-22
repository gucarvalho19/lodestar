import { useSyncExternalStore } from 'react';
import type { ImportResult } from './types';

// The last Build Planner import of this session (D39): what went in, what was left out and what was supposed. Kept
// outside the import panel because the overview swaps its layout (and unmounts the panel) once the first build exists.
// The report opens right after the import and folds into one line once read (D40): when the player folds it, or the
// next time the Overview is opened. It stays there, folded, until the player closes it. Nothing is saved: it is the
// answer of `import_build`.
interface ReportState {
  result: ImportResult;
  open: boolean;
  /** The visit of the Overview (router location key) that showed the report open. */
  shownAt: string | null;
}
let last: ReportState | null = null;
const listeners = new Set<() => void>();
const emit = () => {
  for (const fn of listeners) fn();
};

export function setImportReport(result: ImportResult | null): void {
  // An import with no report of its own (a PoB2 code, a link) keeps the last one, folded: bringing the character right
  // after the guide must not erase what the guide's file left out. `null` closes it.
  if (result?.planner) last = { result, open: true, shownAt: null };
  else if (result && last) last = { ...last, open: false };
  else last = null;
  emit();
}

export function setImportReportOpen(open: boolean): void {
  if (!last || last.open === open) return;
  last = { ...last, open };
  emit();
}

/**
 * Called when the Overview opens, with the key of that visit: the first visit after the import shows the report open,
 * a later one finds it already read and folds it.
 */
export function visitImportReport(visit: string): void {
  if (!last) return;
  if (last.shownAt === null) last = { ...last, shownAt: visit };
  else if (last.shownAt !== visit && last.open) last = { ...last, open: false };
  else return;
  emit();
}

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};

/** The report as it stands now (what the hook below reads). */
export function importReport(): { result: ImportResult; open: boolean } | null {
  return last;
}

export function useImportReport(): { result: ImportResult; open: boolean } | null {
  return useSyncExternalStore(subscribe, importReport);
}
