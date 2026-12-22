import { Link } from 'react-router';
import { ArrowRightIcon, XIcon } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { useSetRole } from '@/features/build/hooks';
import { useI18n } from '@/i18n/i18n';
import type { BuildRole, BuildRow } from '@/lib/tool-types';
import { cn } from '@/lib/utils';
import { GUIDE_PATH, useOnboardingFacts } from './hooks';
import { countDone, dismissOverview, overviewStep, skipStep, STEPS, useOnboarding } from './state';

/**
 * The one next step of the first-steps guide, on the Overview (D40): what is still missing, why, and the button that
 * does it. Someone who already has part of the path sees only what is missing; with both builds in place it gives way
 * to the comparison. A build of the list with no role can be marked here, without importing anything.
 */
export function NextStep({ selected, onImport, className }: { selected: BuildRow | null; onImport(as: BuildRole): void; className?: string }) {
  const { t } = useI18n();
  const { facts, ready } = useOnboardingFacts();
  const saved = useOnboarding();
  const setRole = useSetRole();
  if (!ready) return null;
  const step = overviewStep(facts, saved);
  if (!step) return null;
  const n = STEPS.indexOf(step) + 1;
  // The build on screen has no role yet: it may be the very build this step asks for.
  const markable = (step === 'reference' || step === 'character') && selected && !selected.role ? selected : null;
  const missing = (['reference', 'character'] as const).filter((r) => !facts[r]);

  return (
    <section aria-label={t('onboarding.next.label')} className={cn('flex items-start gap-3 rounded-xl border border-primary/30 bg-signal-soft/40 p-4', className)}>
      <span aria-hidden className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-[0.8125rem] font-medium text-primary-foreground tabular-nums">
        {n}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="text-[0.6875rem] text-muted-foreground">
          {t('onboarding.next.label')} · {t('onboarding.next.progress', { done: countDone(facts), total: STEPS.length })}
        </p>
        <h2 className="font-medium">{t(`onboarding.next.${step}`)}</h2>
        <p className="max-w-prose text-[0.8125rem] text-muted-foreground">{t(`onboarding.next.${step}.d`)}</p>
        {/* One primary button; what else can be done sits next to it, quieter. */}
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {step === 'reference' || step === 'character' ? (
            <Button size="sm" onClick={() => onImport(step)}>
              {t(`onboarding.next.${step}.go`)} <ArrowRightIcon />
            </Button>
          ) : (
            <Button size="sm" asChild>
              <Link to={{ pathname: GUIDE_PATH, search: `?p=${step}` }}>
                {t(`onboarding.next.${step}.go`)} <ArrowRightIcon />
              </Link>
            </Button>
          )}
          {step === 'ai' && (
            <Button size="sm" variant="outline" onClick={() => skipStep('ai')}>
              {t('onboarding.next.ai.skip')}
            </Button>
          )}
          <Button size="sm" variant="ghost" asChild>
            <Link to={GUIDE_PATH}>{t('onboarding.next.guide')}</Link>
          </Button>
        </div>
        {markable && (
          <div className="mt-1 flex flex-wrap items-center gap-2 text-[0.8125rem]">
            <span className="text-muted-foreground">{t('onboarding.next.markHint', { name: markable.name })}</span>
            {missing.map((role) => (
              <Button key={role} size="xs" variant="outline" disabled={setRole.isPending} onClick={() => setRole.mutate({ build: markable, role })}>
                {t(`onboarding.next.mark.${role}`)}
              </Button>
            ))}
          </div>
        )}
      </div>
      <Button size="icon-sm" variant="ghost" className="shrink-0" aria-label={t('onboarding.next.dismiss')} title={t('onboarding.next.dismiss')} onClick={dismissOverview}>
        <XIcon />
      </Button>
    </section>
  );
}
