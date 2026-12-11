import { Injectable, inject, signal } from '@angular/core';
import type { FollowErrorCode } from '../../background/bridge';
import { FollowService } from './follow.service';

const REFRESH_GAP_MS = 30000;

// Shared by the import field and the Library's "Follow this build": one import at a time, its state survives switching tabs.
@Injectable({ providedIn: 'root' })
export class FollowImportStore {
  private readonly follow = inject(FollowService);
  readonly busy = signal(false);
  readonly error = signal<FollowErrorCode | null>(null);
  readonly refreshing = signal(false);
  // Result of the last Update click: 'done' = newer build, 'same' = nothing changed on the site.
  readonly refreshed = signal<'done' | 'same' | null>(null);
  // The main process also refuses a second click inside the gap; this only greys the button.
  readonly cooling = signal(false);

  async run(input: string): Promise<boolean> {
    if (this.busy()) return false;
    this.busy.set(true);
    this.error.set(null);
    this.refreshed.set(null);
    try {
      const r = await this.follow.importBuild(input);
      if (!r.ok && r.code !== 'cancelled') this.error.set(r.code);
      return r.ok;
    } catch {
      this.error.set('network');
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  async refresh(): Promise<void> {
    if (this.busy() || this.cooling()) return;
    this.busy.set(true);
    this.refreshing.set(true);
    this.error.set(null);
    this.refreshed.set(null);
    try {
      const r = await this.follow.refresh();
      // A click refused because another import was running did not reach the site: no wait for it.
      if (r.ok || r.code !== 'cancelled') this.coolDown();
      if (r.ok) this.refreshed.set(r.data.changed ? 'done' : 'same');
      else if (r.code !== 'cancelled') this.error.set(r.code);
    } catch {
      this.coolDown();
      this.error.set('network');
    } finally {
      this.busy.set(false);
      this.refreshing.set(false);
    }
  }

  private coolDown(): void {
    this.cooling.set(true);
    setTimeout(() => this.cooling.set(false), REFRESH_GAP_MS);
  }

  clearError(): void {
    this.error.set(null);
    this.refreshed.set(null);
  }
}
