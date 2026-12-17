import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import type { CastleEvent } from '../background/bridge';
import { I18n, TPipe } from '../i18n/i18n';
import { CastlesEmblemComponent } from './castles-art.component';
import { CastlesService } from './castles.service';
import { span } from './castles-time';

const SHOWN = 8;

@Component({
  selector: 'app-castles-conquests',
  imports: [TPipe, CastlesEmblemComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="card box">
      <h3 class="ct">{{ 'castles.feed' | t }} <span>{{ 'castles.feed.d' | t }}</span></h3>
      @for (e of events(); track e.at + '-' + e.index + '-' + e.kind) {
        <div class="row" [class.me]="e.mine" [class.alarm]="e.kind !== 'captured' && e.mine">
          <app-castles-emblem [faction]="e.faction" [size]="20" />
          <span class="name">{{ text(e) }}</span>
          <span class="when">{{ ago(e.at) }}</span>
        </div>
      } @empty {
        <p class="empty">{{ 'castles.feed.empty' | t }}</p>
      }
    </section>
  `,
  styleUrl: './castles-lists.scss',
})
export class CastlesConquestsComponent {
  private svc = inject(CastlesService);
  private i18n = inject(I18n);

  protected readonly events = computed(() => (this.svc.state()?.events ?? []).slice(0, SHOWN));

  protected text(e: CastleEvent): string {
    if (e.kind === 'lost') return this.i18n.t('castles.ev.lost', { n: e.index, f: e.faction });
    if (e.kind === 'attacked') return this.i18n.t(e.mine ? 'castles.ev.attackedMine' : 'castles.ev.attacked', { n: e.index });
    return this.i18n.t('castles.ev.captured', { n: e.index, f: e.faction });
  }

  protected ago(at: number): string {
    return this.i18n.t('castles.ago', { t: span(this.i18n, this.svc.now() - at) });
  }
}
