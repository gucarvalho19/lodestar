import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { I18n, TPipe } from '../i18n/i18n';
import { ACT_ROMAN } from './campaign-acts';
import { CampaignState } from './campaign.state';
import { GuideEngine } from './guide-engine.service';
import { TimerService } from './timer.service';

@Component({
  selector: 'app-campaign-strip',
  host: { style: 'display: contents' },
  imports: [TPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './campaign-strip.component.html',
  styleUrl: './campaign-strip.component.scss',
})
export class CampaignStripComponent {
  protected guide = inject(GuideEngine);
  protected i18n = inject(I18n);
  protected timer = inject(TimerService);
  protected readonly state = inject(CampaignState);

  protected readonly strip = computed(() => {
    const all = this.guide.steps();
    const behind = this.state.stepsDone();
    return this.guide.acts().map((act) => {
      const steps = all.filter((s) => s.act === act);
      const done = steps.filter((s) => all.indexOf(s) < behind).length;
      return { act, pct: steps.length ? (done / steps.length) * 100 : 0, current: this.guide.currentAct() === act };
    });
  });

  protected short(act: number): string {
    return ACT_ROMAN[act - 1] ?? String(act);
  }
}
