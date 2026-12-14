import { Injectable } from '@angular/core';
import { bridge } from '../background/bridge';
import type { PersistedState } from '../background/models';

const EMPTY: PersistedState = {
  guide: { stepId: null },
  timer: { run: null, currentAct: 1, manualPause: false },
  history: [],
};

@Injectable({ providedIn: 'root' })
export class PersistedStateService {
  private data: PersistedState = structuredClone(EMPTY);
  private saveTimer: ReturnType<typeof setTimeout> | null = null;

  async load(): Promise<PersistedState> {
    const s = await bridge.state.get();
    this.data = {
      guide: { ...EMPTY.guide, ...(s?.guide ?? {}) },
      timer: { ...EMPTY.timer, ...(s?.timer ?? {}) },
      history: s?.history ?? [],
    };
    // Only after the saved state is in memory: closing earlier must not overwrite it with the empty one.
    addEventListener('beforeunload', () => void bridge.state.set(this.data));
    return this.data;
  }

  get(): PersistedState {
    return this.data;
  }

  update(fn: (s: PersistedState) => void, immediate = false): void {
    fn(this.data);
    if (immediate) {
      if (this.saveTimer) clearTimeout(this.saveTimer);
      this.saveTimer = null;
      void bridge.state.set(this.data);
      return;
    }
    // Groups writes: at most one every ~5 s while the timer runs.
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      void bridge.state.set(this.data);
    }, 5000);
  }
}
