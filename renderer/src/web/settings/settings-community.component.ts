import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { DISCORD_URL, TWITCH_URL, YOUTUBE_URL } from '../background/channel.service';
import { PARTNERS, type Partner, type PartnerLink } from '../background/partners';
import { TPipe } from '../i18n/i18n';
import { DISCORD_PATH, TWITCH_PATH, YOUTUBE_PATH } from '../ui/brand-paths';
import { EmblemComponent } from '../ui/emblem.component';
import { IconComponent } from '../ui/icon.component';
import { SettingsState } from './settings.state';

@Component({
  selector: 'app-settings-community',
  imports: [TPipe, IconComponent, EmblemComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display: contents' },
  templateUrl: './settings-community.component.html',
  styleUrl: './settings-sections.scss',
})
export class SettingsCommunityComponent {
  protected readonly state = inject(SettingsState);
  protected readonly partners = PARTNERS;
  protected readonly links = [
    { kind: 'youtube', label: 'YouTube', url: YOUTUBE_URL, path: YOUTUBE_PATH },
    { kind: 'twitch', label: 'Twitch', url: TWITCH_URL, path: TWITCH_PATH },
    { kind: 'discord', label: 'Discord', url: DISCORD_URL, path: DISCORD_PATH },
  ];
  protected readonly discordUrl = DISCORD_URL;
  protected readonly discordPath = DISCORD_PATH;

  protected readonly brand: Record<PartnerLink['kind'], { label: string; path: string }> = {
    twitch: { label: 'Twitch', path: TWITCH_PATH },
    youtube: { label: 'YouTube', path: YOUTUBE_PATH },
  };

  protected initial(p: Partner): string {
    return p.name.trim().charAt(0).toUpperCase();
  }

  protected open(url: string): void {
    if (url) this.state.openUrl(url);
  }
}
