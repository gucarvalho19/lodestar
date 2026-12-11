import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { I18n, TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { MapsProfileBarComponent } from './maps-profile-bar.component';
import { MapsState } from './maps.state';

@Component({
  selector: 'app-maps-danger-list',
  host: { style: 'display: contents' },
  imports: [TPipe, IconComponent, MapsProfileBarComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './maps-danger-list.component.html',
  styleUrls: ['./shared.scss', './maps-danger-list.component.scss'],
})
export class MapsDangerListComponent {
  private i18n = inject(I18n);
  protected readonly state = inject(MapsState);

  protected readonly dangerList = computed(() =>
    this.state.all()
      .filter((m) => !m.prop && m.skulls > 0)
      .sort((a, b) => b.skulls - a.skulls || a.label.localeCompare(b.label, this.i18n.locale())),
  );
}
