import { useSyncExternalStore } from 'react';
import type { ImportResult } from './types';

// The last Build Planner import of this session (D39): what went in, what was left out and what was supposed. Kept
// outside the import panel because the overview swaps its layout (and unmounts the panel) once the first build exists;
// the report stays on the overview until the player closes it. Nothing is saved: it is the answer of `import_build`.
let last: ImportResult | null = null;
const listeners = new Set<() => void>();

export function setImportReport(result: ImportResult | null): void {
  last = result?.planner ? result : null;
  for (const fn of listeners) fn();
}

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};

export function useImportReport(): ImportResult | null {
  return useSyncExternalStore(subscribe, () => last);
}
