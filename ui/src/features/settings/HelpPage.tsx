import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { CheckIcon, ExternalLinkIcon, InfoIcon } from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Kbd, KbdGroup } from '@/components/ui/kbd';
import { Page, Section } from '@/components/page';
import { useI18n } from '@/i18n/i18n';
import { bridge } from '@/lib/bridge';
import { LogoMark } from '@/app/shell/Logo';
import { UPDATE_KEY } from './lib';
import { POB_URL } from './PobBlock';

/** Required by GGG's rules for tools (docs/pesquisa/apis-oficiais-poe2.md §7): keep it visible, in English. */
export const GGG_DISCLAIMER = "This product isn't affiliated with or endorsed by Grinding Gear Games in any way.";
const REPO = 'https://github.com/gucarvalho19/lodestar';

const SOURCES: { name: string; desc: string; url: string; kind: 'local' | 'optional' | null }[] = [
  { name: 'Path of Building Community (PoE2)', desc: 'settings.help.src.pob', url: POB_URL, kind: 'local' },
  { name: 'poe.ninja', desc: 'settings.help.src.ninja', url: 'https://poe.ninja/', kind: null },
  { name: 'Path of Exile 2 Wiki', desc: 'settings.help.src.wiki', url: 'https://www.poe2wiki.net/', kind: 'optional' },
  { name: 'RePoE (repoe-fork)', desc: 'settings.help.src.repoe', url: 'https://repoe-fork.github.io/poe2/', kind: 'optional' },
  { name: 'PoE2DB · Firecrawl', desc: 'settings.help.src.poe2db', url: 'https://poe2db.tw/', kind: 'optional' },
  { name: 'Jev · TypeSafe', desc: 'settings.help.src.jev', url: 'https://docs.typesafe.ai/introduction', kind: 'optional' },
];

const KEYS: { keys: string[]; label: string }[] = [
  { keys: ['Ctrl', 'K'], label: 'ui.kbd.palette' },
  { keys: ['Ctrl', 'J'], label: 'ui.kbd.agent' },
  { keys: ['Ctrl', 'F'], label: 'settings.help.kbd.search' },
  { keys: ['Enter'], label: 'settings.help.kbd.submit' },
  { keys: ['Ctrl', 'Enter'], label: 'settings.help.kbd.newline' },
  { keys: ['Esc'], label: 'settings.help.kbd.close' },
];

/** #/ajuda: what the Build Lab is, how to start, shortcuts, data sources and licenses, and GGG's notice, always shown. */
export function HelpPage() {
  const { t } = useI18n();
  const update = useQuery({ queryKey: UPDATE_KEY, queryFn: () => bridge.update.get() });
  const open = (url: string) => void bridge.files.openExternal(url);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1">
        <Page title={t('nav.about')} sub={t('about.purpose')}>
          <div className="flex max-w-3xl flex-col gap-8">
            <div className="flex items-center gap-3">
              <span className="flex size-10 items-center justify-center rounded-lg border bg-card">
                <LogoMark className="size-6 text-primary" />
              </span>
              <div>
                <p className="font-semibold">Lodestar</p>
                <p className="text-xs text-muted-foreground tabular-nums">
                  {t('ui.about.version', { v: update.data?.current ?? '—' })}
                  {update.data && ` · ${t(`update.kind.${update.data.kind}`)}`}
                </p>
              </div>
            </div>

            <Section title={t('settings.help.what')}>
              <p className="text-[0.9375rem]">{t('about.numbers')}</p>
              <ul className="flex flex-col gap-1.5">
                {['settings.help.what.revisions', 'settings.help.what.experiments', 'settings.help.what.unverified'].map((k) => (
                  <li key={k} className="flex items-start gap-2 text-[0.8125rem] text-muted-foreground">
                    <InfoIcon className="mt-0.5 size-3.5 shrink-0 text-primary" />
                    {t(k)}
                  </li>
                ))}
              </ul>
            </Section>

            <Section title={t('about.startTitle')}>
              <ol className="flex flex-col gap-2">
                {['onboarding.help.pob', 'onboarding.help.ai', 'onboarding.help.reference', 'onboarding.help.character', 'onboarding.help.compare'].map((k, i) => (
                  <li key={k} className="flex gap-3 rounded-lg border bg-card px-3 py-2.5">
                    <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-signal-soft text-[0.6875rem] font-medium text-primary tabular-nums">{i + 1}</span>
                    <span>{t(k)}</span>
                  </li>
                ))}
              </ol>
              {/* The guide the app opens on a first use; here it can be opened again at any time (D40). */}
              <div className="flex flex-wrap gap-2">
                <Button asChild size="sm" className="w-fit">
                  <Link to="/primeiros-passos">{t('onboarding.help.open')}</Link>
                </Button>
                <Button asChild variant="outline" size="sm" className="w-fit">
                  <Link to="/configuracoes?s=copilot">{t('about.openSettings')}</Link>
                </Button>
              </div>
            </Section>

            <Section title={t('about.safetyTitle')}>
              <p className="text-muted-foreground">{t('about.safetyIntro')}</p>
              <ul className="grid gap-1.5 sm:grid-cols-2">
                {['about.no.game', 'about.no.memory', 'about.no.screen', 'about.no.automation'].map((k) => (
                  <li key={k} className="flex items-start gap-2 text-[0.8125rem]">
                    <CheckIcon className="mt-0.5 size-3.5 shrink-0 text-gain" />
                    {t(k)}
                  </li>
                ))}
              </ul>
              <p className="text-[0.8125rem] text-muted-foreground">{t('about.privacy')}</p>
            </Section>

            <Section title={t('ui.shortcuts')}>
              <dl className="grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-2 text-[0.8125rem]">
                {KEYS.map((k) => (
                  <div key={k.label} className="contents">
                    <dt>
                      <KbdGroup>
                        {k.keys.map((key) => (
                          <Kbd key={key}>{key}</Kbd>
                        ))}
                      </KbdGroup>
                    </dt>
                    <dd>{t(k.label)}</dd>
                  </div>
                ))}
              </dl>
            </Section>

            <Section title={t('settings.help.sources')}>
              <p className="text-[0.8125rem] text-muted-foreground">{t('settings.help.sources.d')}</p>
              <ul className="divide-y overflow-hidden rounded-xl border bg-card">
                {SOURCES.map((s) => (
                  <li key={s.name} className="flex items-start gap-3 px-3 py-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-2 font-medium">
                        {s.name}
                        {s.kind && (
                          <Badge variant="outline" className="font-normal text-muted-foreground">
                            {t(s.kind === 'local' ? 'settings.help.local' : 'settings.help.optional')}
                          </Badge>
                        )}
                      </p>
                      <p className="mt-0.5 text-[0.8125rem] text-muted-foreground">{t(s.desc)}</p>
                    </div>
                    <Button size="icon-sm" variant="ghost" aria-label={`${s.name} · ${t('settings.help.opensBrowser')}`} title={s.url} onClick={() => open(s.url)}>
                      <ExternalLinkIcon />
                    </Button>
                  </li>
                ))}
              </ul>
            </Section>

            <Section title={t('about.credits')}>
              <p className="text-[0.8125rem]">{t('about.fork')}</p>
              <p className="text-[0.8125rem]">{t('about.pob')}</p>
              <p className="text-[0.8125rem] text-muted-foreground">{t('settings.help.licenses.ui')}</p>
              <div className="flex flex-wrap gap-2">
                {[
                  ['about.repo', REPO],
                  ['about.license', `${REPO}/blob/main/LICENSE`],
                  ['about.notice', `${REPO}/blob/main/NOTICE.md`],
                ].map(([k, url]) => (
                  <Button key={k} variant="outline" size="sm" title={url} onClick={() => open(url!)}>
                    {t(k!)} <ExternalLinkIcon />
                  </Button>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">{t('about.ggg')}</p>
            </Section>
          </div>
        </Page>
      </div>
      {/* Outside the scrolling area, so GGG's notice is always on screen. */}
      <footer className="shrink-0 border-t bg-background px-6 py-2.5">
        <p lang="en" className="text-xs font-medium text-foreground/80">
          {GGG_DISCLAIMER}
        </p>
      </footer>
    </div>
  );
}
