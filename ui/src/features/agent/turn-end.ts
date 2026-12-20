// The end of a live turn. The answer to `copilot.send` (an IPC invoke) and the turn's last event (`done` or `error`,
// sent on the `copilot:event` channel) travel separately, and the invoke can be handled first. The panel stops
// streaming when the invoke settles, so a `done` that came after it used to be dropped and a complete answer showed
// as "stopped midway". The session now waits a short time for that event before it stops streaming; a turn whose
// end never comes (main process gone, window reloaded) stops after the wait and keeps the mark.
import type { EventData } from '@ipc/copilot';

/** How long a settled send waits for the turn's last event. Seen in the app: 0 ms after the invoke. */
export const TURN_END_GRACE_MS = 2000;

export const isTurnEnd = (event: Pick<EventData, 'type'>): boolean => event.type === 'done' || event.type === 'error';

export interface TurnEndWaiter {
  /** The turn's last event arrived. */
  mark(): void;
  /** Resolves true when the last event arrived (now or within `ms`), false when the wait ran out. */
  wait(ms?: number): Promise<boolean>;
}

export function turnEndWaiter(): TurnEndWaiter {
  let seen = false;
  let wake = () => {};
  const arrived = new Promise<void>((resolve) => (wake = resolve));
  return {
    mark() {
      seen = true;
      wake();
    },
    async wait(ms = TURN_END_GRACE_MS) {
      if (seen) return true;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<boolean>((resolve) => (timer = setTimeout(() => resolve(false), ms)));
      const ok = await Promise.race([arrived.then(() => true), late]);
      clearTimeout(timer);
      return ok;
    },
  };
}
