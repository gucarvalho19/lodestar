import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { GuideTextComponent, RewardLineComponent } from '../ui/guide-text.component';
import type { HudSnapshot } from '../background/models';
import { HudBonusComponent } from './hud-bonus.component';
import { hudKindIcon, hudTitleParts } from './hud-text';

export type HudCommand = 'prev' | 'next' | 'openRoute' | 'close';

@Component({
  selector: 'app-hud-bar',
  imports: [TPipe, IconComponent, GuideTextComponent, RewardLineComponent, HudBonusComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './hud-bar.component.html',
  styleUrl: './hud-bar.component.scss',
})
export class HudBarComponent {
  readonly snap = input.required<HudSnapshot>();
  readonly cmd = output<HudCommand>();

  protected readonly titleParts = hudTitleParts;
  protected readonly kindIcon = hudKindIcon;
}
