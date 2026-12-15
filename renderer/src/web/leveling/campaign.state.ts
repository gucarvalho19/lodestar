import { Injectable, computed, inject, signal } from '@angular/core';
import { DataService } from '../background/data.service';
import type { FlatStep } from '../background/models';
import { GuideEngine } from './guide-engine.service';
import { RewardsService } from './rewards.service';
import { TIMER_ACTS, TimerService, formatSeconds } from './timer.service';

export type View = 'progress' | 'rewards' | 'perf';

@Injectable()
export class CampaignState {
  private guide = inject(GuideEngine);
  private data = inject(DataService);
  private rewards = inject(RewardsService);
  private timer = inject(TimerService);

  readonly view = signal<View>((/[?&]tab=(rewards|perf)/.exec(location.hash)?.[1] as View) ?? 'progress');
  readonly legend = signal(false);
  readonly toast = signal('');

  readonly viewAct = signal(1);

  // Falls back to the SVG scene.
  readonly artMissing = signal<ReadonlySet<string>>(new Set());

  areaName(id?: string): string {
    return this.data.areaName(id);
  }

  rewardList(s: FlatStep) {
    return this.rewards.forStep(s);
  }

  // The current step only counts once the campaign is finished.
  readonly stepsDone = computed(() => this.guide.index() + (this.guide.finished() ? 1 : 0));

  isTown(s: FlatStep): boolean {
    return s.kind === 'town' || /town/i.test(s.area ?? '');
  }

  // The list may show another act, and its effect only reacts when the current act changes.
  showCurrentAct(): void {
    this.viewAct.set(this.guide.currentAct());
  }

  readonly perfActs = computed(() => {
    const all = this.guide.steps();
    const behind = this.stepsDone();
    const run = this.timer.run();
    const best = this.best();
    return this.guide.acts().map((act) => {
      const steps = all.filter((s) => s.act === act);
      const done = steps.filter((s) => all.indexOf(s) < behind).length;
      const secs = act <= TIMER_ACTS ? (run?.acts[act - 1] ?? 0) : 0;
      const rec = act <= TIMER_ACTS ? (best?.acts[act - 1] ?? 0) : 0;
      // The live act only counts once over or already slower than the record (earlier it would always look ahead).
      const live = !!run && !run.finished && act === this.timer.currentAct();
      const comparable = secs > 0 && rec > 0 && (!live || secs > rec);
      return {
        act,
        total: steps.length,
        done,
        pct: steps.length ? (done / steps.length) * 100 : 0,
        current: this.guide.currentAct() === act,
        secs,
        time: secs > 0 ? formatSeconds(secs) : '—',
        rec,
        recTime: rec > 0 ? formatSeconds(rec) : '—',
        comparable,
        diff: comparable ? this.signed(secs - rec) : '—',
        diffNeg: comparable && secs < rec,
        diffPos: comparable && secs > rec,
      };
    });
  });

  // Only runs with the same last act are comparable.
  readonly best = computed(() => {
    const last = this.timer.lastAct();
    const same = this.timer.history().filter((r) => r.finished && (r.lastAct ?? last) === last);
    // A run started mid-campaign has 0 in the first acts and would always look fastest.
    const full = same.filter((r) => r.acts.slice(0, last).every((s) => s > 0));
    const done = full.length ? full : same;
    if (!done.length) return null;
    return done.reduce((a, b) => (a.acts.reduce((x, y) => x + y, 0) <= b.acts.reduce((x, y) => x + y, 0) ? a : b));
  });

  readonly bars = computed(() => {
    const rows = this.perfActs().filter((a) => a.secs > 0 || a.rec > 0);
    const max = Math.max(1, ...rows.flatMap((a) => [a.secs, a.rec]));
    return rows.map((a) => ({ act: a.act, cur: (a.secs / max) * 100, rec: (a.rec / max) * 100 }));
  });

  signed(sec: number): string {
    return (sec < 0 ? '−' : '+') + formatSeconds(Math.abs(sec));
  }
}
