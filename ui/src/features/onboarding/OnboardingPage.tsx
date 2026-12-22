import { useEffect, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { ArrowLeftIcon, ArrowRightIcon, CheckIcon, InfoIcon } from '@/components/icons';
import type { Status } from '@ipc/copilot';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorState, Page } from '@/components/page';
import { useSetRole } from '@/features/build/hooks';
import { ImportPanel } from '@/features/build/ImportPanel';
import { setImportReportOpen, useImportReport } from '@/features/build/import-report';
import { PlannerImportReport } from '@/features/build/PlannerReport';
import { ReferenceCompare } from '@/features/build/ReferenceCompare';
import { RoleBadge, ToolErrorState } from '@/features/build/shared';
import { AiStep } from '@/features/settings/AiStep';
import { PobBlock } from '@/features/settings/PobBlock';
import { useI18n } from '@/i18n/i18n';
import type { BuildRole, BuildRow } from '@/lib/tool-types';
import { cn } from '@/lib/utils';
import { useOnboardingFacts } from './hooks';
import { isStep, markSeen, openingStep, resumeStep, skipStep, STEPS, stepState, useOnboarding, type Facts, type StepId } from './state';

/**
 * #/primeiros-passos: the first-steps guide (D40). PoB2, the AI (optional), the reference build, the player's own
 * character and the first comparison, each with why it exists. Opened by the app on a first use, by the Overview's
 * "next step" and from Help. A step that is already done shows what is in place; any step can be left for later and
 * the list on the left goes to any of them. `?p=<step>` opens at one step; without it, at what is missing.
 */
export function OnboardingPage() {
  const { t } = useI18n();
  const [params, setParams] = useSearchParams();
  const { facts, ready, status, list, reference, character, unassigned } = useOnboardingFacts();
  const saved = useOnboarding();
  const asked = params.get('p');
  const [opening, setOpening] = useState<StepId | null>(null);
  // Opening the guide counts as seen: from here on the app does not open it by itself.
  useEffect(() => {
    markSeen();
  }, []);

  // Where to open without `?p=` is decided once, when the facts arrive: finishing a step must not move the player
  // without a click. With `?p=` the address is the step, so a link from anywhere in the app lands on it.
  if (opening === null && ready) setOpening(openingStep(facts, saved));
  const step = isStep(asked) ? asked : (opening ?? 'pob');
  const index = STEPS.indexOf(step);
  const go = (next: StepId) => setParams({ p: next }, { replace: true });
  const forward = () => {
    const next = STEPS[index + 1];
    if (next) go(next);
  };
  const state = stepState(step, facts, saved);
  const s = status.data;

  return (
    <Page title={t('onboarding.title')} sub={t('onboarding.sub')}>
      {status.isError ? (
        <ErrorState error={status.error} onRetry={() => void status.refetch()} className="max-w-3xl" />
      ) : list.isError ? (
        <ToolErrorState error={list.error} onRetry={() => void list.refetch()} className="max-w-3xl" />
      ) : !ready || !s || (opening === null && !isStep(asked)) ? (
        <div className="grid max-w-5xl grid-cols-[200px_minmax(0,1fr)] gap-8">
          <div className="flex flex-col gap-2">
            {STEPS.map((id) => (
              <Skeleton key={id} className="h-10" />
            ))}
          </div>
          <Skeleton className="h-72 rounded-xl" />
        </div>
      ) : (
        <div className="grid max-w-5xl grid-cols-[200px_minmax(0,1fr)] gap-8">
          <nav aria-label={t('onboarding.steps')} className="sticky top-0 self-start">
            <ol className="flex flex-col gap-1">
              {STEPS.map((id, i) => {
                const st = stepState(id, facts, saved);
                const active = id === step;
                return (
                  <li key={id}>
                    <button
                      type="button"
                      aria-current={active ? 'step' : undefined}
                      onClick={() => go(id)}
                      className={cn(
                        'flex w-full items-start gap-2.5 rounded-md px-2.5 py-2 text-left transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                        active && 'bg-accent',
                      )}
                    >
                      <span
                        aria-hidden
                        className={cn(
                          'mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border text-[0.6875rem] tabular-nums',
                          st === 'done' ? 'border-gain/50 text-gain' : active ? 'border-primary bg-primary text-primary-foreground' : 'border-border-strong text-muted-foreground',
                        )}
                      >
                        {st === 'done' ? <CheckIcon className="size-3" /> : i + 1}
                      </span>
                      <span className="min-w-0">
                        <span className={cn('block text-[0.8125rem]', active ? 'font-medium' : 'text-foreground/80')}>{t(`onboarding.step.${id}`)}</span>
                        <span className="block text-[0.6875rem] text-subtle-foreground">{t(`onboarding.state.${st}`)}</span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
          </nav>

          <div className="flex min-w-0 flex-col gap-4">
            <div>
              <p className="text-[0.6875rem] text-subtle-foreground tabular-nums">{t('onboarding.stepOf', { n: index + 1, total: STEPS.length })}</p>
              <h2 className="text-xl font-semibold tracking-tight">{t(`onboarding.step.${step}`)}</h2>
              <p className="mt-1 max-w-prose text-[0.8125rem] text-muted-foreground">{t(`onboarding.${step}.why`)}</p>
            </div>

            {step === 'pob' && <PobStep status={s} done={facts.pob} onSaved={() => go('ai')} />}
            {step === 'ai' && (
              <AiPart
                status={s}
                done={facts.ai}
                onDone={() => {
                  resumeStep('ai');
                  go('reference');
                }}
                onSkip={() => {
                  skipStep('ai');
                  go('reference');
                }}
              />
            )}
            {step === 'reference' && <RoleStep kind="reference" facts={facts} current={reference} unassigned={unassigned} onGoPob={() => go('pob')} />}
            {step === 'character' && <RoleStep kind="character" facts={facts} current={character} unassigned={unassigned} onGoPob={() => go('pob')} />}
            {step === 'compare' &&
              (facts.reference && facts.character ? (
                <ReferenceCompare />
              ) : (
                <div className="flex flex-col gap-2">
                  {!facts.reference && <Missing text={t('onboarding.compare.needReference')} action={t('onboarding.compare.goReference')} onClick={() => go('reference')} />}
                  {!facts.character && <Missing text={t('onboarding.compare.needCharacter')} action={t('onboarding.compare.goCharacter')} onClick={() => go('character')} />}
                </div>
              ))}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
              <div>
                {index > 0 && (
                  <Button size="sm" variant="ghost" onClick={() => go(STEPS[index - 1]!)}>
                    <ArrowLeftIcon /> {t('onboarding.back')}
                  </Button>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {step === 'compare' ? (
                  <Button size="sm" asChild>
                    <Link to="/copilot">
                      {t('onboarding.finish')} <ArrowRightIcon />
                    </Link>
                  </Button>
                ) : state === 'done' ? (
                  <Button size="sm" onClick={forward}>
                    {t('onboarding.next')} <ArrowRightIcon />
                  </Button>
                ) : (
                  // The AI step has its own "go on without AI" next to the form.
                  step !== 'ai' && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        skipStep(step);
                        forward();
                      }}
                    >
                      {t('onboarding.skip')}
                    </Button>
                  )
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </Page>
  );
}

function Done({ children, extra }: { children: ReactNode; extra?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-gain/30 bg-gain-soft px-3 py-2 text-[0.8125rem]">
      <CheckIcon className="size-3.5 shrink-0 text-gain" />
      <span className="min-w-0 flex-1">{children}</span>
      {extra}
    </div>
  );
}

function Missing({ text, action, onClick }: { text: string; action: string; onClick(): void }) {
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border px-3 py-2 text-[0.8125rem]">
      <InfoIcon className="size-3.5 shrink-0 text-primary" />
      <span className="min-w-0 flex-1">{text}</span>
      <Button size="xs" onClick={onClick}>
        {action}
      </Button>
    </div>
  );
}

function PobStep({ status, done, onSaved }: { status: Status; done: boolean; onSaved(): void }) {
  const { t } = useI18n();
  return (
    <div className="flex flex-col gap-3">
      {done && <Done>{t('onboarding.pob.done', { v: status.pob?.version ?? t('settings.pob.versionUnknown') })}</Done>}
      <div className="flex flex-col gap-4 rounded-xl border bg-card p-5">
        <PobBlock status={status} compact onSaved={onSaved} />
        <p className="text-xs text-muted-foreground">{t('settings.first.pob.egress')}</p>
      </div>
    </div>
  );
}

function AiPart({ status, done, onDone, onSkip }: { status: Status; done: boolean; onDone(): void; onSkip(): void }) {
  const { t } = useI18n();
  if (done) {
    return (
      <Done
        extra={
          <Button size="xs" variant="outline" asChild>
            <Link to="/configuracoes?s=copilot">{t('about.openSettings')}</Link>
          </Button>
        }
      >
        {t('onboarding.ai.done', { p: t(`settings.provider.${status.config.provider}`) })} {t('onboarding.ai.change')}
      </Done>
    );
  }
  return (
    <div className="rounded-xl border bg-card p-5">
      <AiStep status={status} onDone={onDone} onSkip={onSkip} />
    </div>
  );
}

/** Steps 3 and 4: the build that has the role, or how to bring it (mark one of the list, or import by role). */
function RoleStep({
  kind: role,
  facts,
  current,
  unassigned,
  onGoPob,
}: {
  kind: BuildRole;
  facts: Facts;
  current: BuildRow | null;
  unassigned: BuildRow[];
  onGoPob(): void;
}) {
  const { t, tn } = useI18n();
  const setRole = useSetRole();
  const [changing, setChanging] = useState(false);
  const report = useImportReport();
  const stages = current?.planner?.stages.length ?? 0;
  const open = !current || changing;
  return (
    <div className="flex flex-col gap-3">
      {current && (
        <Done
          extra={
            !changing && (
              <Button size="xs" variant="outline" onClick={() => setChanging(true)}>
                {t(`onboarding.${role}.replace`)}
              </Button>
            )
          }
        >
          <span className="flex flex-wrap items-center gap-2">
            {t(`onboarding.${role}.done`, { name: current.name })}
            <RoleBadge role={current.role} />
            {role === 'reference' && <span className="text-xs text-muted-foreground">{stages > 0 ? tn('onboarding.reference.stages', stages) : t('onboarding.reference.noStages')}</span>}
          </span>
        </Done>
      )}
      {/* What the import that just ran took and left out, folded to one line: the step stays here until "Continue". */}
      {current && !changing && report?.result.build.id === current.id && <PlannerImportReport />}
      {!facts.pob && <Missing text={t('onboarding.pob.missing')} action={t('onboarding.pob.go')} onClick={onGoPob} />}
      {open && unassigned.length > 0 && (
        <div className="flex flex-col gap-2 rounded-lg border px-3 py-2.5">
          <p className="text-[0.8125rem] text-muted-foreground">{t(`onboarding.${role}.pick`)}</p>
          <div className="flex flex-wrap gap-2">
            {unassigned.map((b) => (
              <Button key={b.id} size="sm" variant="outline" disabled={setRole.isPending} onClick={() => setRole.mutate({ build: b, role }, { onSuccess: () => setChanging(false) })}>
                {t('onboarding.use', { name: b.name })}
              </Button>
            ))}
          </div>
        </div>
      )}
      {open && (
        <ImportPanel
          as={role}
          lockAs
          onImported={() => {
            // Stay on the step: it now shows the build that came in, and "Continue" is the one button to press.
            setChanging(false);
            setImportReportOpen(false);
          }}
        />
      )}
    </div>
  );
}
