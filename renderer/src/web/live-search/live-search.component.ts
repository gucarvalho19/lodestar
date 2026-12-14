import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { bridge, type LiveListing, type LiveSearchInfo, type LiveState, type TradeAuthState } from '../background/bridge';
import { ConfigService } from '../background/config.service';
import { I18n, TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { keyLabel } from '../ui/key-label';
import { clock, playDing } from './live-view';

const NOTE_MS = 3000;

// Ferramentas › Busca ao vivo. Browser test: #/ferramentas?tab=live&demo=1.
@Component({
  selector: 'app-live-search',
  imports: [FormsModule, TPipe, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './live-search.component.html',
  styleUrl: './live-search.component.scss',
})
export class LiveSearchComponent {
  private cfg = inject(ConfigService);
  private i18n = inject(I18n);

  protected readonly st = signal<LiveState>({ searches: [], found: [], max: 3, runMs: 30 * 60 * 1000, warnMs: 2 * 60 * 1000 });
  protected readonly auth = signal<TradeAuthState | null>(null);
  protected readonly authBusy = signal(false);
  protected readonly url = signal('');
  protected readonly name = signal('');
  protected readonly busy = signal('');
  protected readonly error = signal('');
  protected readonly note = signal<{ key: string; text: string; bad: boolean } | null>(null);
  protected readonly now = signal(Date.now());
  protected readonly filter = signal('');

  protected readonly full = computed(() => this.st().searches.length >= this.st().max);
  protected readonly live = computed(() => this.cfg.config().live);
  protected readonly key = computed(() => keyLabel(this.cfg.config().hotkeys.liveSearch));
  protected readonly activeN = computed(() => this.st().searches.filter((s) => s.status !== 'paused').length);
  // A removed search falls back to all, in the list and in the select.
  protected readonly filterId = computed(() => (this.st().searches.some((s) => s.id === this.filter()) ? this.filter() : ''));
  protected readonly shown = computed(() => {
    const id = this.filterId();
    return id ? this.st().found.filter((f) => f.searchId === id) : this.st().found;
  });
  protected readonly clock = clock;
  private noteTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    const timer = setInterval(() => this.now.set(Date.now()), 1000);
    const off = bridge.live.onState((s) => this.st.set(s));
    inject(DestroyRef).onDestroy(() => {
      clearInterval(timer);
      off();
      if (this.noteTimer) clearTimeout(this.noteTimer);
    });
    void bridge.live.state().then((r) => r.ok && this.st.set(r.data));
    void this.loadAuth(false);
  }

  private async loadAuth(force: boolean): Promise<void> {
    const r = await bridge.price.authStatus(force);
    this.auth.set(r.ok ? r.data : null);
  }

  protected async login(): Promise<void> {
    this.authBusy.set(true);
    try {
      const r = await bridge.price.login();
      if (r.ok) this.auth.set(r.data);
    } finally {
      this.authBusy.set(false);
    }
  }

  protected async logout(): Promise<void> {
    this.authBusy.set(true);
    try {
      const r = await bridge.price.logout();
      if (r.ok) this.auth.set(r.data);
    } finally {
      this.authBusy.set(false);
    }
  }

  protected async add(): Promise<void> {
    const url = this.url().trim();
    if (!url || this.busy()) return;
    this.busy.set('add');
    this.error.set('');
    try {
      const r = await bridge.live.addLink(url, this.name().trim());
      if (!r.ok) return this.error.set(r.error);
      this.st.set(r.data);
      this.url.set('');
      this.name.set('');
    } finally {
      this.busy.set('');
    }
  }

  private flash(key: string, text: string, bad: boolean): void {
    this.note.set({ key, text, bad });
    if (this.noteTimer) clearTimeout(this.noteTimer);
    this.noteTimer = setTimeout(() => this.note.set(null), NOTE_MS);
  }

  protected async renew(s: LiveSearchInfo): Promise<void> {
    if (this.busy()) return;
    this.busy.set(s.id);
    try {
      const r = await bridge.live.renew(s.id);
      if (r.ok) this.st.set(r.data);
      else this.flash(s.id, r.error, true);
    } finally {
      this.busy.set('');
    }
  }

  protected async remove(s: LiveSearchInfo): Promise<void> {
    const r = await bridge.live.remove(s.id);
    if (r.ok) this.st.set(r.data);
  }

  protected openSite(url: string): void {
    void bridge.files.openExternal(url);
  }

  protected async clear(): Promise<void> {
    const r = await bridge.live.clearFound();
    if (r.ok) this.st.set(r.data);
  }

  protected async travel(f: LiveListing): Promise<void> {
    if (this.busy()) return;
    this.busy.set(f.key);
    try {
      const r = await bridge.live.travel(f.key);
      if (!r.ok) this.flash(f.key, r.error, true);
      else this.flash(f.key, this.i18n.t(r.data.success ? 'live.sent.travel' : 'live.sent.travelNo'), !r.data.success);
    } finally {
      this.busy.set('');
    }
  }

  protected async whisper(f: LiveListing): Promise<void> {
    if (this.busy()) return;
    this.busy.set(f.key);
    try {
      const r = await bridge.live.whisper(f.key);
      this.flash(f.key, r.ok ? this.i18n.t('live.sent.whisper') : r.error, !r.ok);
    } finally {
      this.busy.set('');
    }
  }

  // Share of the 30 minutes still left (empty when paused).
  protected progress(s: LiveSearchInfo): number {
    if (s.status === 'paused' || !s.expiresAt) return 0;
    return Math.min(100, (this.left(s.expiresAt) / this.st().runMs) * 100);
  }

  protected ending(s: LiveSearchInfo): boolean {
    return s.status !== 'paused' && !!s.expiresAt && this.left(s.expiresAt) <= this.st().warnMs;
  }

  protected siteOf(f: LiveListing): string {
    return this.st().searches.find((s) => s.id === f.searchId)?.url ?? '';
  }

  protected left(at: number): number {
    return Math.max(0, at - this.now());
  }

  protected ago(at: number): string {
    const s = Math.max(0, Math.round((this.now() - at) / 1000));
    return s < 60 ? this.i18n.t('live.agoS', { n: s }) : this.i18n.t('live.agoM', { n: Math.floor(s / 60) });
  }

  protected setCard(on: boolean): void {
    this.cfg.patch('live', { card: on });
  }

  protected setSound(on: boolean): void {
    this.cfg.patch('live', { sound: on });
  }

  protected setVolume(v: number): void {
    const volume = Math.max(0, Math.min(1, Number(v) || 0));
    this.cfg.patch('live', { volume });
    playDing(volume);
  }

  protected testSound(): void {
    playDing(this.live()?.volume ?? 0.6);
  }
}
