import { ChangeDetectionStrategy, Component, Input, inject } from '@angular/core';
import { TPipe } from '../i18n/i18n';
import { TWITCH_PATH, YOUTUBE_PATH } from '../ui/brand-paths';
import { IconComponent } from '../ui/icon.component';
import { type Guide } from './guide-types';
import { GuidesState } from './guides.state';

@Component({
  selector: 'app-guide-card',
  host: { style: 'display: contents' },
  imports: [TPipe, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './guide-card.component.html',
  styleUrls: ['./shared.scss', './guide-card.component.scss'],
})
export class GuideCardComponent {
  protected readonly state = inject(GuidesState);
  @Input({ required: true }) g!: Guide;
  protected readonly youtubePath = YOUTUBE_PATH;
  protected readonly twitchPath = TWITCH_PATH;

  protected open(g: Guide): void {
    this.state.openId.set(g.id);
    const stopped = this.state.progress[g.id] ?? 0;
    const resume = stopped > 0 && !this.isDone(g.id);
    this.state.chapter.set(resume ? Math.min(stopped, g.chapters.length - 1) : -1);
    this.state.saved.update((s) => ({ ...s, recent: [g.id, ...s.recent.filter((i) => i !== g.id)].slice(0, 20) }));
  }

  protected started(id: string): boolean {
    return (this.state.progress[id] ?? 0) > 0 && !this.isDone(id);
  }

  protected isDone(id: string): boolean {
    return this.state.saved().done.includes(id);
  }
}
