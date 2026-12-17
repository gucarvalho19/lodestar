import { useSearchParams } from 'react-router';
import { MonitorIcon, MoonIcon, SunIcon } from 'lucide-react';
import { Label } from '@/components/ui/label';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Page, Section } from '@/components/page';
import { useTheme, type ThemeChoice } from '@/app/theme';
import { useI18n } from '@/i18n/i18n';
import { cn } from '@/lib/utils';

/** Sections of #/configuracoes; `?s=` picks one (the main process opens ?s=copilot). */
const SECTIONS = [
  { id: 'copilot', label: 'set.nav.copilot' },
  { id: 'interface', label: 'set.nav.interface' },
  { id: 'version', label: 'set.nav.version' },
] as const;

/**
 * Phase 1: the frame and the interface section (theme, language). Provider, keys, PoB2 folder, PoE2DB, Jev and
 * updates are built here by the settings worker (see README.md).
 */
export function SettingsPage() {
  const { t, lang, setLang } = useI18n();
  const { choice, setChoice } = useTheme();
  const [params, setParams] = useSearchParams();
  const current = SECTIONS.find((s) => s.id === params.get('s'))?.id ?? 'copilot';

  return (
    <Page title={t('nav.settings')} sub={t('ui.settings.sub')}>
      <div className="grid max-w-4xl grid-cols-[180px_1fr] gap-8">
        <nav className="flex flex-col gap-0.5">
          {SECTIONS.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setParams({ s: s.id })}
              className={cn(
                'rounded-md px-2.5 py-1.5 text-left text-[0.8125rem] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground',
                current === s.id && 'bg-accent font-medium text-foreground',
              )}
            >
              {t(s.label)}
            </button>
          ))}
        </nav>

        {current === 'interface' ? (
          <div className="flex flex-col gap-6">
            <Section title={t('ui.theme')}>
              <ToggleGroup type="single" variant="outline" value={choice} onValueChange={(v) => v && setChoice(v as ThemeChoice)} className="w-fit">
                <ToggleGroupItem value="light">
                  <SunIcon /> {t('ui.theme.light')}
                </ToggleGroupItem>
                <ToggleGroupItem value="dark">
                  <MoonIcon /> {t('ui.theme.dark')}
                </ToggleGroupItem>
                <ToggleGroupItem value="system">
                  <MonitorIcon /> {t('ui.theme.system')}
                </ToggleGroupItem>
              </ToggleGroup>
            </Section>
            <Section title={<Label>{t('set.nav.interface')}</Label>}>
              <ToggleGroup type="single" variant="outline" value={lang} onValueChange={(v) => v && setLang(v as 'pt-BR' | 'en')} className="w-fit">
                <ToggleGroupItem value="pt-BR">Português (Brasil)</ToggleGroupItem>
                <ToggleGroupItem value="en">English</ToggleGroupItem>
              </ToggleGroup>
            </Section>
          </div>
        ) : (
          <div className="flex min-h-[280px] flex-col items-center justify-center gap-1 rounded-xl border border-dashed text-center">
            <p className="font-medium">{t('ui.placeholder')}</p>
            <p className="text-xs text-muted-foreground">{t('ui.placeholder.owner', { dir: 'ui/src/features/settings' })}</p>
          </div>
        )}
      </div>
    </Page>
  );
}
