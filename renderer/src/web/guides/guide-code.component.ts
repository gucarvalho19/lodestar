import { ChangeDetectionStrategy, Component, Input, inject } from '@angular/core';
import { bridge } from '../background/bridge';
import { DataService } from '../background/data.service';
import { TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { type GuideBlock } from './guide-types';
import { GuidesState } from './guides.state';

@Component({
  selector: 'app-guide-code',
  host: { style: 'display: contents' },
  imports: [TPipe, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './guide-code.component.html',
  styleUrl: './guide-code.component.scss',
})
export class GuideCodeComponent {
  private game = inject(DataService);
  protected readonly state = inject(GuidesState);
  @Input({ required: true }) b!: Extract<GuideBlock, { t: 'code' }>;

  // The search compares with the client text; null = does not exist in Portuguese yet.
  protected patt(b: { pattern: string; patternPt?: string }): string | null {
    if (this.game.namesMode() !== 'pt' || b.patternPt === undefined) return b.pattern;
    return b.patternPt || null;
  }

  protected async copy(pattern: string): Promise<void> {
    if (!(await bridge.clipboard.write(pattern).catch(() => false))) return;
    this.state.copiedPattern.set(pattern);
    // A second copy restarts the time: the first timer must not clear it early.
    if (this.copiedTimer) clearTimeout(this.copiedTimer);
    this.copiedTimer = setTimeout(() => this.state.copiedPattern.set(''), 1600);
  }

  private copiedTimer: ReturnType<typeof setTimeout> | null = null;
}
