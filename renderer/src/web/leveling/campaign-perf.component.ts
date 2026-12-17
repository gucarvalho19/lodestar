import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { bridge } from '../background/bridge';
import { DataService } from '../background/data.service';
import { LogWatcherService } from '../background/log-watcher.service';
import { I18n, TPipe } from '../i18n/i18n';
import { ClickOutsideDirective } from '../ui/click-outside.directive';
import { IconComponent } from '../ui/icon.component';
import { CampaignPerfChartComponent } from './campaign-perf-chart.component';
import { CampaignState } from './campaign.state';
import { GuideEngine } from './guide-engine.service';
import { RewardsService } from './rewards.service';
import { campaignJson, campaignJsonName, campaignMarkdown, type CampaignExport } from './progress-export';
import { TimerService, formatSeconds } from './timer.service';

@Component({
  selector: 'app-campaign-perf',
  host: { style: 'display: contents' },
  imports: [TPipe, IconComponent, CampaignPerfChartComponent, ClickOutsideDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './campaign-perf.component.html',
  styleUrls: ['./campaign-shared.scss', './campaign-perf.component.scss'],
})
export class CampaignPerfComponent {
  protected guide = inject(GuideEngine);
  protected i18n = inject(I18n);
  protected timer = inject(TimerService);
  protected readonly state = inject(CampaignState);
  private data = inject(DataService);
  private log = inject(LogWatcherService);
  private rewards = inject(RewardsService);

  protected readonly exportOpen = signal(false);

  protected readonly pct = computed(() => {
    const n = this.guide.steps().length;
    return n ? ((this.guide.index() + 1) / n) * 100 : 0;
  });

  protected goToAct(act: number): void {
    this.guide.goToAct(act);
    this.state.showCurrentAct();
    this.state.view.set('progress');
  }

  protected readonly bestTotal = computed(() => formatSeconds((this.state.best()?.acts ?? []).reduce((a, b) => a + b, 0)));

  protected readonly overallDiff = computed(() => {
    const best = this.state.best();
    const run = this.timer.run();
    if (!best || !run) return null;
    const rows = this.state.perfActs().filter((a) => a.comparable);
    if (!rows.length) return null;
    const d = rows.reduce((n, a) => n + (a.secs - a.rec), 0);
    return { text: this.state.signed(d), neg: d < 0, pos: d > 0 };
  });

  protected resetTimer(): void {
    if (confirm(this.i18n.t('timer.resetConfirm'))) this.timer.reset();
  }

  protected async exportCsv(): Promise<void> {
    this.exportOpen.set(false);
    const file = await this.timer.exportCsv().catch(() => null);
    if (file === null) return; // the warning below the buttons explains it
    this.flash(this.i18n.t('timer.saved', { file }));
  }

  private flashTimer = 0;

  private flash(text: string): void {
    this.state.toast.set(text);
    clearTimeout(this.flashTimer);
    this.flashTimer = window.setTimeout(() => this.state.toast.set(''), 3500);
  }

  private snapshot(): CampaignExport {
    const run = this.timer.run();
    const all = this.data.allSteps();
    const cur = this.guide.current();
    const curPos = cur ? all.findIndex((s) => s.id === cur.id) : -1;
    const finished = this.guide.finished();
    return {
      exportedAt: new Date().toISOString(),
      character: run?.character || this.log.character(),
      className: this.log.className(),
      level: this.log.level(),
      area: this.state.areaName(this.log.areaId() ?? undefined),
      finished: !!run?.finished || finished,
      totalSecs: this.timer.totalSeconds(),
      totalTime: this.timer.totalLabel(),
      deaths: run?.deaths ?? 0,
      stepsDone: this.state.stepsDone(),
      stepsTotal: this.guide.steps().length,
      acts: this.state.perfActs().map((a) => ({ ...a, label: this.i18n.actLabel(a.act) })),
      bonuses: this.data.bonuses().map((b) => {
        const pos = all.findIndex((s) => s.id === this.rewards.stepsOfBonus(b).doneId);
        return { act: b.act, title: b.title, where: this.data.localize(b.where), done: pos >= 0 && (pos < curPos || finished) };
      }),
    };
  }

  protected async copySummary(): Promise<void> {
    this.exportOpen.set(false);
    const ok = await bridge.clipboard.write(campaignMarkdown(this.snapshot(), (k, p) => this.i18n.t(k, p))).catch(() => false);
    this.flash(this.i18n.t(ok ? 'timer.summaryCopied' : 'regex.copyFail'));
  }

  protected async exportJson(): Promise<void> {
    this.exportOpen.set(false);
    const d = this.snapshot();
    const file = await bridge.files.saveExport(campaignJsonName(d.character, d.exportedAt), campaignJson(d)).catch(() => null);
    this.flash(file === null ? this.i18n.t('timer.jsonError') : this.i18n.t('timer.saved', { file }));
  }

  protected openFolder(): void {
    void bridge.files.openExports();
  }
}
