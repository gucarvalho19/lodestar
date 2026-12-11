import { ChangeDetectionStrategy, Component, Input, inject } from '@angular/core';
import { IconComponent } from '../ui/icon.component';
import { GuideIconsService } from './guide-icons.service';
import { type GuideBlock } from './guide-types';
import { GuidesState } from './guides.state';

@Component({
  selector: 'app-guide-flow',
  host: { style: 'display: contents' },
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './guide-flow.component.html',
  styleUrl: './guide-flow.component.scss',
})
export class GuideFlowComponent {
  protected icons = inject(GuideIconsService);
  protected readonly state = inject(GuidesState);
  @Input({ required: true }) b!: Extract<GuideBlock, { t: 'flow' }>;
}
