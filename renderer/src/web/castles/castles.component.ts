import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, viewChild } from '@angular/core';
import { TPipe } from '../i18n/i18n';
import { CastlesConquestsComponent } from './castles-conquests.component';
import { CastlesFactionsComponent } from './castles-factions.component';
import { CastlesGuideComponent } from './castles-guide.component';
import { CastlesHeroComponent } from './castles-hero.component';
import { CastlesMapComponent } from './castles-map.component';
import { CastlesMineComponent } from './castles-mine.component';
import { CastlesRankingComponent } from './castles-ranking.component';
import { CastlesService } from './castles.service';

// Castles tab (Conquerors of Wraeclast). Browser test: #/castelos?demo=1.
@Component({
  selector: 'app-castles',
  imports: [TPipe, CastlesHeroComponent, CastlesFactionsComponent, CastlesMineComponent, CastlesRankingComponent, CastlesConquestsComponent, CastlesMapComponent, CastlesGuideComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './castles.component.html',
  styleUrl: './castles.component.scss',
})
export class CastlesComponent {
  protected readonly svc = inject(CastlesService);
  private readonly map = viewChild(CastlesMapComponent);
  protected readonly guide = viewChild(CastlesGuideComponent);

  protected readonly view = computed(() => {
    const s = this.svc.state();
    if (!s) return 'loading';
    if (s.status === 'no-war') return 'no-war';
    if (s.castles.length) return 'data';
    return s.status === 'error' ? 'error' : 'loading';
  });

  constructor() {
    this.svc.init();
    this.svc.watch(true);
    inject(DestroyRef).onDestroy(() => {
      this.svc.watch(false);
      // A pick from the last visit should not move the map when the tab opens again.
      this.svc.picked.set(null);
    });
  }

  protected show(index: number): void {
    this.map()?.focus(index);
  }
}
