import { useCallback, useMemo } from 'react';
import { CartesianGrid, ReferenceLine, Scatter, ScatterChart, Tooltip, XAxis, YAxis } from 'recharts';
import { ChartContainer } from '@/components/ui/chart';
import { cn } from '@/lib/utils';
import { useLab } from './hooks';
import type { CandidateRow } from './types';

const FRONTIER_LINE = { stroke: 'var(--primary)', strokeWidth: 1.25, strokeDasharray: '4 3', strokeOpacity: 0.7 };
const NO_SHAPE = () => <g />;

interface Point {
  id: string;
  title: string;
  x: number;
  y: number;
  finalist: boolean;
  pareto: boolean;
  feasible: boolean;
  exotic: boolean;
}

/**
 * Damage × defense against the baseline (the crossing of the zero lines): one point per simulated candidate, at the
 * percentages PoB2 measured. Finalists filled in the signal color, the Pareto frontier joined by a line, dominated
 * candidates in graphite, the ones outside the limits hollow amber, exotic ideas with a dashed magenta ring.
 * The table next to it is the keyboard path; the chart is a picture of the same rows.
 */
export function ParetoChart({
  candidates,
  frontier,
  selected,
  onSelect,
  compact,
}: {
  candidates: CandidateRow[];
  frontier: string[];
  selected: string | null;
  onSelect?: (id: string) => void;
  compact?: boolean;
}) {
  const lab = useLab();
  const { L, pct } = lab;

  const points = useMemo<Point[]>(
    () =>
      candidates
        .filter((c) => c.status === 'simulated' && c.damage_change_pct != null && c.defense_change_pct != null)
        .map((c) => ({
          id: c.id,
          title: c.title,
          x: c.damage_change_pct!,
          y: c.defense_change_pct!,
          finalist: !!c.finalist,
          pareto: !!c.pareto,
          feasible: c.feasible !== false,
          exotic: !!c.exotic,
        })),
    [candidates],
  );
  // The frontier as a line from left to right (ordering for drawing only).
  const line = useMemo(() => points.filter((p) => frontier.includes(p.id)).sort((a, b) => a.x - b.x), [points, frontier]);
  // Recharts 3 keeps axis props in a store: every prop below must keep its identity between renders, or it loops.
  // Both axes include the baseline (0) and every point, with some air (scaling for drawing only).
  const [x, y] = useMemo(() => {
    const axis = (vals: number[]) => {
      let lo = Math.min(0, ...vals);
      let hi = Math.max(0, ...vals);
      const pad = Math.max((hi - lo) * 0.1, 1);
      lo -= pad;
      hi += pad;
      // Round steps (1, 2, 5 × 10ⁿ) so the ticks read +5%, +10%… and 0 is always one of them.
      const raw = (hi - lo) / 5;
      const mag = 10 ** Math.floor(Math.log10(raw));
      const step = [1, 2, 5, 10].map((m) => m * mag).find((m) => m >= raw) ?? raw;
      const from = Math.floor(lo / step) * step;
      const to = Math.ceil(hi / step) * step;
      const ticks: number[] = [];
      for (let v = from; v <= to + step / 2; v += step) ticks.push(Math.round(v * 100) / 100);
      return { domain: [from, to] as [number, number], ticks };
    };
    return [axis(points.map((p) => p.x)), axis(points.map((p) => p.y))];
  }, [points]);
  const tick = useCallback((v: number) => pct(v), [pct]);
  const margin = useMemo(() => ({ top: 8, right: 12, bottom: compact ? 4 : 18, left: compact ? 0 : 4 }), [compact]);
  const xLabel = useMemo(() => (compact ? undefined : { value: `${L('damage')} →`, position: 'insideBottomRight' as const, offset: -12, fontSize: 10, fill: 'var(--muted-foreground)' }), [compact, L]);
  const yLabel = useMemo(() => (compact ? undefined : { value: `↑ ${L('defense')}`, position: 'insideTopLeft' as const, offset: 4, fontSize: 10, fill: 'var(--muted-foreground)', dx: 52 }), [compact, L]);
  const tooltip = useCallback(
    ({ active, payload }: { active?: boolean; payload?: readonly { payload?: unknown }[] }) => {
      const p = active ? (payload?.[0]?.payload as Point | undefined) : undefined;
      if (!p) return null;
      return (
        <div className="rounded-md border bg-popover px-2.5 py-1.5 text-xs shadow-md">
          <p className="font-medium">
            <span className="mr-1 font-mono text-subtle-foreground">{p.id}</span>
            {p.title}
          </p>
          <p className="mt-0.5 tabular-nums text-muted-foreground">
            {L('damage')} {pct(p.x)} · {L('defense')} {pct(p.y)}
          </p>
        </div>
      );
    },
    [L, pct],
  );
  const shape = useCallback(
    (props: { cx?: number; cy?: number; payload?: Point }) => {
      const { cx = 0, cy = 0, payload: p } = props;
      if (!p) return <g />;
      const isSel = p.id === selected;
      const fill = p.finalist ? 'var(--primary)' : !p.feasible ? 'transparent' : p.pareto ? 'var(--card)' : 'var(--chart-4)';
      const stroke = p.finalist ? 'var(--primary)' : !p.feasible ? 'var(--warn)' : p.pareto ? 'var(--primary)' : 'var(--chart-4)';
      return (
        <g className={onSelect ? 'cursor-pointer' : undefined} onClick={() => onSelect?.(p.id)}>
          {isSel && <circle cx={cx} cy={cy} r={11} fill="none" stroke="var(--foreground)" strokeWidth={1.5} />}
          {p.exotic && <circle cx={cx} cy={cy} r={8.5} fill="none" stroke="var(--chart-5)" strokeWidth={1.25} strokeDasharray="2 2" />}
          <circle cx={cx} cy={cy} r={p.finalist ? 5.5 : 4.5} fill={fill} stroke={stroke} strokeWidth={1.75} strokeDasharray={!p.feasible ? '2 1.5' : undefined} />
          {!compact && (
            <text x={cx + 9} y={cy - 7} fontSize={10} fill="var(--muted-foreground)" className="font-mono">
              {p.id}
            </text>
          )}
        </g>
      );
    },
    [selected, onSelect, compact],
  );

  if (!points.length) {
    return <div className="flex h-40 items-center justify-center rounded-lg border border-dashed px-4 text-center text-xs text-muted-foreground">{L('chartEmpty')}</div>;
  }

  return (
    <figure className="flex flex-col gap-2" aria-label={L('chartTitle')}>
      <ChartContainer config={{}} className={cn('aspect-auto w-full', compact ? 'h-[180px]' : 'h-[280px]')}>
        <ScatterChart margin={margin}>
          <CartesianGrid stroke="var(--border)" strokeDasharray="2 4" />
          <XAxis type="number" dataKey="x" domain={x.domain} ticks={x.ticks} tickFormatter={tick} tickLine={false} axisLine={false} fontSize={10} label={xLabel} />
          <YAxis type="number" dataKey="y" domain={y.domain} ticks={y.ticks} tickFormatter={tick} tickLine={false} axisLine={false} fontSize={10} width={compact ? 40 : 48} label={yLabel} />
          <ReferenceLine x={0} stroke="var(--border-strong)" strokeWidth={1.25} />
          <ReferenceLine y={0} stroke="var(--border-strong)" strokeWidth={1.25} />
          <Tooltip cursor={false} isAnimationActive={false} content={tooltip} />
          {line.length > 1 && <Scatter data={line} line={FRONTIER_LINE} shape={NO_SHAPE} isAnimationActive={false} legendType="none" tooltipType="none" />}
          <Scatter data={points} isAnimationActive={false} shape={shape} />
        </ScatterChart>
      </ChartContainer>
      <figcaption className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.6875rem] text-muted-foreground">
        <Legend dot="bg-primary border-primary">{L('legendFinalist')}</Legend>
        <Legend dot="bg-card border-primary">{L('legendPareto')}</Legend>
        <Legend dot="bg-chart-4 border-chart-4">{L('legendOther')}</Legend>
        <Legend dot="border-warn border-dashed">{L('legendInfeasible')}</Legend>
        <Legend dot="border-chart-5 border-dashed size-3">{L('legendExotic')}</Legend>
      </figcaption>
      {!compact && <p className="text-[0.6875rem] text-subtle-foreground">{L('chartHint')}</p>}
    </figure>
  );
}

function Legend({ dot, children }: { dot: string; children: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <i className={cn('inline-block size-2.5 rounded-full border-[1.5px]', dot)} aria-hidden />
      {children}
    </span>
  );
}
