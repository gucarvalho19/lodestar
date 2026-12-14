// The main process checks when the game gets the focus back and says so only when the answer changes.
import { Injectable, signal } from '@angular/core';
import { bridge } from '../background/bridge';

@Injectable({ providedIn: 'root' })
export class LootfilterNoticeService {
  private readonly available = signal(false);
  readonly updateAvailable = this.available.asReadonly();
  private started = false;

  init(): void {
    if (this.started) return;
    this.started = true;
    bridge.lootfilter.onUpdate((s) => this.available.set(!!s?.updateAvailable));
    void bridge.lootfilter
      .status()
      .then((s) => this.set(!('error' in s) && s.updateAvailable))
      .catch(() => undefined);
  }

  set(updateAvailable: boolean): void {
    this.available.set(updateAvailable);
  }
}
