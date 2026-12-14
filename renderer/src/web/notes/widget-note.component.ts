import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TPipe } from '../i18n/i18n';
import type { WidgetKind } from '../background/models';
import { IconComponent } from '../ui/icon.component';
import { WidgetBase } from '../tools/widget-base';

@Component({
  selector: 'app-widget-note',
  imports: [TPipe, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (snap(); as s) {
      @if (s.notes.length) {
        <div class="card" [class.dragging]="dragging()">
          <div class="head">
            <app-icon name="pin" [size]="17" [stroke]="2" />
            <span class="title">{{ 'widget.notes' | t }}</span>
            <button class="grip" [title]="'widget.drag' | t" (pointerdown)="dragStart($event)" (pointerup)="dragEnd($event)" (pointercancel)="dragEnd($event)">
              <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
                @for (p of dots; track $index) {
                  <circle [attr.cx]="p[0]" [attr.cy]="p[1]" r="1.1" />
                }
              </svg>
            </button>
            <button class="x close" [title]="'widget.close' | t" (click)="cmd({ type: 'note-close' })">×</button>
          </div>
          @for (n of s.notes; track n.id) {
            <div class="note">
              <div class="n-head">
                <h3>{{ n.title || ('tools.untitled' | t) }}</h3>
                <button class="x" [title]="'widget.unpin' | t" (click)="cmd({ type: 'note-unpin', id: n.id })">×</button>
              </div>
              @if (n.text) {
                <p class="n-text">{{ n.text }}</p>
              }
              @if (n.tasks.length) {
                <ul class="tasks">
                  @for (t of n.tasks; track t.id) {
                    <li [class.done]="t.done">
                      <button class="chk" (click)="cmd({ type: 'note-task', id: n.id, taskId: t.id })" [attr.aria-label]="t.text">
                        @if (t.done) {
                          <app-icon name="check" [size]="13" [stroke]="2.8" />
                        }
                      </button>
                      <span>{{ t.text }}</span>
                    </li>
                  }
                </ul>
                <div class="prog">
                  <div class="bar"><i [style.width.%]="pct(n.tasks)"></i></div>
                  <span>{{ doneCount(n.tasks) }}/{{ n.tasks.length }}</span>
                </div>
              }
            </div>
          }
        </div>
      }
    }
  `,
  styleUrl: '../tools/widgets.scss',
})
export class WidgetNoteComponent extends WidgetBase {
  protected readonly dots = [[2, 2], [6, 2], [10, 2], [2, 6], [6, 6], [10, 6], [2, 10], [6, 10], [10, 10]];
  protected readonly kind: WidgetKind = 'note';

  protected doneCount(tasks: { done: boolean }[]): number {
    return tasks.filter((t) => t.done).length;
  }

  protected pct(tasks: { done: boolean }[]): number {
    return tasks.length ? Math.round((this.doneCount(tasks) / tasks.length) * 100) : 0;
  }
}
