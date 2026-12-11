import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { I18n, TPipe } from '../i18n/i18n';
import { CampaignState } from './campaign.state';

@Component({
  selector: 'app-campaign-perf-chart',
  host: { style: 'display: contents' },
  imports: [TPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './campaign-perf-chart.component.html',
  styleUrl: './campaign-perf-chart.component.scss',
})
export class CampaignPerfChartComponent {
  protected i18n = inject(I18n);
  protected readonly state = inject(CampaignState);
}
