import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { Router } from '@angular/router';
import { I18n, TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { SETTINGS_PANEL_STYLES } from '../ui/settings-panel.styles';
import { MapInfoService } from './map-info.service';

@Component({
  selector: 'app-maps-settings',
  host: { style: 'display: contents' },
  imports: [TPipe, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './maps-settings.component.html',
  styles: SETTINGS_PANEL_STYLES,
})
export class MapsSettingsComponent {
  protected maps = inject(MapInfoService);
  private i18n = inject(I18n);
  private router = inject(Router);

  protected reset(): void {
    if (confirm(this.i18n.t('map.resetConfirm'))) this.maps.resetAll();
  }

  protected manage(): void {
    void this.router.navigate(['/regex'], { queryParams: { type: 'maps' } });
  }
}
