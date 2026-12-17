import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { APP_SCALE_DEFAULT, ConfigService } from '../background/config.service';
import { IconComponent } from '../ui/icon.component';
import { SelectComponent, type SelectOption } from '../ui/select.component';
import { TPipe } from '../i18n/i18n';
import { SettingsState } from './settings.state';

@Component({
  selector: 'app-settings-appearance',
  imports: [TPipe, IconComponent, SelectComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display: contents' },
  templateUrl: './settings-appearance.component.html',
  styleUrl: './settings-sections.scss',
})
export class SettingsAppearanceComponent {
  protected readonly state = inject(SettingsState);
  protected readonly cfg = inject(ConfigService);

  protected readonly appScaleDefault = APP_SCALE_DEFAULT;
  protected readonly appScale = computed(() => this.cfg.config().ui.appScale ?? APP_SCALE_DEFAULT);
  protected readonly langOptions: SelectOption[] = [
    { value: 'pt-BR', label: 'Português (Brasil)' },
    { value: 'en', label: 'English' },
  ];
}
