import { Injectable, signal } from '@angular/core';
import { bridge, type ChannelStatus } from './bridge';

/** Public channels of the author (Zahduk). */
export const TWITCH_URL = 'https://www.twitch.tv/zahduk';
export const YOUTUBE_URL = 'https://www.youtube.com/@zahduk';
export const DISCORD_URL = 'https://discord.gg/aby2dDHtgt';
/** Donation page (the app is and will stay free; support is optional). */
export const SUPPORT_URL = 'https://livepix.gg/zahduk';
export const GITHUB_URL = 'https://github.com/gucarvalho19/lodestar';
/** Wiki of Guia do Exilado (the base of this fork): Lodestar has no documentation of its own yet. */
export const DOCS_URL = 'https://github.com/zahduk/guia-do-exilado/wiki';

/** Live state for the footer badge; the main process only reads a public JSON (Cloudflare Worker, GitHub as fallback). */
@Injectable({ providedIn: 'root' })
export class ChannelService {
  readonly status = signal<ChannelStatus | null>(null);

  constructor() {
    void bridge.channel.get().then((s) => s && this.status.set(s));
    bridge.channel.onStatus((s) => this.status.set(s));
    void bridge.channel.refresh().then((s) => s && this.status.set(s));
  }

  open(url: string): void {
    void bridge.files.openExternal(url);
  }
}
