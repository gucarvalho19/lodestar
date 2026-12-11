import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { bridge } from '../background/bridge';
import { DISCORD_URL, DOCS_URL } from '../background/channel.service';
import { ConfigService } from '../background/config.service';
import { I18n, TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { SideNavComponent, SideNavItem } from '../ui/side-nav.component';
import { HELP_EN } from './help-content.en';
import { HELP_PT } from './help-content.pt';
import { HelpDemoComponent } from './help-demo.component';
import { blockText, helpSegments, plain, type Seg } from './help-text';
import type { HelpSection } from './help-types';
import { hotkeyState, type HotkeyId } from '../ui/hotkey-state';

interface Hit {
  section: HelpSection;
  snippet: string;
}

const fold = (s: string): string => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

@Component({
  selector: 'app-help',
  imports: [NgTemplateOutlet, SideNavComponent, TPipe, IconComponent, HelpDemoComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './help.component.html',
  styleUrl: './help.component.scss',
})
export class HelpComponent {
  private i18n = inject(I18n);
  private cfg = inject(ConfigService);
  private router = inject(Router);

  protected readonly sections = computed(() => (this.i18n.lang() === 'en' ? HELP_EN : HELP_PT));
  protected readonly activeId = signal('inicio');
  protected readonly query = signal('');
  // Shorter queries match almost everything, so the page stays on the open section.
  protected readonly searching = computed(() => fold(this.query().trim()).length >= 2);

  protected readonly active = computed(() => this.sections().find((s) => s.id === this.activeId()) ?? this.sections()[0]);
  protected readonly index = computed(() => this.sections().indexOf(this.active()));
  protected readonly prev = computed(() => this.sections()[this.index() - 1]);
  protected readonly next = computed(() => this.sections()[this.index() + 1]);

  protected readonly items = computed<SideNavItem[]>(() =>
    this.sections().map((s) => ({ id: s.id, icon: s.icon, label: s.title, section: 'help.group.' + s.group })),
  );

  protected readonly hits = computed<Hit[]>(() => {
    if (!this.searching()) return [];
    const q = fold(this.query().trim());
    const out: Hit[] = [];
    for (const section of this.sections()) {
      const texts = [section.title, section.intro, ...section.blocks.map(blockText)].map((t) => plain(t, (id) => this.key(id).text)).filter(Boolean);
      const found = texts.find((t) => fold(t).includes(q));
      if (found) out.push({ section, snippet: found });
    }
    return out;
  });

  constructor() {
    inject(ActivatedRoute)
      .queryParamMap.pipe(takeUntilDestroyed(inject(DestroyRef)))
      .subscribe((p) => {
        const s = p.get('s');
        if (s && this.sections().some((x) => x.id === s)) this.activeId.set(s);
      });
  }

  protected open(id: string): void {
    this.activeId.set(id);
    this.query.set('');
    document.querySelector('.help-main')?.scrollTo({ top: 0 });
  }

  protected segs(text: string): Seg[] {
    return helpSegments(text);
  }

  protected key(id: string): { text: string; on: boolean } {
    const { keys, state } = hotkeyState(this.cfg.config(), id as HotkeyId);
    if (state === 'off') return { text: this.i18n.t('help.off'), on: false };
    if (state === 'unset') return { text: this.i18n.t('help.unset'), on: false };
    return { text: keys, on: true };
  }

  protected go(route: string): void {
    void this.router.navigateByUrl(route);
  }

  protected url(kind: 'discord' | 'docs'): void {
    void bridge.files.openExternal(kind === 'discord' ? DISCORD_URL : DOCS_URL);
  }
}
