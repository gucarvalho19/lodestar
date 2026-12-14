import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { I18n, TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { describeIntent } from './lootfilter-text';
import { LootfilterState } from './lootfilter.state';

interface ChangeRow {
  index: number;
  text: string;
  reason: string;
}

@Component({
  selector: 'app-lootfilter-changes',
  imports: [TPipe, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="changes">
      @for (c of rows(); track c.index) {
        <div class="chg" [class.bad]="!!c.reason">
          <span class="txt">
            {{ c.text }}
            @if (c.reason) {
              <small class="why">{{ 'lf.why.' + c.reason | t }}</small>
            }
          </span>
          <button class="btn small ghost" (click)="state.undo(c.index)" [disabled]="state.busy()">
            <app-icon name="reset" [size]="14" /> {{ 'lf.undo' | t }}
          </button>
        </div>
      } @empty {
        <p class="muted">{{ 'lf.noChanges' | t }}</p>
      }
    </div>
    @if (rows().length) {
      <div class="foot">
        <button class="btn small danger" (click)="state.resetAll()" [disabled]="state.busy()">{{ 'lf.resetAll' | t }}</button>
      </div>
    }
  `,
  styleUrls: ['./shared.scss'],
  styles: `
    .changes {
      display: flex;
      flex-direction: column;
      border: 1px solid var(--line);
      border-radius: var(--radius);
      background: var(--panel);
    }
    .changes > .muted {
      padding: var(--space-lg);
    }
    .chg {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto;
      align-items: center;
      gap: var(--space-md);
      padding: var(--space-sm) var(--space-md);
      border-top: 1px solid var(--line);
      color: var(--text);
      font-size: var(--fs-md);
      &:first-child {
        border-top: 0;
      }
      &.bad {
        border-left: 3px solid var(--warn);
      }
    }
    .txt {
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .why {
      color: var(--warn);
      font-size: var(--fs-sm);
    }
    .foot {
      display: flex;
      justify-content: flex-end;
      margin-top: var(--space-md);
    }
  `,
})
export class LootfilterChangesComponent {
  private i18n = inject(I18n);
  protected readonly state = inject(LootfilterState);

  protected readonly rows = computed<ChangeRow[]>(() => {
    const unresolved = this.state.unresolved();
    return (this.state.view()?.intents ?? []).map((intent, index) => {
      const d = describeIntent(intent);
      const tier = this.state.tierLabel(intent.target.type, intent.target.tier);
      const from = d.params['from'] ? this.state.tierLabel(intent.target.type, d.params['from']) : '';
      const base = d.params['base'] ? this.state.displayName(d.params['base']) : '';
      return { index, text: this.i18n.t(d.key, { ...d.params, base, tier, from }), reason: unresolved.get(index) ?? '' };
    });
  });
}
