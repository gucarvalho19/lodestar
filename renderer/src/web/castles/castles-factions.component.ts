import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { TPipe } from '../i18n/i18n';
import { CastlesService } from './castles.service';

@Component({
  selector: 'app-castles-factions',
  imports: [TPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './castles-factions.component.html',
  styleUrl: './castles-factions.component.scss',
})
export class CastlesFactionsComponent {
  protected readonly svc = inject(CastlesService);
}
