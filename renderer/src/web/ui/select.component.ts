import { TPipe } from '../i18n/i18n';
import { IconComponent } from './icon.component';
import { ChangeDetectionStrategy, Component, ElementRef, HostListener, computed, inject, input, output, signal } from '@angular/core';

export interface SelectOption {
  value: string | number;
  label: string;
  image?: string;
}

const collator = new Intl.Collator('pt-BR', { sensitivity: 'base', numeric: true });

// Search field with more than 4 options; options sorted unless [sort]="false".
@Component({
  selector: 'app-select',
  imports: [TPipe, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <button type="button" class="sel" [class.compact]="compact()" [class.open]="open()" [disabled]="disabled()" (click)="toggle()" (keydown)="onKey($event)" [attr.aria-expanded]="open()" [attr.aria-label]="label() || null" aria-haspopup="listbox">
      @if (icon()) {
        <app-icon class="lead" [name]="icon()" [size]="15" />
      }
      @if (current()?.image; as img) {
        <img class="img" [src]="img" alt="" />
      }
      <span class="lbl">{{ current()?.label ?? placeholder() }}</span>
      <svg class="chev" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
    </button>
    @if (open()) {
      <ul class="panel" role="listbox" [style.top.px]="pos().top" [style.bottom.px]="pos().bottom" [style.left.px]="pos().left" [style.min-width.px]="pos().width" [style.max-height.px]="pos().maxH">
        @if (searchable()) {
          <li class="srch"><input type="text" [value]="query()" [placeholder]="'select.search' | t" (input)="onQuery($any($event.target).value)" (keydown)="onKey($event)" /></li>
        }
        @for (o of shown(); track o.value; let i = $index) {
          <li role="option" [class.on]="o.value === value()" [class.hl]="i === active()" [attr.aria-selected]="o.value === value()" (mouseenter)="active.set(i)" (mousedown)="$event.preventDefault()" (click)="pick(o)">
            <span class="opt">
              @if (o.image) {
                <img class="img" [src]="o.image" alt="" />
              }
              {{ o.label }}
            </span>
            @if (o.value === value()) {
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12 5 5 9-10" /></svg>
            }
          </li>
        } @empty {
          <li class="none">—</li>
        }
      </ul>
    }
  `,
  styles: `
    :host {
      display: inline-flex;
      align-items: center;
      position: relative;
      min-width: 0;
      max-width: 100%;
    }
    .sel {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      width: 100%;
      min-width: 160px;
      height: 2.5rem;
      padding: 0 14px 0 16px;
      font-size: var(--fs-md);
      border: 1px solid var(--line);
      border-radius: 999px;
      background: var(--bg-2);
      color: var(--text);
      font-family: inherit;
      text-align: left;
      cursor: pointer;
      transition:
        border-color 0.15s,
        background 0.15s;
      &:hover:not(:disabled) {
        border-color: var(--copper-dim);
      }
      &:focus-visible,
      &.open {
        outline: none;
        border-color: var(--copper);
        background: var(--panel-2);
      }
      &:disabled {
        opacity: 0.5;
        cursor: default;
      }
    }
    .sel.compact {
      min-width: 0;
      height: 2rem;
      gap: 8px;
      padding: 0 10px 0 12px;
      font-size: var(--fs-sm);
      border-color: var(--line-2);
      border-radius: 8px;
      background: rgba(255, 255, 255, 0.02);
      color: var(--text-2);
    }
    .lead {
      flex: none;
      color: var(--copper-2);
    }
    .img {
      flex: none;
      width: 22px;
      height: 22px;
      object-fit: contain;
    }
    .opt {
      display: flex;
      align-items: center;
      gap: 10px;
      min-width: 0;
    }
    .lbl {
      flex: 1;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .chev {
      flex: none;
      color: var(--copper-2);
      transition: transform 0.15s;
    }
    .open .chev {
      transform: rotate(180deg);
    }
    .panel {
      position: fixed;
      z-index: 10000;
      margin: 0;
      padding: 6px;
      font-size: var(--fs-md);
      list-style: none;
      overflow-y: auto;
      border: 1px solid var(--copper-dim);
      border-radius: 14px;
      background: var(--panel-2);
      box-shadow:
        0 14px 34px rgba(0, 0, 0, 0.65),
        inset 0 1px 0 rgba(255, 220, 180, 0.05);
      li {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        padding: 9px 12px;
        border-radius: 9px;
        color: var(--text-2);
        cursor: pointer;
        white-space: nowrap;
        svg {
          color: var(--copper-2);
        }
        &.hl {
          background: rgba(194, 122, 67, 0.22);
          color: #f4ebde;
        }
        &.on {
          color: var(--copper-2);
        }
        &.none {
          color: var(--muted);
          cursor: default;
        }
        &.srch {
          position: sticky;
          top: -6px;
          z-index: 1;
          margin: -6px -6px 4px;
          padding: 8px;
          background: var(--panel-2);
          cursor: default;
          input {
            width: 100%;
            height: 2.1rem;
            padding: 0 12px;
            border: 1px solid var(--line-2);
            border-radius: 999px;
            background: var(--bg-2);
            color: var(--text);
            font: inherit;
            font-size: var(--fs-sm);
            &:focus {
              outline: none;
              border-color: var(--copper);
            }
          }
        }
      }
    }
  `,
})
export class SelectComponent {
  private host = inject(ElementRef<HTMLElement>);

  readonly options = input<SelectOption[]>([]);
  readonly value = input<string | number | null>(null);
  readonly sort = input(true);
  readonly placeholder = input('');
  readonly disabled = input(false);
  readonly compact = input(false);
  readonly icon = input('');
  readonly label = input('');
  readonly valueChange = output<string | number>();

  protected readonly open = signal(false);
  protected readonly active = signal(0);
  protected readonly pos = signal<{ top: number | null; bottom: number | null; left: number; width: number; maxH: number }>({ top: 0, bottom: null, left: 0, width: 160, maxH: 320 });

  protected readonly sorted = computed(() => {
    const o = [...this.options()];
    return this.sort() ? o.sort((a, b) => collator.compare(a.label, b.label)) : o;
  });
  protected readonly query = signal('');
  protected readonly searchable = computed(() => this.sorted().length > 4);
  protected readonly shown = computed(() => {
    const q = this.query().trim().toLowerCase();
    return q ? this.sorted().filter((o) => o.label.toLowerCase().includes(q)) : this.sorted();
  });
  protected readonly current = computed(() => this.options().find((o) => o.value === this.value()) ?? null);

  protected toggle(): void {
    if (this.open()) this.close();
    else this.openPanel();
  }

  private openPanel(): void {
    if (this.disabled()) return;
    const el = (this.host.nativeElement as HTMLElement).querySelector('button') as HTMLElement;
    const r = el.getBoundingClientRect();
    const below = window.innerHeight - r.bottom - 12;
    const above = r.top - 12;
    const wantH = Math.min(320, this.sorted().length * 40 + 14);
    const flip = below < wantH && above > below;
    this.pos.set({
      top: flip ? null : r.bottom + 6,
      bottom: flip ? window.innerHeight - r.top + 6 : null,
      left: r.left,
      width: r.width,
      maxH: Math.max(120, Math.min(320, flip ? above : below)),
    });
    this.query.set('');
    const idx = this.sorted().findIndex((o) => o.value === this.value());
    this.active.set(Math.max(0, idx));
    this.open.set(true);
    if (this.searchable()) setTimeout(() => (this.host.nativeElement as HTMLElement).querySelector<HTMLInputElement>('.srch input')?.focus());
    setTimeout(() => (this.host.nativeElement as HTMLElement).querySelector('li.hl')?.scrollIntoView({ block: 'nearest' }));
  }

  private close(): void {
    this.open.set(false);
  }

  protected onQuery(v: string): void {
    this.query.set(v);
    this.active.set(0);
  }

  protected pick(o: SelectOption): void {
    this.valueChange.emit(o.value);
    this.close();
    this.focusButton();
  }

  private focusButton(): void {
    (this.host.nativeElement as HTMLElement).querySelector<HTMLElement>('button.sel')?.focus();
  }

  protected onKey(ev: KeyboardEvent): void {
    const list = this.shown();
    if (!this.open()) {
      if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp' || ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        this.openPanel();
      }
      return;
    }
    if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      this.close();
      this.focusButton();
    } else if (ev.key === 'ArrowDown') {
      ev.preventDefault();
      this.active.set(Math.min(list.length - 1, this.active() + 1));
      this.scrollActive();
    } else if (ev.key === 'ArrowUp') {
      ev.preventDefault();
      this.active.set(Math.max(0, this.active() - 1));
      this.scrollActive();
    } else if (ev.key === 'Enter' || (ev.key === ' ' && !this.searchable())) {
      ev.preventDefault();
      const o = list[this.active()];
      if (o) this.pick(o);
    } else if (ev.key.length === 1 && !this.searchable()) {
      const i = list.findIndex((o) => o.label.toLowerCase().startsWith(ev.key.toLowerCase()));
      if (i >= 0) {
        this.active.set(i);
        this.scrollActive();
      }
    } else if (ev.key === 'Tab') {
      this.close();
    }
  }

  private scrollActive(): void {
    setTimeout(() => (this.host.nativeElement as HTMLElement).querySelector('li.hl')?.scrollIntoView({ block: 'nearest' }));
  }

  @HostListener('document:mousedown', ['$event'])
  protected outside(ev: MouseEvent): void {
    if (this.open() && !(this.host.nativeElement as HTMLElement).contains(ev.target as Node)) this.close();
  }

  @HostListener('document:wheel', ['$event'])
  protected wheelOutside(ev: WheelEvent): void {
    if (this.open() && !(ev.target as HTMLElement).closest('.panel')) this.close();
  }

  @HostListener('window:resize')
  @HostListener('window:scroll')
  protected reposition(): void {
    if (this.open()) this.close();
  }
}
