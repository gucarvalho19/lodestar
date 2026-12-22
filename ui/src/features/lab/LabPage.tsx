import { useCallback, useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { ChartScatterIcon, FlaskConicalIcon, GitBranchIcon, GitBranchPlusIcon, Grid3x3Icon, MessageSquareTextIcon, RefreshCwIcon, SquareIcon, Table2Icon } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorState, Page, Section } from '@/components/page';
import { useRegisterCommands, type Command } from '@/app/commands';
import { useI18n } from '@/i18n/i18n';
import { useToolAction } from '@/lib/query';
import { useSelectedBuild } from '@/lib/selection';
import { ExperimentList } from './ExperimentList';
import { LabView, type LabViewRef } from './LabView';
import { ScenarioMatrixList } from './ScenarioMatrix';
import { errorText, labViewSearch, useAskAgent, useExperimentList, useLab, useScenarioMatrixList, viewFromParams } from './hooks';

const STARTERS = ['cp.experiment', 'ui.agent.s2', 'ui.agent.s3'];

/**
 * A build without experiments: what an experiment gives (the board this area draws) and three ways to ask for one.
 * The agent creates experiments (run_experiment), so the buttons hand the sentence to the chat.
 */
function FirstExperiment({ onAsk }: { onAsk(text: string): void }) {
  const { t } = useI18n();
  const { L } = useLab();
  const parts = [
    { icon: Table2Icon, key: 'start.candidates' },
    { icon: ChartScatterIcon, key: 'start.frontier' },
    { icon: GitBranchPlusIcon, key: 'start.keep' },
  ];
  return (
    <section aria-labelledby="lab-start" className="flex flex-col gap-5 rounded-xl border bg-card p-5">
      <div className="flex flex-col gap-1">
        <h2 id="lab-start" className="flex items-center gap-2 text-[0.9375rem] font-semibold tracking-tight">
          <FlaskConicalIcon aria-hidden className="size-4 text-primary" /> {L('start.title')}
        </h2>
        <p className="max-w-prose text-[0.8125rem] text-muted-foreground">{L('start.body')}</p>
      </div>
      <ul className="grid grid-cols-1 gap-3 lg:grid-cols-3">
        {parts.map(({ icon: Icon, key }) => (
          <li key={key} className="flex items-start gap-2 text-[0.8125rem]">
            <Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <span>{L(key)}</span>
          </li>
        ))}
      </ul>
      <div className="flex flex-col gap-2 border-t pt-4">
        <p className="text-xs text-muted-foreground">{L('start.ask')}</p>
        <div className="flex flex-col items-start gap-1.5">
          {STARTERS.map((key, i) => (
            <Button key={key} size="sm" variant={i === 0 ? 'default' : 'outline'} className="h-auto max-w-full justify-start py-1.5 text-left whitespace-normal" onClick={() => onAsk(t(key))}>
              <MessageSquareTextIcon /> {t(key)}
            </Button>
          ))}
        </div>
        <p className="text-[0.6875rem] text-subtle-foreground">{L('start.note')}</p>
      </div>
    </section>
  );
}

/** #/copilot/lab: the experiments of the selected build, and the lab result in focus (from the address). */
export function LabPage() {
  const { t } = useI18n();
  const lab = useLab();
  const { L } = lab;
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { id: build, builds, list } = useSelectedBuild();
  const experiments = useExperimentList(build);
  const matrices = useScenarioMatrixList(build);
  const ask = useAskAgent();
  // `mutate` keeps its identity; the mutation object does not (it would re-register the palette in a loop).
  const { mutate: cancelRun } = useToolAction('cancel_experiment', ['get_experiment']);

  const fromUrl = viewFromParams(params, build);
  const latest = experiments.data?.experiments[0];
  // Nothing in the address: the latest experiment of the build (not written to the address).
  const focus: LabViewRef | null = fromUrl ?? (latest && build ? { type: 'experiment', experiment: latest.id, build } : null);
  const focusKey = focus ? labViewSearch(focus) : '';

  const open = useCallback(
    (view: LabViewRef) => {
      const next = new URLSearchParams(labViewSearch(view));
      if (!next.get('build') && build) next.set('build', build);
      setParams(next);
    },
    [setParams, build],
  );

  const running = experiments.data?.experiments.find((e) => e.status === 'running' || e.status === 'queued');
  const commands = useMemo<Command[]>(() => {
    const out: Command[] = [];
    for (const e of experiments.data?.experiments ?? []) {
      out.push({ id: `lab.open.${e.id}`, label: L('cmd.openExp', { title: e.title || e.id }), keywords: [e.id], icon: FlaskConicalIcon, run: () => open({ type: 'experiment', experiment: e.id, build: build ?? undefined }) });
    }
    for (const m of matrices.data?.matrices ?? []) {
      out.push({ id: `lab.matrix.${m.id}`, label: L('cmd.openMatrix', { title: m.title || m.id }), keywords: [m.id], icon: Grid3x3Icon, run: () => open({ type: 'scenario_matrix', matrix: m.id, build: build ?? undefined }) });
    }
    if (running) {
      out.push({
        id: 'lab.cancel',
        label: L('cmd.cancel'),
        icon: SquareIcon,
        run: () => cancelRun({ experiment: running.id }, { onSuccess: () => toast(L('cancelled')), onError: (e) => toast.error(L('ERR', { msg: errorText(lab, e) })) }),
      });
    }
    if (focus?.type === 'experiment' && focus.experiment) {
      const id = focus.experiment;
      out.push({ id: 'lab.explain', label: L('cmd.explain'), icon: MessageSquareTextIcon, run: () => ask(L('explainPrompt', { id })) });
      out.push({ id: 'lab.refine', label: L('cmd.refine'), icon: RefreshCwIcon, run: () => ask(L('refinePrompt', { id })) });
    }
    out.push({ id: 'lab.graph', label: L('cmd.graph'), icon: GitBranchIcon, run: () => navigate(`/copilot/revisions${build ? `?build=${encodeURIComponent(build)}` : ''}`) });
    return out;
    // focusKey stands for `focus` (a new object every render).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [experiments.data, matrices.data, running, focusKey, L, open, build, navigate, ask, cancelRun, lab]);
  useRegisterCommands('lab.experiments', L('cmd.group'), commands);

  const actions = (
    <Button size="sm" variant="outline" onClick={() => navigate(`/copilot/revisions${build ? `?build=${encodeURIComponent(build)}` : ''}`)}>
      <GitBranchIcon /> {L('openRevisions')}
    </Button>
  );

  if (list.isError)
    return (
      <Page title={t('cp.lab')} sub={t('ui.area.lab.sub')}>
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      </Page>
    );
  if (!list.isPending && !builds.length)
    return (
      <Page title={t('cp.lab')} sub={t('ui.area.lab.sub')}>
        <div className="rounded-xl border border-dashed p-6 text-center text-[0.8125rem] text-muted-foreground">{L('noBuild')}</div>
      </Page>
    );

  return (
    <Page title={t('cp.lab')} sub={t('ui.area.lab.sub')} actions={actions}>
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(240px,290px)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-6">
          <Section title={L('experiments')} aside={experiments.data ? experiments.data.count : undefined}>
            {build ? <ExperimentList build={build} focused={focus?.type === 'experiment' ? (focus.experiment ?? null) : null} onOpen={(id) => open({ type: 'experiment', experiment: id, build })} /> : <Skeleton className="h-24 rounded-lg" />}
          </Section>
          <Section title={L('mx.list')} aside={matrices.data ? matrices.data.count : undefined}>
            {build ? <ScenarioMatrixList build={build} focused={focus?.type === 'scenario_matrix' ? (focus.matrix ?? null) : null} onOpen={(id) => open({ type: 'scenario_matrix', matrix: id, build })} /> : <Skeleton className="h-16 rounded-lg" />}
          </Section>
        </div>
        <div className="min-w-0">
          {focus ? (
            <LabView key={focusKey} view={focus} onAsk={ask} onOpen={open} />
          ) : experiments.isSuccess && experiments.data.experiments.length === 0 ? (
            <FirstExperiment onAsk={ask} />
          ) : experiments.isPending || list.isPending ? (
            <div className="flex flex-col gap-3">
              <Skeleton className="h-6 w-64" />
              <Skeleton className="h-72 rounded-xl" />
            </div>
          ) : (
            <div className="rounded-xl border border-dashed p-6 text-center text-[0.8125rem] text-muted-foreground">{L('focusNone')}</div>
          )}
        </div>
      </div>
    </Page>
  );
}
