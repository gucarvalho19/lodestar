import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { ToolResultInfo } from '@ipc/copilot';
import { cn } from '@/lib/utils';
import { ComparisonView } from './ComparisonView';
import { ExperimentBoard } from './ExperimentBoard';
import { ScenarioMatrixView } from './ScenarioMatrix';
import { LabError } from './shared';
import { ToolError } from '@/lib/bridge';
import { VersionGraphView } from './VersionGraph';

/** What a lab tool result points at (ids only); the view reads the data again through the bridge. */
export type LabViewRef = NonNullable<ToolResultInfo['view']>;

export interface LabViewProps {
  view: LabViewRef;
  /** Bumped by the caller when the data behind the view may have changed (a new tool result, a save). */
  revision?: number;
  /** Compact form for the chat column; the lab area uses the full one. */
  compact?: boolean;
  /** The view suggests a message to the agent (e.g. "explain this result"). */
  onAsk?: (text: string) => void;
  /** Open this view in the lab area. */
  onOpen?: (view: LabViewRef) => void;
  /** Something was saved (a branch, a merge): the caller refreshes the build. */
  onChanged?: () => void;
  className?: string;
}

/** The tools each kind of view reads: refreshed when the caller bumps `revision`. */
const READS: Record<LabViewRef['type'], string[]> = {
  experiment: ['get_experiment'],
  comparison: ['diff_build_revisions'],
  version_graph: ['list_build_branches'],
  scenario_matrix: ['get_scenario_matrix'],
};

/**
 * The one entry point for drawing a lab result (experiment board, comparison, version graph, scenario matrix). features/lab owns this
 * file; features/agent only imports it to draw `tool_result.info.view` inside the conversation. Every number is read
 * again from the tools by id (`get_experiment`, `diff_build_revisions`, `list_build_branches`, `get_scenario_matrix`); nothing is
 * computed here.
 * Without `onOpen`, "open" goes to the lab area at `#/copilot/lab?view=…`; without `onAsk`, a request for the agent is
 * sent as the window event `lodestar:agent-ask` (see `useAskAgent` in ./shared.tsx).
 */
export function LabView({ view, revision = 0, compact, onAsk, onOpen, onChanged, className }: LabViewProps) {
  const client = useQueryClient();
  const seen = useRef(revision);
  useEffect(() => {
    if (seen.current === revision) return;
    seen.current = revision;
    for (const tool of READS[view.type] ?? []) void client.invalidateQueries({ queryKey: ['tool', tool] });
  }, [revision, view.type, client]);

  let body;
  if (view.type === 'experiment' && view.experiment) {
    body = <ExperimentBoard key={view.experiment} id={view.experiment} compact={compact} onAsk={onAsk} onOpen={onOpen} onChanged={onChanged} />;
  } else if (view.type === 'comparison' && view.a && view.b) {
    body = <ComparisonView build={view.build} a={view.a} b={view.b} compact={compact} onOpen={onOpen} />;
  } else if (view.type === 'version_graph') {
    body = <VersionGraphView build={view.build} compact={compact} onOpen={onOpen} onChanged={onChanged} />;
  } else if (view.type === 'scenario_matrix' && view.matrix) {
    body = <ScenarioMatrixView key={view.matrix} id={view.matrix} compact={compact} onAsk={onAsk} onOpen={onOpen} />;
  } else {
    body = <LabError error={new ToolError('lab_view', 'INVALID', 'view')} />;
  }
  return <div className={cn('min-w-0', compact && 'rounded-xl border bg-card p-3 text-sm', className)}>{body}</div>;
}
