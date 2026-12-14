import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TPipe } from '../i18n/i18n';
import type { WidgetKind } from '../background/models';
import { IconComponent } from '../ui/icon.component';
import { WidgetBase } from '../tools/widget-base';

@Component({
  selector: 'app-widget-alarm',
  imports: [TPipe, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (snap(); as s) {
      @if (s.alarms.length) {
        <div class="card" [class.dragging]="dragging()" [class.ringing]="ringing()">
          <div class="head">
            <app-icon name="timer" [size]="17" [stroke]="2" />
            <span class="title">{{ (ringing() ? 'widget.ringTitle' : 'widget.alarms') | t }}</span>
            <button class="grip" [title]="'widget.drag' | t" (pointerdown)="dragStart($event)" (pointerup)="dragEnd($event)" (pointercancel)="dragEnd($event)">
              <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
                @for (p of dots; track $index) {
                  <circle [attr.cx]="p[0]" [attr.cy]="p[1]" r="1.1" />
                }
              </svg>
            </button>
            <button class="x close" [title]="'widget.close' | t" (click)="cmd({ type: 'alarm-close' })">×</button>
          </div>
          @for (a of s.alarms; track a.id) {
            @if (a.state === 'ringing') {
              <div class="row done">
                <div class="r-top">
                  <span class="r-ic"><app-icon name="bell" [size]="26" [stroke]="1.7" /></span>
                  <div class="r-text">
                    <b>{{ a.label }}</b>
                    <span>{{ a.detail }}</span>
                  </div>
                </div>
                <div class="r-btns">
                  <button (click)="cmd({ type: 'alarm-snooze', id: a.id })"><app-icon name="clock" [size]="16" [stroke]="2" /> {{ 'widget.snooze' | t }}</button>
                  <button class="pri" (click)="cmd({ type: 'alarm-remove', id: a.id })"><app-icon name="check" [size]="16" [stroke]="2" /> {{ 'widget.dismiss' | t }}</button>
                </div>
              </div>
            } @else {
              <div class="row" [class.paused]="a.state === 'paused'">
                <div class="who-line">
                  <app-icon [name]="a.at ? 'clock' : 'hourglass'" [size]="16" [stroke]="1.8" />
                  <span>{{ a.label }}</span>
                </div>
                <strong class="big-time">{{ a.time }}</strong>
                @if (!a.at) {
                  <div class="bar"><i [style.width.%]="a.pct"></i></div>
                }
                <div class="btns">
                  @if (!a.at) {
                    @if (a.state === 'running') {
                      <button (click)="cmd({ type: 'alarm-pause', id: a.id })" [title]="'tools.pause' | t"><app-icon name="pause" [size]="16" [stroke]="2" /></button>
                    } @else {
                      <button (click)="cmd({ type: 'alarm-resume', id: a.id })" [title]="'tools.resume' | t"><app-icon name="play" [size]="16" [stroke]="2" /></button>
                    }
                    <button (click)="cmd({ type: 'alarm-restart', id: a.id })" [title]="'tools.restart' | t"><app-icon name="reset" [size]="16" [stroke]="2" /></button>
                  }
                  <button (click)="cmd({ type: 'alarm-remove', id: a.id })" [title]="'tools.remove' | t"><app-icon name="trash" [size]="16" [stroke]="2" /></button>
                </div>
              </div>
            }
          }
        </div>
      }
    }
  `,
  styleUrl: '../tools/widgets.scss',
})
export class WidgetAlarmComponent extends WidgetBase {
  protected readonly dots = [[2, 2], [6, 2], [10, 2], [2, 6], [6, 6], [10, 6], [2, 10], [6, 10], [10, 10]];
  protected readonly kind: WidgetKind = 'alarm';

  protected ringing(): boolean {
    return !!this.snap()?.alarms.some((a) => a.state === 'ringing');
  }
}
