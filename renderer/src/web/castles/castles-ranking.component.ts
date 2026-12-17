import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { I18n, TPipe } from '../i18n/i18n';
import { CastlesEmblemComponent } from './castles-art.component';
import { IconComponent } from '../ui/icon.component';
import { CastlesService } from './castles.service';

@Component({
  selector: 'app-castles-ranking',
  imports: [TPipe, CastlesEmblemComponent, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="card box">
      <h3 class="ct">{{ 'castles.lords' | t }} <span>{{ 'castles.lords.d' | t }}</span></h3>
      @for (l of svc.lords(); track l.account; let i = $index) {
        <button
          type="button"
          class="row pick"
          [class.me]="l.mine"
          [class.on]="svc.picked() === l.account"
          [attr.aria-pressed]="svc.picked() === l.account"
          [title]="'castles.lords.pickHint' | t"
          (click)="svc.togglePick(l.account)"
        >
          <span class="pos" [attr.data-pos]="i + 1">{{ i + 1 }}</span>
          <app-castles-emblem [faction]="l.faction" [size]="20" />
          <span class="name">{{ l.account }}</span>
          <span class="r">{{ (l.castles === 1 ? 'castles.lords.one' : 'castles.lords.n') | t: { n: l.castles, c: num(l.commanders) } }}</span>
          <app-icon class="see" name="map" [size]="15" />
        </button>
      } @empty {
        <p class="empty">{{ 'castles.lords.empty' | t }}</p>
      }
    </section>
  `,
  styleUrl: './castles-lists.scss',
})
export class CastlesRankingComponent {
  protected readonly svc = inject(CastlesService);
  private i18n = inject(I18n);

  protected num(n: number): string {
    return n.toLocaleString(this.i18n.locale());
  }
}
