import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import type { LootfilterTier } from '../background/bridge';
import { I18n, TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { SelectComponent } from '../ui/select.component';
import { lookOf, sizeClass, tierId } from './lootfilter-text';
import { LootfilterState } from './lootfilter.state';

@Component({
  selector: 'app-lootfilter-search',
  imports: [TPipe, IconComponent, SelectComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="hits">
      @for (h of state.shownHits(); track h.base + '|' + tierId(h.tier)) {
        <div class="hit">
          <span class="name">
            @if (state.icons.get(h.base); as pic) {
              <img [src]="pic" alt="" />
            }
            {{ state.displayName(h.base) }}
          </span>
          <span [class]="'preview ' + size(h.tier)" [style]="look(h.tier)">{{ state.tierLabel(h.tier.type, h.tier.tier) }}</span>
          <span class="where">
            @if (!h.tier.enabled) {
              <span class="note">{{ 'lf.off' | t }}</span>
            } @else if (h.tier.visibility === 'Hide') {
              <span class="note">{{ 'lf.hiddenTag' | t }}</span>
            }
          </span>
          <span class="acts">
            @if (h.tier.editable) {
              @if (state.moveOptions(h.tier); as opts) {
                @if (opts.length) {
                  <app-select class="move" [options]="opts" [sort]="false" [placeholder]="moveLabel()" [label]="moveLabel()" [disabled]="state.busy()" (valueChange)="state.moveBase(h.tier, h.base, $event)" />
                }
              }
              <button class="ic" (click)="state.removeBase(h.tier, h.base)" [disabled]="state.busy()" [title]="'lf.removeTip' | t" [attr.aria-label]="'lf.remove' | t">
                <app-icon name="trash" [size]="15" />
              </button>
            } @else {
              <span class="note" [title]="'lf.locked' | t"><app-icon name="shield" [size]="14" /> {{ 'lf.lockedShort' | t }}</span>
            }
          </span>
        </div>
      } @empty {
        <p class="muted">{{ 'lf.searchEmpty' | t }}</p>
      }
    </div>
    @if (state.hitsCapped()) {
      <p class="muted capped">{{ 'lf.searchCapped' | t: { n: state.shownHits().length } }}</p>
    }
  `,
  styleUrls: ['./shared.scss'],
  styles: `
    .hits {
      display: flex;
      flex-direction: column;
      border: 1px solid var(--line);
      border-radius: var(--radius);
      background: var(--panel);
    }
    .hits > .muted {
      padding: var(--space-lg);
    }
    .hit {
      display: grid;
      grid-template-columns: minmax(10rem, 1fr) minmax(0, 1.4fr) auto auto;
      align-items: center;
      gap: var(--space-md);
      padding: var(--space-sm) var(--space-md);
      border-top: 1px solid var(--line);
      &:first-child {
        border-top: 0;
      }
      &:hover {
        background: rgba(255, 255, 255, 0.02);
      }
      .preview {
        justify-self: start;
      }
    }
    .name {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      color: var(--text);
      font-size: var(--fs-md);
      img {
        width: 24px;
        height: 24px;
        object-fit: contain;
      }
    }
    .acts {
      display: inline-flex;
      align-items: center;
      gap: var(--space-sm);
    }
    .move {
      min-width: 12rem;
    }
    .capped {
      margin-top: var(--space-sm);
    }
  `,
})
export class LootfilterSearchComponent {
  private i18n = inject(I18n);
  protected readonly state = inject(LootfilterState);
  protected readonly tierId = tierId;
  protected readonly look = (t: LootfilterTier) => lookOf(t.style);
  protected readonly size = (t: LootfilterTier) => sizeClass(t.style);

  protected moveLabel(): string {
    return this.i18n.t('lf.moveTo');
  }
}
