import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { MapsCatalogComponent } from './maps-catalog.component';
import { MapsDangerListComponent } from './maps-danger-list.component';
import { MapsWantListComponent } from './maps-want-list.component';
import { MapsState } from './maps.state';

@Component({
  selector: 'app-maps-criteria',
  host: { style: 'display: contents' },
  imports: [TPipe, IconComponent, MapsDangerListComponent, MapsWantListComponent, MapsCatalogComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './maps-criteria.component.html',
  styleUrls: ['./shared.scss', './maps-criteria.component.scss'],
})
export class MapsCriteriaComponent {
  protected readonly state = inject(MapsState);
}
