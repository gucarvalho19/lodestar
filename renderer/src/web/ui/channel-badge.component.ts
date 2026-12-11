import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { ChannelService, DISCORD_URL, TWITCH_URL, YOUTUBE_URL } from '../background/channel.service';
import { DISCORD_PATH, TWITCH_PATH, YOUTUBE_PATH } from './brand-paths';
import { I18n, TPipe } from '../i18n/i18n';

@Component({
  selector: 'app-channel-badge',
  imports: [TPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './channel-badge.component.html',
  styleUrl: './channel-badge.component.scss',
})
export class ChannelBadgeComponent {
  protected ch = inject(ChannelService);
  private i18n = inject(I18n);
  protected readonly discordPath = DISCORD_PATH;
  protected readonly discordUrl = DISCORD_URL;
  protected readonly twitchPath = TWITCH_PATH;
  protected readonly youtubePath = YOUTUBE_PATH;
  protected readonly twitchUrl = TWITCH_URL;
  protected readonly youtubeUrl = YOUTUBE_URL;

  protected readonly tip = computed(() => {
    const s = this.ch.status();
    if (!s?.live) return '';
    const parts = [s.title, s.game, s.viewers ? this.i18n.t('channel.viewers', { n: s.viewers }) : ''].filter(Boolean);
    return parts.join(' · ');
  });
}
