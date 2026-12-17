import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { CheckIcon, ExternalLinkIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Kbd, KbdGroup } from '@/components/ui/kbd';
import { Page, Section } from '@/components/page';
import { useI18n } from '@/i18n/i18n';
import { bridge } from '@/lib/bridge';
import { LogoMark } from '@/app/shell/Logo';

/** Required by GGG's rules for tools (docs/pesquisa/apis-oficiais-poe2.md §7): keep it visible, in English. */
export const GGG_DISCLAIMER = "This product isn't affiliated with or endorsed by Grinding Gear Games in any way.";
const REPO = 'https://github.com/gucarvalho19/lodestar';

/** #/ajuda. Phase 1 content is the real one; the settings worker may extend it. */
export function HelpPage() {
  const { t } = useI18n();
  const update = useQuery({ queryKey: ['update', 'status'], queryFn: () => bridge.update.get() });
  const open = (url: string) => void bridge.files.openExternal(url);

  return (
    <Page title={t('nav.about')} sub={t('about.purpose')}>
      <div className="flex max-w-3xl flex-col gap-8">
        <div className="flex items-center gap-3">
          <span className="flex size-10 items-center justify-center rounded-lg border bg-card">
            <LogoMark className="size-6 text-primary" />
          </span>
          <div>
            <p className="font-semibold">Lodestar</p>
            <p className="text-xs text-muted-foreground tabular-nums">{t('ui.about.version', { v: update.data?.current ?? '—' })}</p>
          </div>
        </div>

        <p className="text-[0.9375rem]">{t('about.numbers')}</p>

        <Section title={t('about.startTitle')}>
          <ol className="flex flex-col gap-2">
            {['about.step.pob', 'about.step.provider', 'about.step.build', 'about.step.ask'].map((k, i) => (
              <li key={k} className="flex gap-3 rounded-lg border bg-card px-3 py-2.5">
                <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-signal-soft text-[0.6875rem] font-medium text-primary tabular-nums">{i + 1}</span>
                <span>{t(k)}</span>
              </li>
            ))}
          </ol>
          <Button asChild variant="outline" size="sm" className="w-fit">
            <Link to="/configuracoes?s=copilot">{t('about.openSettings')}</Link>
          </Button>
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
            <dt>
              <KbdGroup>
                <Kbd>Ctrl</Kbd>
                <Kbd>K</Kbd>
              </KbdGroup>
            </dt>
            <dd>{t('ui.kbd.palette')}</dd>
            <dt>
              <KbdGroup>
                <Kbd>Ctrl</Kbd>
                <Kbd>J</Kbd>
              </KbdGroup>
            </dt>
            <dd>{t('ui.kbd.agent')}</dd>
          </dl>
        </Section>

        <Section title={t('about.credits')}>
          <p className="text-[0.8125rem]">{t('about.fork')}</p>
          <p className="text-[0.8125rem]">{t('about.pob')}</p>
          <div className="flex flex-wrap gap-2">
            {[
              ['about.repo', REPO],
              ['about.license', `${REPO}/blob/main/LICENSE`],
              ['about.notice', `${REPO}/blob/main/NOTICE.md`],
            ].map(([k, url]) => (
              <Button key={k} variant="outline" size="sm" onClick={() => open(url!)}>
                {t(k!)} <ExternalLinkIcon />
              </Button>
            ))}
          </div>
        </Section>

        <footer className="border-t pt-4 text-xs text-muted-foreground">
          <p>{t('about.ggg')}</p>
          <p lang="en" className="mt-1 font-medium text-foreground/80">
            {GGG_DISCLAIMER}
          </p>
        </footer>
      </div>
    </Page>
  );
}
