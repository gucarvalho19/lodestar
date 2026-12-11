import { AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, HostListener, OnDestroy, computed, inject, input, output, viewChild } from '@angular/core';
import { TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { ZoneLayoutsViewComponent } from './zone-layouts-view.component';

// The choice is not saved here (no map seed outside the game); turning and flipping are.
@Component({
  selector: 'app-zone-layouts-dialog',
  imports: [TPipe, IconComponent, ZoneLayoutsViewComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="backdrop" (click)="closed.emit()">
      <section class="dialog" role="dialog" aria-modal="true" aria-labelledby="zl-dialog-title" (click)="$event.stopPropagation()">
        <header>
          <h2 id="zl-dialog-title"><app-icon name="map" [size]="24" /> {{ areaName() || ('zl.title' | t) }}</h2>
          @if (canGoBack()) {
            <button class="btn small ghost" type="button" (click)="view()?.back()"><app-icon name="arrowLeft" [size]="15" /> {{ 'zl.back' | t }}</button>
          }
          <button #closeBtn class="x" type="button" (click)="closed.emit()" [attr.aria-label]="'widget.close' | t">×</button>
        </header>
        <div class="body">
          <app-zone-layouts-view [areaId]="areaId()" [remember]="false" [large]="true" />
        </div>
      </section>
    </div>
  `,
  styles: `
    .backdrop {
      position: fixed;
      inset: 0;
      z-index: 50;
      display: grid;
      place-items: center;
      padding: 24px;
      background: rgba(6, 5, 4, 0.72);
      backdrop-filter: blur(3px);
    }
    .dialog {
      display: flex;
      flex-direction: column;
      width: min(1100px, 100%);
      max-height: 100%;
      overflow: hidden;
      padding: 18px 24px 16px;
      border: 1px solid var(--copper-dim);
      border-radius: 18px;
      background: var(--panel-2);
      box-shadow: 0 24px 80px rgba(0, 0, 0, 0.6);
    }
    header {
      display: flex;
      align-items: center;
      gap: 12px;
      padding-bottom: 12px;
      border-bottom: 1px solid var(--line);
      h2 {
        flex: 1;
        min-width: 0;
        display: flex;
        align-items: center;
        gap: 12px;
        margin: 0;
        font-family: var(--font-body);
        font-size: var(--fs-2xl);
        font-weight: 600;
        color: #f4ebde;
      }
    }
    .x {
      border: none;
      background: transparent;
      color: var(--muted);
      font-size: var(--fs-2xl);
      line-height: 1;
      cursor: pointer;
      &:hover {
        color: var(--text);
      }
    }
    .body {
      flex: 1;
      min-height: 0;
      overflow: auto;
      padding-top: 6px;
      color: #f3ede4;
    }
  `,
})
export class ZoneLayoutsDialogComponent implements AfterViewInit, OnDestroy {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly areaId = input.required<string>();
  readonly areaName = input('');
  readonly closed = output<void>();

  protected readonly view = viewChild(ZoneLayoutsViewComponent);
  private readonly closeBtn = viewChild<ElementRef<HTMLButtonElement>>('closeBtn');
  protected readonly canGoBack = computed(() => (this.view()?.path().length ?? 0) > 0);

  private readonly opener = document.activeElement as HTMLElement | null;

  ngAfterViewInit(): void {
    this.closeBtn()?.nativeElement.focus();
  }

  ngOnDestroy(): void {
    // Only when focus is still in the dialog (closed by the player), not when the step moved on by itself.
    const active = document.activeElement;
    if (!active || active === document.body || this.host.nativeElement.contains(active)) this.opener?.focus?.();
  }

  @HostListener('document:keydown.escape')
  onEsc(): void {
    this.closed.emit();
  }

  // aria-modal alone does not stop focus from reaching the page behind.
  @HostListener('keydown.tab', ['$event'])
  @HostListener('keydown.shift.tab', ['$event'])
  onTab(ev: Event): void {
    const items = Array.from(this.host.nativeElement.querySelectorAll<HTMLElement>('button, [href], [tabindex]:not([tabindex="-1"])'));
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    const back = (ev as KeyboardEvent).shiftKey;
    if (back && document.activeElement === first) {
      ev.preventDefault();
      last.focus();
    } else if (!back && document.activeElement === last) {
      ev.preventDefault();
      first.focus();
    }
  }
}
