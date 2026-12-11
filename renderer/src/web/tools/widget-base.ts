import { AfterViewInit, Directive, ElementRef, OnDestroy, inject, signal } from '@angular/core';
import { bridge } from '../background/bridge';
import type { WidgetCommand, WidgetKind, WidgetSnapshot } from '../background/models';

@Directive()
export abstract class WidgetBase implements AfterViewInit, OnDestroy {
  protected abstract readonly kind: WidgetKind;
  protected readonly snap = signal<WidgetSnapshot | null>(null);
  protected readonly dragging = signal(false);
  private host = inject(ElementRef<HTMLElement>);
  private ro: ResizeObserver | null = null;
  private subs: (() => void)[] = [];

  constructor() {
    document.body.classList.add('hud-mode');
    this.subs.push(bridge.widgets.onState((s) => this.snap.set(s)));
    bridge.widgets.ready();
  }

  ngAfterViewInit(): void {
    this.ro = new ResizeObserver(() => {
      const el = (this.host.nativeElement as HTMLElement).querySelector('.card') as HTMLElement | null;
      if (el) bridge.widgets.size(this.kind, Math.ceil(el.getBoundingClientRect().height) + 8);
    });
    this.ro.observe(this.host.nativeElement);
  }

  ngOnDestroy(): void {
    this.subs.forEach((u) => u());
    this.ro?.disconnect();
  }

  protected cmd(c: WidgetCommand): void {
    bridge.widgets.command(c);
  }

  protected dragStart(ev: PointerEvent): void {
    if (ev.button !== 0) return;
    (ev.currentTarget as HTMLElement).setPointerCapture(ev.pointerId);
    this.dragging.set(true);
    bridge.widgets.dragStart(this.kind);
  }

  protected dragEnd(ev: PointerEvent): void {
    if (!this.dragging()) return;
    (ev.currentTarget as HTMLElement).releasePointerCapture?.(ev.pointerId);
    this.dragging.set(false);
    bridge.widgets.dragEnd(this.kind);
  }
}
