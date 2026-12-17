import { Injectable, computed, inject, signal } from '@angular/core';
import { bridge, type CastlesState } from '../background/bridge';
import { ConfigService } from '../background/config.service';
import { factionScores, lords, myCastles } from './castles-data';

const TICK_MS = 20_000;

@Injectable({ providedIn: 'root' })
export class CastlesService {
  private cfg = inject(ConfigService);
  private started = false;

  readonly state = signal<CastlesState | null>(null);
  // The nav button waits for the first good answer and hides again when the league has no war.
  private readonly seenOk = signal(false);
  readonly available = computed(() => this.seenOk() && this.state()?.status !== 'no-war');
  readonly busy = signal(false);
  // The last button action failed (league change refused, no answer): the hero shows a short line.
  readonly failed = signal(false);
  // Ticks so "3 min ago" texts stay current.
  readonly now = signal(Date.now());

  readonly account = computed(() => this.cfg.config().castles?.account || this.state()?.account || '');
  readonly castles = computed(() => this.state()?.castles ?? []);
  readonly scores = computed(() => {
    const s = this.state();
    return s ? factionScores(s) : [];
  });
  readonly mine = computed(() => myCastles(this.castles(), this.account()));
  readonly lords = computed(() => lords(this.castles(), this.account()));
  // Lord picked in the ranking: the map lights their castles. Clicking the same name again clears it.
  readonly picked = signal<string | null>(null);

  togglePick(account: string): void {
    this.picked.update((cur) => (cur === account ? null : account));
  }

  private tabOpen = false;

  init(): void {
    if (this.started) return;
    this.started = true;
    setInterval(() => this.now.set(Date.now()), TICK_MS);
    bridge.castles.onState((s) => this.set(s));
    // A window hidden in the tray keeps the tab mounted; it must not keep the site busy.
    document.addEventListener('visibilitychange', () => this.sendWatch());
    void bridge.castles.state().then((s) => this.set(s));
  }

  private set(s: CastlesState): void {
    this.state.set(s);
    if (s.status === 'ok') this.seenOk.set(true);
  }

  watch(on: boolean): void {
    this.tabOpen = on;
    this.sendWatch();
  }

  private sendWatch(): void {
    bridge.castles.watch(this.tabOpen && !document.hidden);
  }

  async refresh(): Promise<void> {
    await this.run(() => bridge.castles.refresh());
  }

  async setLeague(league: string): Promise<void> {
    await this.run(() => bridge.castles.setLeague(league));
  }

  setAccount(account: string): void {
    this.cfg.patch('castles', { account: account.trim() });
  }

  private async run(fn: () => Promise<CastlesState>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    try {
      this.set(await fn());
      this.failed.set(false);
    } catch {
      this.failed.set(true);
    } finally {
      this.busy.set(false);
    }
  }
}
