import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DataService } from '../background/data.service';
import { I18n, TPipe } from '../i18n/i18n';
import { SelectComponent, SelectOption } from '../ui/select.component';
import { IconComponent } from '../ui/icon.component';

interface Trade {
  id: string;
  at: number;
  kind: 'buy' | 'sell';
  what: string;
  qty: number;
  currency: string;
}

const KEY = 'gde.trades.v1';
const CURRENCIES = ['Divine', 'Exalted', 'Chaos', 'Mirror'];

function uid(): string {
  return Math.random().toString(36).slice(2, 10);
}

// Does not read the screen or touch the game or the trade site.
@Component({
  selector: 'app-trades',
  imports: [TPipe, FormsModule, IconComponent, SelectComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="cols">
      <section class="card ratio">
        <h2>{{ 'trades.ratio' | t }}</h2>
        <p class="muted">{{ 'trades.ratioHint' | t }}</p>
        <div class="rgrid">
        <div class="pair">
          <label>{{ 'trades.give' | t }}<input type="number" min="0" [ngModel]="give()" (ngModelChange)="give.set(+$event || 0)" /></label>
          <span class="arrow">→</span>
          <label>{{ 'trades.get' | t }}<input type="number" min="0" [ngModel]="get()" (ngModelChange)="get.set(+$event || 0)" /></label>
        </div>
        <div class="out">
          <div><b>{{ perOne() }}</b><span>{{ 'trades.perOne' | t }}</span></div>
          <div><b>{{ inverse() }}</b><span>{{ 'trades.inverse' | t }}</span></div>
        </div>
        <div class="pair">
          <label>{{ 'trades.marketGive' | t }}<input type="number" min="0" [ngModel]="mGive()" (ngModelChange)="mGive.set(+$event || 0)" /></label>
          <span class="arrow">→</span>
          <label>{{ 'trades.marketGet' | t }}<input type="number" min="0" [ngModel]="mGet()" (ngModelChange)="mGet.set(+$event || 0)" /></label>
        </div>
        @if (diff() !== null) {
          <p class="diff" [class.good]="diff()! >= 0" [class.bad]="diff()! < 0">
            {{ diff()! >= 0 ? ('trades.better' | t) : ('trades.worse' | t) }} {{ abs(diff()!) }}%
          </p>
        }
        </div>
      </section>

      <section class="card">
        <header class="l-head">
          <h2>{{ 'trades.log' | t }}</h2>
          @if (trades().length) {
            <button class="link" (click)="clear()">{{ 'trades.clear' | t }}</button>
          }
        </header>
        <div class="form">
          <app-select [options]="kindOptions()" [value]="kind()" (valueChange)="kind.set($any($event))" [sort]="false" />
          <input class="what" type="text" maxlength="60" [placeholder]="'trades.what' | t" [ngModel]="what()" (ngModelChange)="what.set($event)" (keydown.enter)="add()" />
          <input class="qty" type="number" min="0" step="any" [ngModel]="qty()" (ngModelChange)="qty.set(+$event || 0)" />
          <app-select [options]="currencyOptions()" [value]="currency()" (valueChange)="currency.set($any($event))" />
          <button class="btn small primary" (click)="add()"><app-icon name="plus" [size]="16" /> {{ 'trades.add' | t }}</button>
        </div>

        @if (balance().length) {
          <div class="balance">
            <span class="muted">{{ 'trades.balance' | t }}</span>
            @for (b of balance(); track b.c) {
              <b [class.good]="b.v >= 0" [class.bad]="b.v < 0">{{ b.v > 0 ? '+' : '' }}{{ b.v }} {{ b.c }}</b>
            }
          </div>
        }

        @for (t of trades(); track t.id) {
          <div class="trade" [class.sell]="t.kind === 'sell'">
            <span class="muted">{{ date(t.at) }}</span>
            <span class="k">{{ (t.kind === 'sell' ? 'trades.sold' : 'trades.bought') | t }}</span>
            <span class="w">{{ t.what || '—' }}</span>
            <b>{{ t.qty }} {{ t.currency }}</b>
            <button class="ic" (click)="remove(t.id)" [title]="'tools.remove' | t"><app-icon name="trash" [size]="16" /></button>
          </div>
        } @empty {
          <p class="muted pad">{{ 'trades.empty' | t }}</p>
        }
      </section>
    </div>
  `,
  styles: `
    :host {
      display: block;
    }
    .cols {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      gap: 12px;
      align-items: start;
    }
    .rgrid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
      gap: 12px 20px;
      align-items: end;
      .diff {
        grid-column: 1 / -1;
      }
    }
    .card {
      padding: 12px 16px;
      border: 1px solid var(--line);
      border-radius: 14px;
      background: #15110d;
      display: flex;
      flex-direction: column;
      gap: 12px;
      h2 {
        margin: 0;
        font-family: var(--font-body);
        font-size: var(--fs-lg);
        font-weight: 600;
        color: #f4ebde;
      }
      p {
        margin: 0;
      }
    }
    .muted {
      color: var(--muted);
      &.pad {
        padding: 10px 4px;
      }
    }
    .l-head {
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    .pair {
      display: flex;
      align-items: flex-end;
      gap: 10px;
      label {
        display: flex;
        flex-direction: column;
        gap: 4px;
        flex: 1;
        min-width: 0;
        color: var(--muted);
        font-size: var(--fs-sm);
        input {
          width: 100%;
          box-sizing: border-box;
        }
      }
      .arrow {
        padding-bottom: 10px;
        color: var(--copper-2);
      }
    }
    input,
    select {
      padding: 8px 10px;
      border: 1px solid var(--line);
      border-radius: 8px;
      background: var(--bg-2);
      color: var(--text);
      font: inherit;
      min-width: 0;
      &:focus {
        outline: none;
        border-color: var(--copper-dim);
      }
    }
    .out {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 10px;
      div {
        display: flex;
        flex-direction: column;
        padding: 6px 12px;
        border: 1px solid var(--line);
        border-radius: 10px;
        background: #1a1510;
      }
      b {
        font-size: var(--fs-lg);
        color: #f4ebde;
        font-variant-numeric: tabular-nums;
      }
      span {
        color: var(--muted);
        font-size: var(--fs-xs);
      }
    }
    .diff {
      font-size: var(--fs-md);
      &.good,
      .good {
        color: #9fd8a8;
      }
      &.bad {
        color: #e8785c;
      }
    }
    .form {
      display: grid;
      grid-template-columns: 170px minmax(0, 1fr) 90px 180px auto;
      gap: 8px;
      align-items: center;
    }
    .balance {
      display: flex;
      gap: 14px;
      align-items: center;
      flex-wrap: wrap;
      .good {
        color: #9fd8a8;
      }
      .bad {
        color: #e8785c;
      }
    }
    .trade {
      display: grid;
      grid-template-columns: 56px 70px 1fr auto auto;
      gap: 12px;
      align-items: center;
      padding: 8px 4px;
      border-bottom: 1px solid var(--line);
      color: var(--text-2);
      .k {
        color: #e8785c;
      }
      &.sell .k {
        color: #9fd8a8;
      }
      .w {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
    }
    .ic {
      display: grid;
      place-items: center;
      width: 30px;
      height: 30px;
      border: none;
      border-radius: 8px;
      background: transparent;
      color: var(--muted);
      cursor: pointer;
      &:hover {
        color: var(--text);
        background: rgba(255, 255, 255, 0.06);
      }
    }
    .link {
      border: none;
      background: transparent;
      color: var(--copper-2);
      cursor: pointer;
      font: inherit;
      padding: 0;
      &:hover {
        text-decoration: underline;
      }
    }
  `,
})
export class TradesComponent {
  private i18n = inject(I18n);
  private game = inject(DataService);
  private static readonly FULL: Record<string, string> = { Divine: 'Divine Orb', Exalted: 'Exalted Orb', Chaos: 'Chaos Orb', Mirror: 'Mirror of Kalandra' };
  protected readonly currencyOptions = computed<SelectOption[]>(() => CURRENCIES.map((c) => ({ value: c, label: this.game.gameName(TradesComponent.FULL[c] ?? c) })));
  protected readonly kindOptions = computed<SelectOption[]>(() => [
    { value: 'sell', label: this.i18n.t('trades.sold') },
    { value: 'buy', label: this.i18n.t('trades.bought') },
  ]);

  protected readonly give = signal(0);
  protected readonly get = signal(0);
  protected readonly mGive = signal(0);
  protected readonly mGet = signal(0);

  protected readonly perOne = computed(() => (this.give() > 0 && this.get() > 0 ? (this.get() / this.give()).toFixed(2) : '—'));
  protected readonly inverse = computed(() => (this.give() > 0 && this.get() > 0 ? (this.give() / this.get()).toFixed(2) : '—'));
  // %, per unit you receive.
  protected readonly diff = computed<number | null>(() => {
    if (!(this.give() > 0 && this.get() > 0 && this.mGive() > 0 && this.mGet() > 0)) return null;
    const mine = this.get() / this.give();
    const market = this.mGet() / this.mGive();
    return Math.round(((mine - market) / market) * 1000) / 10;
  });

  protected readonly kind = signal<'buy' | 'sell'>('sell');
  protected readonly what = signal('');
  protected readonly qty = signal(1);
  protected readonly currency = signal('Divine');
  protected readonly trades = signal<Trade[]>(this.load());

  protected readonly balance = computed(() => {
    const m = new Map<string, number>();
    for (const t of this.trades()) m.set(t.currency, (m.get(t.currency) ?? 0) + (t.kind === 'sell' ? t.qty : -t.qty));
    return [...m.entries()].map(([c, v]) => ({ c, v: Math.round(v * 100) / 100 }));
  });

  constructor() {
    effect(() => {
      try {
        localStorage.setItem(KEY, JSON.stringify(this.trades()));
      } catch {
        /* no space left */
      }
    });
  }

  private load(): Trade[] {
    try {
      return JSON.parse(localStorage.getItem(KEY) ?? '[]') as Trade[];
    } catch {
      return [];
    }
  }

  protected abs(n: number): number {
    return Math.abs(n);
  }

  protected date(ts: number): string {
    return new Date(ts).toLocaleDateString(this.i18n.locale(), { day: '2-digit', month: '2-digit' });
  }

  protected add(): void {
    if (!(this.qty() > 0)) return;
    const t: Trade = { id: uid(), at: Date.now(), kind: this.kind(), what: this.what().trim(), qty: this.qty(), currency: this.currency() };
    this.trades.update((l) => [t, ...l]);
    this.what.set('');
  }

  protected remove(id: string): void {
    this.trades.update((l) => l.filter((t) => t.id !== id));
  }

  protected clear(): void {
    if (confirm(this.i18n.t('trades.clearConfirm'))) this.trades.set([]);
  }
}
