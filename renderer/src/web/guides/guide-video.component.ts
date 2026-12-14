import { ChangeDetectionStrategy, Component, Input } from '@angular/core';
import { bridge } from '../background/bridge';
import { YOUTUBE_PATH } from '../ui/brand-paths';
import { type GuideBlock } from './guide-types';

@Component({
  selector: 'app-guide-video',
  host: { style: 'display: contents' },
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './guide-video.component.html',
  styleUrl: './guide-video.component.scss',
})
export class GuideVideoComponent {
  protected readonly youtubePath = YOUTUBE_PATH;
  @Input({ required: true }) b!: Extract<GuideBlock, { t: 'video' }>;

  protected open(): void {
    void bridge.files.openExternal(this.b.url);
  }
}
