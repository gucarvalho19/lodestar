import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';

@Component({
  selector: 'app-lootfilter-help',
  imports: [TPipe, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="help">
      <h2><app-icon name="help" [size]="22" /> {{ 'lf.howTo' | t }}</h2>
      <p>{{ 'lf.help.what' | t }}</p>

      <h3>{{ 'lf.help.stepsTitle' | t }}</h3>
      <ol>
        @for (n of steps; track n) {
          <li>{{ 'lf.help.step' + n | t }}</li>
        }
      </ol>
      <p>{{ 'lf.help.undo' | t }}</p>

      <h3>{{ 'lf.help.syncTitle' | t }}</h3>
      @for (n of sync; track n) {
        <p>{{ 'lf.help.sync' + n | t }}</p>
      }

      <p class="note"><app-icon name="info" [size]="18" /><span>{{ 'lf.help.important' | t }}</span></p>
    </section>
  `,
  styles: `
    .help {
      display: flex;
      flex-direction: column;
      gap: var(--space-sm);
      padding: var(--space-lg) var(--space-xl);
      border: 1px solid var(--line);
      border-radius: var(--radius);
      background: var(--panel);
      color: var(--text-2);
      font-size: var(--fs-md);
      line-height: 1.6;
    }
    h2 {
      display: flex;
      align-items: center;
      gap: var(--space-sm);
      margin: 0;
      font-family: var(--font-title);
      font-size: var(--fs-xl);
      font-weight: 400;
      color: var(--title);
    }
    h3 {
      margin: var(--space-md) 0 0;
      font-family: var(--font-title);
      font-size: var(--fs-lg);
      font-weight: 400;
      color: var(--copper-2);
    }
    p,
    ol {
      margin: 0;
    }
    ol {
      display: flex;
      flex-direction: column;
      gap: var(--space-xs);
      padding-left: 1.4rem;
    }
    .note {
      display: flex;
      align-items: center;
      gap: var(--space-sm);
      padding: var(--space-sm) var(--space-md);
      border-left: 3px solid var(--copper);
      background: var(--panel-2);
      color: var(--text);
    }
  `,
})
export class LootfilterHelpComponent {
  protected readonly steps = [1, 2, 3, 4];
  protected readonly sync = [1, 2, 3, 4];
}
