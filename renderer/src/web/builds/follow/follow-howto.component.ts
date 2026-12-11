import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { ConfigService } from '../../background/config.service';
import { TPipe } from '../../i18n/i18n';
import { keyLabel } from '../../ui/key-label';

@Component({
  selector: 'app-follow-howto',
  imports: [TPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h3>{{ 'follow.how.title' | t }}</h3>
    <ol>
      @for (n of steps; track n) {
        <li>
          <span class="n" aria-hidden="true">{{ n }}</span>
          <div>
            <b>{{ 'follow.how.s' + n | t }}</b>
            <p>{{ 'follow.how.s' + n + '.d' | t: keys() }}</p>
          </div>
        </li>
      }
    </ol>
    <ng-content />
  `,
  styles: `
    :host {
      display: block;
    }
    h3 {
      font-family: var(--font-title);
      font-size: var(--fs-md);
      color: var(--copper-2);
      margin-bottom: var(--space-sm);
    }
    ol {
      list-style: none;
      margin: 0 0 var(--space-md);
      padding: 0;
    }
    li {
      display: flex;
      gap: var(--space-sm);
      padding: var(--space-sm) 0;
      border-top: 1px solid var(--line);
      &:first-child {
        border-top: none;
      }
    }
    .n {
      flex: none;
      width: 1.5rem;
      height: 1.5rem;
      border-radius: 50%;
      display: grid;
      place-items: center;
      font-family: var(--font-title);
      font-size: var(--fs-sm);
      color: #1a1611;
      background: var(--copper);
    }
    b {
      display: block;
      color: var(--title);
      font-weight: 600;
      font-size: var(--fs-sm);
    }
    p {
      margin: 2px 0 0;
      color: var(--muted);
      font-size: var(--fs-xs);
      line-height: 1.45;
    }
  `,
})
export class FollowHowtoComponent {
  private readonly cfg = inject(ConfigService);
  protected readonly steps = [1, 2, 3, 4, 5];
  protected readonly keys = computed(() => ({ key: keyLabel(this.cfg.config().hotkeys.followBuild) }));
}
