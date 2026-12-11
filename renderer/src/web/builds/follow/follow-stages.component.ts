import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import type { FollowStage } from '../../../../../ipc/models';
import { I18n, TPipe } from '../../i18n/i18n';
import { diffStages, previousStage } from './follow-stage';

const MAX_LEVEL = 100;

interface StageView {
  id: string;
  title: string;
  start: number | null;
  user: number | null;
  summary: string;
  done: boolean;
  skipped: boolean;
}

@Component({
  selector: 'app-follow-stages',
  imports: [TPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="strip" role="group" [attr.aria-label]="'follow.stages' | t">
      @for (s of views(); track s.id; let i = $index) {
        <div class="sg" [class.done]="s.done" [class.skipped]="s.skipped" [class.cur]="i === current() && level() != null" [class.sel]="i === selected()">
          @if (i === current() && level() != null) {
            <span class="you">{{ 'follow.stage.you' | t }}</span>
          }
          <button type="button" class="pick" [attr.aria-pressed]="i === selected()" (click)="pick.emit(i)">
            <span class="t" [title]="s.title">{{ s.title || ('follow.stage.n' | t: { n: i + 1 }) }}</span>
            @if (s.start != null && s.user == null) {
              <span class="s">{{ 'follow.stage.level' | t: { n: s.start } }}</span>
            }
          </button>
          @if (s.start == null || s.user != null) {
            <label class="ask">
              <span>{{ 'follow.stage.from' | t }}</span>
              <input
                type="number"
                inputmode="numeric"
                min="1"
                [max]="maxLevel"
                [value]="s.user ?? ''"
                [placeholder]="'follow.stage.levelPh' | t"
                (change)="commit(s.id, s.user, $any($event.target))"
              />
            </label>
          }
          <span class="c">{{ s.skipped ? ('follow.stage.skippedNote' | t) : s.summary }}</span>
          <button
            type="button"
            class="skip"
            [disabled]="!s.skipped && lastKept()"
            [attr.aria-pressed]="s.skipped"
            [title]="(s.skipped ? 'follow.stage.unskipTip' : 'follow.stage.skipTip') | t"
            (click)="setSkip.emit({ id: s.id, skipped: !s.skipped })"
          >
            {{ (s.skipped ? 'follow.stage.unskip' : 'follow.stage.skip') | t }}
          </button>
        </div>
      }
    </div>
  `,
  styles: `
    :host {
      display: block;
    }
    .strip {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr));
      gap: 6px;
    }
    .sg {
      position: relative;
      display: flex;
      flex-direction: column;
      gap: 1px;
      padding: var(--space-sm) var(--space-sm) var(--space-sm) var(--space-md);
      border: 1px solid var(--line);
      border-radius: 8px;
      background: var(--panel);
      transition: border-color 0.15s, background 0.15s;
      &:hover,
      &:has(.pick:focus-visible) {
        border-color: var(--copper-dim);
      }
      &.done .t {
        color: var(--muted);
      }
      &.cur {
        border-color: var(--copper);
        background: linear-gradient(180deg, rgba(201, 138, 82, 0.22), var(--panel));
        .t {
          color: var(--title);
        }
      }
      &.sel {
        box-shadow: 0 0 0 1px var(--copper-2), 0 6px 18px rgba(0, 0, 0, 0.35);
        border-color: var(--copper-2);
      }
      &.sel:not(.cur) {
        background: linear-gradient(180deg, rgba(201, 138, 82, 0.1), var(--panel));
      }
    }
    // The whole tile picks the stage; the level field sits above that layer.
    .pick {
      display: flex;
      flex-direction: column;
      gap: 1px;
      padding: 0;
      border: none;
      background: none;
      text-align: left;
      cursor: pointer;
      outline: none;
      &::after {
        content: '';
        position: absolute;
        inset: 0;
        border-radius: 8px;
      }
    }
    .t {
      font-family: var(--font-title);
      color: var(--text-2);
      font-size: var(--fs-sm);
      padding-right: 2.6rem;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .s,
    .c {
      font-size: var(--fs-xs);
      color: var(--muted);
    }
    .c {
      margin-top: 2px;
    }
    .you {
      position: absolute;
      right: 6px;
      top: 6px;
      font-size: var(--fs-xs);
      line-height: 1.2;
      color: var(--ok);
      border: 1px solid rgba(127, 209, 139, 0.35);
      border-radius: 10px;
      padding: 0 6px;
    }
    // A branch the player does not take: faded, still clickable to look at or bring back.
    .sg.skipped {
      border-style: dashed;
      opacity: 0.55;
      .t {
        text-decoration: line-through;
      }
    }
    .skip {
      position: relative;
      z-index: 1;
      align-self: flex-end;
      margin-top: 4px;
      padding: 0 8px;
      border: 1px solid var(--line);
      border-radius: 10px;
      background: none;
      color: var(--muted);
      font-size: var(--fs-xs);
      cursor: pointer;
      &:hover:not(:disabled),
      &:focus-visible {
        border-color: var(--copper-dim);
        color: var(--text);
        outline: none;
      }
      &:disabled {
        opacity: 0.4;
        cursor: default;
      }
    }
    .sg.skipped .skip {
      border-color: var(--copper-dim);
      color: var(--copper-2);
    }
    .ask {
      position: relative;
      z-index: 1;
      display: flex;
      align-items: center;
      gap: 6px;
      font-size: var(--fs-xs);
      color: var(--warn);
      cursor: default;
      input {
        width: 4rem;
        padding: 1px 6px;
        font-size: var(--fs-xs);
      }
    }
  `,
})
export class FollowStagesComponent {
  private readonly i18n = inject(I18n);
  readonly stages = input.required<readonly FollowStage[]>();
  readonly starts = input.required<readonly (number | null)[]>();
  readonly current = input(-1);
  readonly selected = input(0);
  readonly level = input<number | null>(null);
  readonly pick = output<number>();
  readonly setLevel = output<{ id: string; level: number | null }>();
  readonly setSkip = output<{ id: string; skipped: boolean }>();
  protected readonly maxLevel = MAX_LEVEL;
  // The only stage left cannot be skipped.
  protected readonly lastKept = computed(() => this.stages().filter((s) => !s.skipped).length <= 1);

  protected readonly views = computed<StageView[]>(() => {
    const list = this.stages();
    const starts = this.starts();
    const lv = this.level();
    return list.map((s, i) => {
      const start = starts[i] ?? null;
      return {
        id: s.id,
        title: s.title.trim(),
        start,
        user: s.userLevel,
        summary: this.summary(previousStage(list, i), s),
        done: !s.skipped && lv != null && start != null && start <= lv && i !== this.current(),
        skipped: !!s.skipped,
      };
    });
  });

  // The field always ends showing what was kept: a bad number goes back to the old level.
  protected commit(id: string, old: number | null, el: HTMLInputElement): void {
    const raw = el.value.trim();
    const n = Math.floor(Number(raw));
    // Text the number field refuses ("e", "-") reads as empty: it must not clear the level.
    const level = el.validity.badInput ? old : !raw ? null : n >= 1 ? Math.min(MAX_LEVEL, n) : old;
    el.value = level == null ? '' : String(level);
    if (level !== old) this.setLevel.emit({ id, level });
  }

  // "2 skills · 3 supports" for the first stage, then what changed from the stage before.
  private summary(prev: FollowStage | null, cur: FollowStage): string {
    const gems = cur.groups.flatMap((g) => g.gems);
    const t = (key: string, n: number) => this.i18n.t(n === 1 ? key + '.one' : key, { n });
    if (!prev) {
      const skills = gems.filter((g) => !g.support).length;
      return [t('follow.sum.skills', skills), t('follow.sum.supports', gems.length - skills)].join(' · ');
    }
    const d = diffStages(prev, cur);
    const added = gems.filter((g) => d.addedGems.includes(g.name));
    const skills = added.filter((g) => !g.support).length;
    const parts: string[] = [];
    if (skills) parts.push(t('follow.sum.newSkills', skills));
    if (added.length - skills) parts.push(t('follow.sum.newSupports', added.length - skills));
    if (d.removedGems.length) parts.push(t('follow.sum.out', d.removedGems.length));
    return parts.join(' · ') || this.i18n.t('follow.sum.same');
  }
}
