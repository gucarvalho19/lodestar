import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { SUPPORT_URL } from '../background/channel.service';
import { IconComponent } from '../ui/icon.component';
import { TPipe } from '../i18n/i18n';
import { SettingsState } from './settings.state';

@Component({
  selector: 'app-settings-support',
  imports: [TPipe, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display: contents' },
  templateUrl: './settings-support.component.html',
  styleUrl: './settings-sections.scss',
})
export class SettingsSupportComponent {
  protected readonly state = inject(SettingsState);

  protected donate(): void {
    this.state.openUrl(SUPPORT_URL);
  }
}
