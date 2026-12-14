import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ConfigService } from '../background/config.service';
import { TPipe } from '../i18n/i18n';
import { SETTINGS_PANEL_STYLES } from '../ui/settings-panel.styles';

@Component({
  selector: 'app-campaign-settings',
  imports: [TPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: SETTINGS_PANEL_STYLES,
  template: `
    <div class="panel">
      <h3 class="set-group">{{ 'settings.guide' | t }}</h3>
      <label class="set-row">
        <div class="set-label">
          <span class="t">{{ 'settings.showOptionals' | t }}</span>
          <span class="d">{{ 'fs.showOptionals.d' | t }}</span>
        </div>
        <div class="set-ctrl"><input type="checkbox" class="toggle" [checked]="c().guide.showOptionals" (change)="bool('guide', 'showOptionals', $event)" /></div>
      </label>
      <label class="set-row">
        <div class="set-label">
          <span class="t">{{ 'settings.autoAdvance' | t }}</span>
          <span class="d">{{ 'fs.autoAdvance.d' | t }}</span>
        </div>
        <div class="set-ctrl"><input type="checkbox" class="toggle" [checked]="c().guide.autoAdvance" (change)="bool('guide', 'autoAdvance', $event)" /></div>
      </label>

      <h3 class="set-group gap">{{ 'settings.timer' | t }}</h3>
      <label class="set-row">
        <div class="set-label">
          <span class="t">{{ 'settings.timerEnabled' | t }}</span>
        </div>
        <div class="set-ctrl"><input type="checkbox" class="toggle" [checked]="c().timer.enabled" (change)="bool('timer', 'enabled', $event)" /></div>
      </label>
      <label class="set-row">
        <div class="set-label">
          <span class="t">{{ 'settings.autoStart' | t }}</span>
          <span class="d">{{ 'fs.autoStart.d' | t }}</span>
        </div>
        <div class="set-ctrl"><input type="checkbox" class="toggle" [checked]="c().timer.autoStart" (change)="bool('timer', 'autoStart', $event)" /></div>
      </label>
      <p class="set-note">{{ 'settings.timerRules' | t }}</p>
    </div>
  `,
})
export class CampaignSettingsComponent {
  protected cfg = inject(ConfigService);

  protected c() {
    return this.cfg.config();
  }

  protected bool(section: 'guide' | 'timer', key: string, ev: Event): void {
    this.cfg.patch(section, { [key]: (ev.target as HTMLInputElement).checked } as never);
  }
}
