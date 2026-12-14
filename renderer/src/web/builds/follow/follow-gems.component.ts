import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import type { FollowGem, FollowStage } from '../../../../../ipc/models';
import { NgTemplateOutlet } from '@angular/common';
import { I18n, TPipe } from '../../i18n/i18n';
import { FollowGemData } from './card/follow-gem-data';
import type { GemColor } from './card/follow-card-view';
import { diffStages } from './follow-stage';

interface GemView {
  key: string;
  name: string;
  level: number | null;
  color: GemColor;
  icon: string;
  isNew: boolean;
}

interface GroupView {
  key: string;
  label: string;
  enabled: boolean;
  head: GemView | null;
  rest: GemView[];
}

@Component({
  selector: 'app-follow-gems',
  imports: [TPipe, NgTemplateOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="bx-h">
      <h3>{{ 'follow.gems.title' | t: { stage: title() } }}</h3>
      <span>{{ count() }}</span>
    </div>
    @for (g of groups(); track g.key) {
      <section class="group" [class.off]="!g.enabled">
        @if (g.head; as h) {
          <div [class]="'g-head c-' + h.color">
            <ng-container *ngTemplateOutlet="pic; context: { $implicit: h, big: true }" />
            <span class="nm">{{ h.name }}</span>
            @if (h.isNew) {
              <span class="new">{{ 'follow.gems.new' | t }}</span>
            }
            @if (h.level) {
              <span class="lv">{{ 'follow.gems.level' | t: { n: h.level } }}</span>
            }
          </div>
        } @else if (g.label) {
          <div class="g-head"><span class="nm label">{{ g.label }}</span></div>
        }
        @if (g.rest.length) {
          <div class="rest">
            @for (r of g.rest; track r.key) {
              <div [class]="'gem c-' + r.color">
                <ng-container *ngTemplateOutlet="pic; context: { $implicit: r, big: false }" />
                <span class="nm">{{ r.name }}</span>
                @if (r.isNew) {
                  <span class="new">{{ 'follow.gems.new' | t }}</span>
                }
              </div>
            }
          </div>
        }
        @if (!g.enabled) {
          <p class="offnote">{{ 'follow.gems.off' | t }}</p>
        }
      </section>
    }
    @if (removed().length) {
      <p class="out"><b>{{ 'follow.gems.out' | t }}</b> {{ removed().join(', ') }}</p>
    }
    @if (hasNew()) {
      <p class="legend"><span class="new">{{ 'follow.gems.new' | t }}</span> {{ 'follow.gems.newHint' | t }}</p>
    }

    <ng-template #pic let-g let-big="big">
      <span class="pic" [class.lg]="big" aria-hidden="true">
        @if (g.icon) {
          <img [src]="g.icon" alt="" loading="lazy" />
        } @else {
          <span class="dot"></span>
        }
      </span>
    </ng-template>
  `,
  styleUrls: ['./follow-box.scss', './follow-gems.component.scss'],
})
export class FollowGemsComponent {
  private readonly gems = inject(FollowGemData);
  private readonly i18n = inject(I18n);
  readonly stage = input.required<FollowStage>();
  readonly prev = input<FollowStage | null>(null);
  readonly title = input('');

  private readonly diff = computed(() => diffStages(this.prev(), this.stage()));
  protected readonly removed = computed(() => this.diff().removedGems);

  protected readonly groups = computed<GroupView[]>(() => {
    const added = new Set(this.diff().addedGems);
    const view = (g: FollowGem, i: number): GemView => ({
      key: `${i}:${g.name}`,
      name: g.name,
      level: g.level,
      color: this.gems.color(g.name),
      icon: this.gems.icon(g.name),
      isNew: added.has(g.name),
    });
    return this.stage()
      .groups.filter((g) => g.gems.length || g.label)
      .map((g, gi) => {
        const lead = g.gems.findIndex((x) => !x.support);
        const gems = g.gems.map(view);
        return {
          key: `${gi}:${g.label}`,
          label: g.label,
          enabled: g.enabled,
          head: lead >= 0 ? gems[lead] : null,
          rest: gems.filter((_, i) => i !== lead),
        };
      });
  });

  protected readonly hasNew = computed(() => this.groups().some((g) => g.head?.isNew || g.rest.some((r) => r.isNew)));

  protected readonly count = computed(() => {
    const gems = this.stage().groups.flatMap((g) => g.gems);
    const skills = gems.filter((g) => !g.support).length;
    const t = (key: string, n: number) => this.i18n.t(n === 1 ? key + '.one' : key, { n });
    return [t('follow.sum.skills', skills), t('follow.sum.supports', gems.length - skills)].join(' · ');
  });

  constructor() {
    this.gems.load();
  }
}
