import { ChangeDetectionStrategy, Component, OnDestroy, input, output, signal } from '@angular/core';
import { TPipe } from '../i18n/i18n';
import { IconComponent } from './icon.component';

// The page only says when the drag starts and ends; the main process moves the window with the cursor.
@Component({
  selector: 'app-overlay-topbar',
  imports: [TPipe, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="topbar" [class.dragging]="dragging()" (mousedown)="barDown($event)">
      <span class="tb-title">
        @if (icon()) {
          <app-icon [name]="icon()" [size]="13" />
        }
        <span class="tb-name">{{ title() }}</span>
        <ng-content />
      </span>
      @if (backLabel()) {
        <button class="tb-btn back" (click)="back.emit()" [title]="backLabel() | t" [attr.aria-label]="backLabel() | t">
          <app-icon name="arrowLeft" [size]="13" [stroke]="2" />
        </button>
      }
      <button
        class="tb-btn pin"
        [class.on]="pinned()"
        (click)="pinChange.emit(!pinned())"
        [title]="(pinned() ? 'ov.unpin' : 'ov.pin') | t"
        [attr.aria-label]="(pinned() ? 'ov.unpin' : 'ov.pin') | t"
        [attr.aria-pressed]="pinned()"
      >
        <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
          <path d="M9.5 1.5l5 5-1.4 1.4-1-.3-2.6 2.6.3 2.2-1.2 1.2-2.7-2.7L2 14.2 1.8 14l3.3-3.4L2.4 7.9l1.2-1.2 2.2.3 2.6-2.6-.3-1z" fill="currentColor" />
        </svg>
      </button>
      <button class="tb-btn x" (click)="closed.emit()" [title]="'widget.close' | t" [attr.aria-label]="'widget.close' | t">×</button>
    </div>
  `,
  styles: `
    :host {
      display: block;
    }
    .topbar {
      cursor: grab;
      user-select: none;
      display: flex;
      align-items: center;
      gap: 4px;
      padding: 2px 4px 2px 10px;
      border-bottom: 1px solid #2f261e;
      background: rgba(255, 255, 255, 0.02);
    }
    .topbar.dragging {
      cursor: grabbing;
    }
    .tb-title {
      flex: 1;
      min-width: 0;
      display: flex;
      align-items: center;
      gap: 6px;
      color: var(--muted);
      font-family: var(--font-title);
      font-size: var(--fs-sm);
      letter-spacing: 0.08em;
      text-transform: uppercase;
    }
    .tb-name {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .tb-btn {
      flex: none;
      display: grid;
      place-items: center;
      width: 24px;
      height: 24px;
      padding: 0;
      border: none;
      border-radius: 5px;
      background: transparent;
      color: var(--muted);
      font-size: var(--fs-lg);
      line-height: 1;
      cursor: pointer;
    }
    .tb-btn:hover {
      color: var(--text);
      background: rgba(255, 255, 255, 0.06);
    }
    .tb-btn.pin.on {
      color: var(--copper-2);
      background: rgba(194, 122, 67, 0.22);
    }
  `,
})
export class OverlayTopbarComponent implements OnDestroy {
  readonly title = input('');
  readonly icon = input('');
  readonly pinned = input(false);
  // Empty = no back button.
  readonly backLabel = input('');

  readonly pinChange = output<boolean>();
  readonly closed = output<void>();
  readonly back = output<void>();
  readonly dragStart = output<void>();
  readonly dragEnd = output<void>();

  protected readonly dragging = signal(false);
  private stopListening: (() => void) | null = null;

  protected barDown(e: MouseEvent): void {
    const t = e.target as HTMLElement | null;
    if (e.button !== 0 || t?.closest('button, input, a, select, textarea')) return;
    e.preventDefault();
    this.stopListening?.();
    const onUp = () => {
      this.stopListening?.();
      this.dragging.set(false);
      this.dragEnd.emit();
    };
    // A release the page did not see also ends the drag.
    const onMove = (m: MouseEvent) => {
      if ((m.buttons & 1) === 0) onUp();
    };
    window.addEventListener('mouseup', onUp, true);
    window.addEventListener('mousemove', onMove, true);
    window.addEventListener('blur', onUp);
    this.stopListening = () => {
      window.removeEventListener('mouseup', onUp, true);
      window.removeEventListener('mousemove', onMove, true);
      window.removeEventListener('blur', onUp);
      this.stopListening = null;
    };
    this.dragging.set(true);
    this.dragStart.emit();
  }

  ngOnDestroy(): void {
    this.stopListening?.();
    // Closed mid-drag: the window must still hear that the drag ended.
    if (this.dragging()) this.dragEnd.emit();
  }
}
