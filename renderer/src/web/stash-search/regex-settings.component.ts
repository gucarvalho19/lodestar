import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ConfigService } from '../background/config.service';
import { TPipe } from '../i18n/i18n';
import type { AppConfig } from '../background/models';
import { IconComponent } from '../ui/icon.component';
import { SETTINGS_PANEL_STYLES } from '../ui/settings-panel.styles';

@Component({
  selector: 'app-regex-settings',
  imports: [TPipe, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: SETTINGS_PANEL_STYLES,
  template: `
    <div class="panel">
      <h3 class="set-group grp-head">
        <span class="grp-title"><app-icon name="search" [size]="15" /> {{ 'settings.quick' | t }}</span>
        @if (key()) {
          <span class="key-badge">{{ key() }}</span>
        }
      </h3>
      <p class="set-intro">{{ 'fs.quick.d' | t }}</p>
      <label class="set-row">
        <div class="set-label">
          <span class="t">{{ 'settings.quickFavs' | t }}</span>
          <span class="d">{{ 'fs.quickFavs.d' | t }}</span>
        </div>
        <div class="set-ctrl"><input type="checkbox" class="toggle" [checked]="q().onlyFavorites" (change)="bool('onlyFavorites', $event)" /></div>
      </label>
      <label class="set-row">
        <div class="set-label">
          <span class="t">{{ 'settings.quickClose' | t }}</span>
          <span class="d">{{ 'settings.quickClose.d' | t }}</span>
        </div>
        <div class="set-ctrl"><input type="checkbox" class="toggle" [checked]="q().closeAfter" (change)="bool('closeAfter', $event)" /></div>
      </label>
      <label class="set-row">
        <div class="set-label">
          <span class="t">{{ 'settings.quickRemember' | t }}</span>
          <span class="d">{{ 'settings.quickRemember.d' | t }}</span>
        </div>
        <div class="set-ctrl"><input type="checkbox" class="toggle" [checked]="q().remember" (change)="bool('remember', $event)" /></div>
      </label>
    </div>
  `,
})
export class RegexSettingsComponent {
  private cfg = inject(ConfigService);

  protected q() {
    return this.cfg.config().regex.quick;
  }

  protected key(): string {
    return this.cfg.config().hotkeys.regexMenu || '';
  }

  protected bool(key: 'onlyFavorites' | 'closeAfter' | 'remember', ev: Event): void {
    const quick: AppConfig['regex']['quick'] = { ...this.q(), [key]: (ev.target as HTMLInputElement).checked };
    this.cfg.patch('regex', { quick });
  }
}
