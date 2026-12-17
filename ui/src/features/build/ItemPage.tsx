import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ArrowRightIcon, LoaderCircleIcon, MessageSquareTextIcon, ScanSearchIcon, StarIcon } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { Metric } from '@/components/metric';
import { Section } from '@/components/page';
import type { Command } from '@/app/commands';
import { useI18n } from '@/i18n/i18n';
import { bridge, callTool } from '@/lib/bridge';
import { useCopilotStatus } from '@/lib/status';
import { cn } from '@/lib/utils';
import { askAgent } from './agent-ask';
import { AssumptionLine } from './BuildPage';
import { useBuildCommands } from './commands';
import { engineText, isPercentField, lowerIsBetter, slotText, verdictText } from './engine-text';
import { BuildAreaPage, EmptyBox, SourceLine, ToolErrorState, WarningList } from './shared';
import type { DeltaRow, SimulateItem, SlotResult } from './types';

const SLOTS = ['Weapon 1', 'Weapon 2', 'Helmet', 'Body Armour', 'Gloves', 'Boots', 'Amulet', 'Ring 1', 'Ring 2', 'Belt'];
const AUTO = 'auto';

/**
 * #/copilot/item: paste an item copied from the game, pick a slot (or let the engine try every compatible one), see
 * before and after from PoB2 (`simulate_item`, nothing saved), and hand the question to the agent.
 */
export function ItemPage() {
  const { t } = useI18n();
  const textRef = useRef<HTMLTextAreaElement>(null);
  const commands = useMemo<Command[]>(
    () => [{ id: 'item.paste', label: t('build.item.cmdFocus'), icon: ScanSearchIcon, keywords: ['item', 'simulate_item', 'colar'], run: () => textRef.current?.focus() }],
    [t],
  );
  useBuildCommands(commands);
  return (
    <BuildAreaPage title={t('cp.item')} sub={t('ui.area.item.sub')}>
      {(buildId) => <ItemSimulator key={buildId} buildId={buildId} textRef={textRef} />}
    </BuildAreaPage>
  );
}

function ItemSimulator({ buildId, textRef }: { buildId: string; textRef: React.RefObject<HTMLTextAreaElement | null> }) {
  const { t } = useI18n();
  const ids = useId();
  const [text, setText] = useState('');
  const [slot, setSlot] = useState(AUTO);
  const [shownSlot, setShownSlot] = useState<string | null>(null);
  const sim = useMutation({
    mutationFn: (args: { item_text: string; slot?: string }) => callTool<SimulateItem>('simulate_item', { build: buildId, ...args }),
    onSuccess: (d) => setShownSlot(d.recommended_slot ?? d.results[0]?.slot ?? null),
  });

  useEffect(() => {
    textRef.current?.focus();
  }, [textRef]);

  const run = () => {
    const item = text.trim();
    if (!item || sim.isPending) return;
    sim.mutate({ item_text: item, ...(slot !== AUTO ? { slot } : {}) });
  };

  const data = sim.data;
  const result = data?.results.find((r) => r.slot === shownSlot) ?? data?.results[0];

  return (
    <div className="grid grid-cols-1 gap-6 2xl:grid-cols-[minmax(0,24rem)_minmax(0,1fr)]">
      <Section title={t('build.item.input')}>
        <div className="flex flex-col gap-3 rounded-xl border bg-card p-4">
          <Label htmlFor={`${ids}-text`} className="sr-only">
            {t('cp.paste')}
          </Label>
          <Textarea
            id={`${ids}-text`}
            ref={textRef}
            value={text}
            maxLength={20_000}
            spellCheck={false}
            placeholder={t('build.item.placeholder')}
            disabled={sim.isPending}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) run();
            }}
            className="min-h-56 font-mono text-xs"
          />
          <div className="flex flex-wrap items-end gap-2">
            <div className="flex min-w-40 flex-1 flex-col gap-1">
              <Label htmlFor={`${ids}-slot`} className="text-xs text-muted-foreground">
                {t('build.item.slot')}
              </Label>
              <Select value={slot} onValueChange={setSlot} disabled={sim.isPending}>
                <SelectTrigger id={`${ids}-slot`} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={AUTO}>{t('build.item.slotAuto')}</SelectItem>
                  {SLOTS.map((s) => (
                    <SelectItem key={s} value={s}>
                      {slotText(t, s)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Button disabled={!text.trim() || sim.isPending} onClick={run}>
              {sim.isPending ? <LoaderCircleIcon className="animate-spin motion-reduce:animate-none" /> : <ScanSearchIcon />}
              {t('build.item.run')}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">{t('build.item.hint')}</p>
        </div>
      </Section>

      <div className="flex min-w-0 flex-col gap-4">
        {sim.isPending ? (
          <output className="rounded-xl border border-primary/30 bg-signal-soft px-4 py-3 text-[0.8125rem]">
            {t('build.item.running')}
          </output>
        ) : sim.isError ? (
          <ItemError error={sim.error} />
        ) : !data || !result ? (
          <EmptyBox title={t('build.item.emptyTitle')} hint={t('build.item.emptyHint')} />
        ) : (
          <ItemResult data={data} result={result} onSlot={setShownSlot} buildId={buildId} itemText={sim.variables?.item_text ?? ''} />
        )}
      </div>
    </div>
  );
}

function ItemError({ error }: { error: unknown }) {
  const { t } = useI18n();
  const code = (error as { code?: string })?.code;
  if (code === 'ITEM_PARSE_FAILED' || code === 'INVALID_ARGS')
    return (
      <div role="alert" className="rounded-xl border border-warn/30 bg-warn-soft px-4 py-3 text-[0.8125rem]">
        <p className="font-medium">{t('cp.badItem')}</p>
        <p className="mt-0.5 text-xs text-muted-foreground">
          <code className="mr-1.5 font-mono">{code}</code>
          {(error as Error).message}
        </p>
      </div>
    );
  return <ToolErrorState error={error} />;
}

const VERDICT_TONE: Record<string, string> = {
  MEANINGFUL_UPGRADE: 'bg-gain-soft text-gain border-gain/30',
  MINOR_UPGRADE: 'bg-gain-soft text-gain border-gain/30',
  MINOR_DOWNGRADE: 'bg-loss-soft text-loss border-loss/30',
  MEANINGFUL_DOWNGRADE: 'bg-loss-soft text-loss border-loss/30',
  NOT_VIABLE: 'bg-loss-soft text-loss border-loss/30',
  NOT_EVALUATED: 'border-dashed text-subtle-foreground',
};

function ItemResult({ data, result, onSlot, buildId, itemText }: { data: SimulateItem; result: SlotResult; onSlot(slot: string): void; buildId: string; itemText: string }) {
  const { t, locale } = useI18n();
  const status = useCopilotStatus();
  const agentOn = !!status.data?.config.enabled || !!status.data?.mock;
  const deltas = useMemo(() => result.deltas ?? [], [result.deltas]);
  // Highlights: the primary metric first, then the biggest relative changes the engine reported (no new math: the
  // order comes from the engine's own percentages).
  const highlights = useMemo(() => {
    const p = deltas.find((d) => d.field === result.primary?.field);
    const rest = deltas.filter((d) => d !== p && d.abs !== 0 && d.abs != null).sort((a, b) => Math.abs(b.pct ?? 0) - Math.abs(a.pct ?? 0));
    return [...(p ? [p] : []), ...rest].slice(0, 4);
  }, [deltas, result.primary?.field]);

  const ask = async () => {
    const question = `${t('cp.explain')} (${slotText(t, result.slot)})`;
    if (askAgent(question, { build: buildId, item: itemText, slot: result.slot })) {
      toast.success(t('build.item.asked'));
      return;
    }
    await bridge.clipboard.write(`${question}\n\n${itemText}`);
    toast(t('build.item.copied'), { description: t('build.item.copiedHint') });
  };

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="truncate text-xl font-semibold tracking-tight">{data.item.name ?? data.item.base ?? '—'}</h2>
          <p className="mt-0.5 text-[0.8125rem] text-muted-foreground">
            {[data.item.base !== data.item.name ? data.item.base : null, data.item.rarity?.toLowerCase(), data.item.level_req != null ? t('build.item.req', { n: data.item.level_req }) : null]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>
        {agentOn && (
          <Button size="sm" variant="outline" onClick={() => void ask()}>
            <MessageSquareTextIcon /> {t('build.item.ask')}
          </Button>
        )}
      </div>

      {data.results.length > 1 && (
        <div role="tablist" aria-label={t('build.item.slots')} className="flex flex-wrap gap-1.5">
          {data.results.map((r) => (
            <button
              key={r.slot}
              type="button"
              role="tab"
              aria-selected={r.slot === result.slot}
              onClick={() => onSlot(r.slot)}
              className={cn(
                'flex items-center gap-1.5 rounded-md border bg-card px-2.5 py-1 text-xs transition-colors hover:border-border-strong focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none',
                r.slot === result.slot && 'border-primary/50 bg-signal-soft',
              )}
            >
              {r.slot === data.recommended_slot && <StarIcon className="size-3 fill-primary text-primary" aria-label={t('build.item.recommended')} />}
              {slotText(t, r.slot)}
              <span className="text-subtle-foreground">· {verdictText(t, r.verdict, r.verdict_label)}</span>
            </button>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 text-[0.8125rem]">
        <span className={cn('rounded-md border px-2 py-0.5 text-xs font-medium', VERDICT_TONE[result.verdict] ?? 'bg-card')}>{verdictText(t, result.verdict, result.verdict_label)}</span>
        <span className="text-muted-foreground">{slotText(t, result.slot)}</span>
        {result.replaces && (
          <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
            · {t('build.item.replaces')} <span className="truncate text-foreground">{result.replaces.name ?? result.replaces.base}</span>
            <ArrowRightIcon className="size-3" /> <span className="truncate text-foreground">{data.item.name ?? data.item.base}</span>
          </span>
        )}
        {!result.replaces && <span className="text-muted-foreground">· {t('build.item.emptySlot')}</span>}
      </div>

      {result.error ? (
        <p className="rounded-xl border border-dashed px-4 py-3 text-[0.8125rem] text-muted-foreground">{result.error}</p>
      ) : (
        <>
          {highlights.length > 0 && (
            <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border bg-border md:grid-cols-4">
              {highlights.map((d, i) => (
                <Metric
                  key={d.field}
                  className={cn('bg-card p-4', i === 0 && 'bg-signal-soft/40')}
                  size={i === 0 ? 'lg' : 'md'}
                  label={engineText(t, d.field, d.label ?? d.field)}
                  value={d.after}
                  unit={isPercentField(d.field) ? '%' : undefined}
                  format={{ maximumFractionDigits: Math.abs(d.after ?? 0) >= 1000 ? 0 : 1 }}
                  delta={d.abs}
                  deltaFormat={{ signDisplay: 'exceptZero', maximumFractionDigits: Math.abs(d.abs ?? 0) >= 1000 ? 0 : 1 }}
                  higherIsBetter={!lowerIsBetter(d.field)}
                  unverified={i === 0 && result.primary?.confidence === 'low'}
                />
              ))}
            </div>
          )}
          {highlights.length > 0 && <p className="-mt-2 text-[0.6875rem] text-subtle-foreground">{t('build.item.deltaNote')}</p>}

          <DeltaTable deltas={deltas} resists={result.resists ?? []} locale={locale} />
        </>
      )}

      <WarningList warnings={[...new Set([...(result.warnings ?? []), ...(data.warnings ?? [])])]} />
      <AssumptionLine assumptions={data.assumptions} />
      <SourceLine source={data.source} asOf={data.as_of} extra={t('build.item.notSaved')} />
    </>
  );
}

function DeltaTable({ deltas, resists, locale }: { deltas: DeltaRow[]; resists: NonNullable<SlotResult['resists']>; locale: string }) {
  const { t } = useI18n();
  const n = (v: number | null | undefined, field: string) =>
    v == null ? '—' : `${v.toLocaleString(locale, { maximumFractionDigits: isPercentField(field) || Math.abs(v) < 1000 ? 1 : 0 })}${isPercentField(field) ? '%' : ''}`;
  const signed = (v: number | null | undefined, digits = 1) => (v == null ? '—' : v.toLocaleString(locale, { maximumFractionDigits: digits, signDisplay: 'exceptZero' }));
  const tone = (dir?: string) => (dir === 'better' || dir === 'positive' ? 'text-gain' : dir === 'worse' || dir === 'negative' ? 'text-loss' : 'text-muted-foreground');
  const resRows = resists.filter((r) => r.cur !== r.cand || r.state === 'CAP_LOST' || r.state === 'CAP_REACHED');
  if (!deltas.length && !resRows.length) return <p className="text-[0.8125rem] text-muted-foreground">{t('cp.same')}</p>;
  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      <table className="w-full text-[0.8125rem]">
        <thead className="text-xs text-muted-foreground">
          <tr className="border-b">
            <th className="px-3 py-2 text-left font-normal">{t('cp.stats')}</th>
            <th className="px-3 py-2 text-right font-normal">{t('cp.before')}</th>
            <th className="px-3 py-2 text-right font-normal">{t('cp.after')}</th>
            <th className="px-3 py-2 text-right font-normal">Δ</th>
            <th className="px-3 py-2 text-right font-normal">Δ %</th>
          </tr>
        </thead>
        <tbody>
          {deltas.map((d) => (
            <tr key={d.field} className="border-b last:border-0">
              <td className="px-3 py-1.5">{engineText(t, d.field, d.label ?? d.field)}</td>
              <td className="px-3 py-1.5 text-right text-muted-foreground tabular-nums">{n(d.before, d.field)}</td>
              <td className="px-3 py-1.5 text-right tabular-nums">{n(d.after, d.field)}</td>
              <td className={cn('px-3 py-1.5 text-right tabular-nums', tone(d.direction))}>
                {signed(d.abs, Math.abs(d.abs ?? 0) >= 1000 ? 0 : 1)}
                {isPercentField(d.field) && d.abs ? ` ${t('cp.pp')}` : ''}
              </td>
              <td className={cn('px-3 py-1.5 text-right tabular-nums', tone(d.direction))}>{d.pct == null ? '' : `${signed(d.pct)}%`}</td>
            </tr>
          ))}
          {resRows.map((r) => {
            // Color from the engine's cap state only: the screen does not compare or subtract resistances itself.
            const dir = r.state === 'CAP_LOST' ? 'worse' : r.state === 'CAP_REACHED' ? 'better' : 'neutral';
            return (
              <tr key={`res-${r.key}`} className="border-b last:border-0">
                <td className="px-3 py-1.5">
                  {engineText(t, r.key)}
                  {r.cap != null && <span className="ml-1.5 text-[0.6875rem] text-subtle-foreground">{t('cp.cap')} {r.cap}%</span>}
                </td>
                <td className="px-3 py-1.5 text-right text-muted-foreground tabular-nums">{n(r.cur, 'fire')}</td>
                <td className={cn('px-3 py-1.5 text-right tabular-nums', dir !== 'neutral' && tone(dir))}>{n(r.cand, 'fire')}</td>
                <td className="px-3 py-1.5 text-right text-subtle-foreground">—</td>
                <td className="px-3 py-1.5 text-right">
                  {r.state && r.state !== 'AT_CAP' && r.state !== 'BELOW_CAP' && <Badge variant="outline" className="text-[0.625rem] font-normal">{t(`build.res.state.${r.state}`)}</Badge>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
