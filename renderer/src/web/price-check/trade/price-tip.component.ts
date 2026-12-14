import { AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, OnDestroy, inject, signal } from '@angular/core';
import { bridge } from '../../background/bridge';
import type { TipItem } from './price-tip';
import { ItemBoxComponent } from './item-box.component';

// Own window that never receives the mouse.
@Component({
  selector: 'app-price-tip',
  imports: [ItemBoxComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (tip(); as t) {
      <app-item-box class="tip" [tip]="t" />
    }
  `,
  styles: `
    :host {
      display: block;
      padding: 4px;
      user-select: none;
    }
  `,
})
export class PriceTipComponent implements AfterViewInit, OnDestroy {
  private host = inject(ElementRef<HTMLElement>);
  protected readonly tip = signal<TipItem | null>(null);
  private unsub: (() => void) | null = null;
  private ro: ResizeObserver | null = null;

  constructor() {
    document.body.classList.add('hud-mode');
    this.unsub = bridge.price.onTip((t) => this.tip.set(t as TipItem));
  }

  ngAfterViewInit(): void {
    this.ro = new ResizeObserver(() => {
      const el = (this.host.nativeElement as HTMLElement).querySelector('.tip') as HTMLElement | null;
      if (el) bridge.price.tipSize(Math.ceil(el.getBoundingClientRect().height) + 8);
    });
    this.ro.observe(this.host.nativeElement);
  }

  ngOnDestroy(): void {
    this.unsub?.();
    this.ro?.disconnect();
  }
}
