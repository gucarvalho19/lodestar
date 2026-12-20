import { Page } from '@/components/page';
import { useI18n } from '@/i18n/i18n';
import { useSelectedBuild } from '@/lib/selection';
import { useExperimentList, useScenarioMatrixList, useVersionGraph } from './hooks';
import { LabView } from './LabView';

/**
 * Development only (`#/copilot/lab/compact`, not routed in a production build): the compact form of each lab view at
 * the width of the agent column, as the chat draws `tool_result.info.view`. Lets the lab be checked without the chat.
 */
export function CompactPreview() {
  const { t } = useI18n();
  const { id: build } = useSelectedBuild();
  const experiments = useExperimentList(build);
  const graph = useVersionGraph(build ?? undefined);
  const matrices = useScenarioMatrixList(build);
  const exps = experiments.data?.experiments ?? [];
  const cur = graph.data?.revisions.find((r) => r.id === graph.data?.current_revision);
  return (
    <Page title={`${t('cp.lab')} · compact`} sub="LabView compact (380 px)">
      <div className="flex flex-wrap items-start gap-6">
        {exps.map((e) => (
          <div key={e.id} className="w-[356px]">
            <LabView compact view={{ type: 'experiment', experiment: e.id, build: build ?? undefined }} />
          </div>
        ))}
        {cur?.parents[0] && (
          <div className="w-[356px]">
            <LabView compact view={{ type: 'comparison', build: build ?? undefined, a: cur.parents[0], b: cur.id }} />
          </div>
        )}
        <div className="w-[356px]">
          <LabView compact view={{ type: 'version_graph', build: build ?? undefined }} />
        </div>
        {(matrices.data?.matrices ?? []).map((m) => (
          <div key={m.id} className="w-[356px]">
            <LabView compact view={{ type: 'scenario_matrix', matrix: m.id, build: build ?? undefined }} />
          </div>
        ))}
      </div>
    </Page>
  );
}
