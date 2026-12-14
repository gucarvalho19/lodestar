import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';

@Component({
  selector: 'app-coming-soon',
  imports: [TPipe, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page" [class.flat]="embedded()">
      <span class="eyebrow">{{ 'soon.eyebrow' | t }}</span>
      <div class="copper-rule"></div>
      <h1>{{ 'soon.' + key() + '.title' | t }}</h1>
      <p class="sub">{{ 'soon.' + key() + '.desc' | t }}</p>
      <div class="card empty">
        <app-icon [name]="icon()" [size]="40" [stroke]="1.3" />
        <b>{{ 'soon.badge' | t }}</b>
        <span>{{ 'soon.hint' | t }}</span>
      </div>
    </div>
  `,
  styles: `
    :host {
      display: block;
    }
    .page {
      padding: 28px clamp(24px, 4vw, 70px) 30px;
      &.flat {
        padding: 0;
      }
    }
    .eyebrow {
      font-family: var(--font-title);
      text-transform: uppercase;
      letter-spacing: 0.3em;
      font-size: var(--fs-sm);
      color: #c9c2b6;
    }
    .copper-rule {
      margin: 10px 0 12px;
      width: 130px;
    }
    h1 {
      font-family: var(--font-body);
      font-size: var(--fs-display);
      font-weight: 600;
      color: #f4ebde;
      margin: 0;
    }
    .sub {
      margin: 8px 0 26px;
      color: var(--muted);
      font-size: var(--fs-md);
    }
    .empty {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 10px;
      padding: 64px 24px;
      text-align: center;
      color: var(--muted);
      app-icon {
        color: var(--copper-2);
      }
      b {
        font-family: var(--font-title);
        text-transform: uppercase;
        letter-spacing: 0.2em;
        color: #e3b07a;
      }
    }
  `,
})
export class ComingSoonComponent {
  private data = inject(ActivatedRoute).snapshot.data;
  readonly feature = input<string>('');
  readonly embedded = input(false);
  protected readonly key = computed(() => this.feature() || (this.data['key'] as string) || 'profit');
  protected readonly icon = computed(() => (this.data['icon'] as string) || (this.feature() === 'craft' ? 'sliders' : 'spark'));
}
