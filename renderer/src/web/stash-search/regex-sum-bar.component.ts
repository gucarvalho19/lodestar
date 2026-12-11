import { ChangeDetectionStrategy, Component, input, output, signal } from '@angular/core';
import { TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';

export interface SumChip {
  id: string;
  name: string;
  eq?: boolean;
}

export type SumDone = '' | 'copy' | 'save' | 'star';

@Component({
  selector: 'app-regex-sum-bar',
  host: { style: 'display: contents' },
  imports: [TPipe, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './regex-sum-bar.component.html',
  styleUrls: ['./regex-common.scss', './regex-sum-bar.component.scss'],
})
export class RegexSumBarComponent {
  readonly count = input.required<string>();
  readonly chips = input.required<readonly SumChip[]>();
  readonly text = input.required<string>();
  readonly over = input(false);
  readonly limit = input.required<number>();
  readonly hint = input('');
  readonly warn = input('');
  readonly name = input('');
  readonly namePlaceholder = input('');
  readonly done = input<SumDone>('');

  readonly remove = output<string>();
  readonly nameChange = output<string>();
  readonly copy = output<void>();
  readonly save = output<boolean>();

  protected readonly details = signal(false);
}
