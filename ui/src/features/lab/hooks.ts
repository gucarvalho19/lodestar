// Hooks and helpers of the lab screens (no components here: see ./shared.tsx). Formatting only: nothing here computes
// a build number.
import { useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { useI18n } from '@/i18n/i18n';
import { ToolError } from '@/lib/bridge';
import { formatDateTime } from '@/lib/format';
import { useTool } from '@/lib/query';
import type { LabViewRef } from './LabView';
import type { ExperimentBrief, ExperimentList, ScenarioMatrixList, VersionGraph } from './types';

/** Texts of the lab: `L('keep')` reads `lab.keep`; `label('st', 'done')` falls back to the engine's own word. */
export function useLab() {
  const i18n = useI18n();
  const { t, locale } = i18n;
  return useMemo(() => {
    const L = (key: string, params?: Record<string, string | number>) => t(`lab.${key}`, params);
    const has = (key: string) => t(`lab.${key}`) !== `lab.${key}`;
    const label = (prefix: string, id: unknown) => {
      const key = `${prefix}.${String(id ?? '')}`;
      return has(key) ? L(key) : String(id ?? '').replaceAll('_', ' ');
    };
    const num = (v: number | null | undefined) => {
      if (v == null || !Number.isFinite(v)) return '—';
      const abs = Math.abs(v);
      return new Intl.NumberFormat(locale, abs >= 100_000 ? { notation: 'compact', maximumFractionDigits: 2 } : { maximumFractionDigits: abs >= 100 ? 0 : 2 }).format(v);
    };
    const full = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? '—' : new Intl.NumberFormat(locale, { maximumFractionDigits: Math.abs(v) >= 100 ? 0 : 2 }).format(v));
    const signed = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? '—' : `${v > 0 ? '+' : ''}${full(v)}`);
    const pct = (v: number | null | undefined) =>
      v == null || !Number.isFinite(v) ? '—' : `${v > 0 ? '+' : ''}${new Intl.NumberFormat(locale, { maximumFractionDigits: Math.abs(v) >= 100 ? 0 : 1 }).format(v)}%`;
    /** A 0..1 probability from the engine or Jev, written as a percentage. */
    const prob = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? '—' : new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 0 }).format(v));
    const when = (iso: string | null | undefined) => formatDateTime(locale, iso);
    return { ...i18n, L, has, label, num, full, signed, pct, prob, when };
  }, [i18n, t, locale]);
}
export type LabText = ReturnType<typeof useLab>;

/** The sentence for a toast after a failed action. */
export function errorText(lab: LabText, err: unknown): string {
  if (err instanceof ToolError) {
    // The backend's finer reason, when the lab has a sentence for it (e.g. a hypothetical revision refused on main).
    const reason = typeof err.details?.reason === 'string' ? `err.${err.details.reason}` : '';
    if (reason && lab.has(reason)) return lab.L(reason);
    return `${lab.has(`err.${err.code}`) ? lab.L(`err.${err.code}`) : err.message} (${err.code})`;
  }
  return err instanceof Error ? err.message : String(err);
}

/**
 * Hands a sentence to the agent. The chat (features/agent) claims the `lodestar:agent-ask` window event with
 * preventDefault(); when nobody claims it, the text goes to the clipboard so the player can paste it.
 */
export function useAskAgent(onAsk?: (text: string) => void) {
  const lab = useLab();
  return useCallback(
    (text: string) => {
      if (onAsk) return onAsk(text);
      const claimed = !window.dispatchEvent(new CustomEvent('lodestar:agent-ask', { detail: { text }, cancelable: true }));
      if (claimed) return void toast.success(lab.L('asked'));
      void navigator.clipboard?.writeText(text);
      toast(lab.L('askCopied'), { description: text });
    },
    [onAsk, lab],
  );
}

/** Address of a lab view in the lab area (`?view=experiment&experiment=…`): the contract with the chat. */
export function labViewSearch(view: LabViewRef): string {
  const p = new URLSearchParams();
  p.set('view', view.type);
  if (view.build) p.set('build', view.build);
  if (view.experiment) p.set('experiment', view.experiment);
  if (view.matrix) p.set('matrix', view.matrix);
  if (view.a) p.set('a', view.a);
  if (view.b) p.set('b', view.b);
  return p.toString();
}

/** Opens a view: the caller's handler when there is one, else the lab area at that address. */
export function useOpenView(onOpen?: (view: LabViewRef) => void) {
  const navigate = useNavigate();
  return useCallback((view: LabViewRef) => (onOpen ? onOpen(view) : navigate(`/copilot/lab?${labViewSearch(view)}`)), [onOpen, navigate]);
}

/** Every tool whose answer can change after a lab action (the build's numbers, its versions, its experiments). */
export const LAB_REFRESH = ['list_builds', 'list_build_branches', 'list_revisions', 'get_experiment', 'get_scenario_matrix', 'diff_build_revisions', 'get_build_summary', 'calc_stats', 'compare_builds'];

/** The view in focus, read from the address: `?view=experiment&experiment=<id>`, `?view=comparison&a=&b=`, `?view=version_graph`, `?view=scenario_matrix&matrix=<id>`. */
export function viewFromParams(params: URLSearchParams, build: string | null): LabViewRef | null {
  const type = params.get('view');
  const b = params.get('build') ?? build ?? undefined;
  if (type === 'experiment' && params.get('experiment')) return { type, build: b, experiment: params.get('experiment')! };
  if (type === 'comparison' && params.get('a') && params.get('b')) return { type, build: b, a: params.get('a')!, b: params.get('b')! };
  if (type === 'version_graph') return { type, build: b };
  if (type === 'scenario_matrix' && params.get('matrix')) return { type, build: b, matrix: params.get('matrix')! };
  return null;
}

const live = (e: ExperimentBrief) => e.status === 'running' || e.status === 'queued' || e.status === 'stopping';

/** `get_experiment({ list: true })`, polled while one of them runs. */
export function useExperimentList(build: string | null) {
  return useTool<ExperimentList>('get_experiment', { list: true, ...(build ? { build } : {}) }, {
    enabled: !!build,
    refetchInterval: (q) => (q.state.data?.experiments.some(live) ? 2000 : false),
  });
}

/** `get_scenario_matrix({ list: true })`: the scenario matrices run on a build, newest first. */
export function useScenarioMatrixList(build: string | null) {
  return useTool<ScenarioMatrixList>('get_scenario_matrix', { list: true, ...(build ? { build } : {}) }, { enabled: !!build });
}

/** `list_build_branches`: the version graph. */
export function useVersionGraph(build?: string) {
  return useTool<VersionGraph>('list_build_branches', build ? { build } : {});
}

/** The selected segment of a toggle group stands out in both themes (the stock `bg-muted` is too faint in dark). */
export const SEGMENT_ON = 'data-[state=on]:border-primary/60 data-[state=on]:bg-primary/15 data-[state=on]:text-foreground';
