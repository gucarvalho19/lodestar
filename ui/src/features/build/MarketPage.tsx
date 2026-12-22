import { useDeferredValue, useEffect, useId, useMemo, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { ArrowRightLeftIcon, ChartCandlestickIcon, ClockAlertIcon, LoaderCircleIcon, RefreshCwIcon, SearchIcon, TrendingDownIcon, TrendingUpIcon, MinusIcon } from '@/components/icons';
import { CartesianGrid, Line, LineChart, XAxis, YAxis } from 'recharts';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from '@/components/ui/chart';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Page, Section } from '@/components/page';
import type { Command } from '@/app/commands';
import { useI18n } from '@/i18n/i18n';
import { callTool } from '@/lib/bridge';
import { formatDateTime, formatRelative } from '@/lib/format';
import { useTool } from '@/lib/query';
import { cn } from '@/lib/utils';
import { useBuildCommands } from './commands';
import { EmptyBox, EngineNotices, SourceLine, ToolErrorState } from './shared';
import type { Conversion, ListLeagues, MarketPrices, PriceHistory, PriceRow } from './types';

const UNITS = ['Divine Orb', 'Exalted Orb', 'Chaos Orb'];

/**
 * #/copilot/market: aggregate market prices by category (`get_market_prices`), currency conversion
 * (`convert_currency`), the recent price history of one entry (`get_price_history`) and the league (`list_leagues`).
 * Source and date are always on screen; what the backend marks as stale gets the old-price notice. Prices are of
 * currency-like items and uniques only: a rare is priced by its own mods and has no aggregate.
 */
export function MarketPage() {
  const { t } = useI18n();
  const leagues = useTool<ListLeagues>('list_leagues');
  const [league, setLeague] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const current = league ?? leagues.data?.suggested ?? leagues.data?.leagues[0]?.id ?? null;
  const commands = useMemo<Command[]>(
    () => [{ id: 'market.refresh', label: t('build.market.cmdRefresh'), icon: RefreshCwIcon, keywords: ['market', 'mercado', 'refresh'], run: () => setRefreshKey((n) => n + 1) }],
    [t],
  );
  useBuildCommands(commands);

  return (
    <Page
      title={t('cp.market')}
      sub={t('ui.area.market.sub')}
      actions={
        leagues.data && (
          <div className="flex items-center gap-2">
            <Label htmlFor="market-league" className="text-xs text-muted-foreground">
              {t('build.market.league')}
            </Label>
            <Select value={current ?? undefined} onValueChange={setLeague}>
              <SelectTrigger id="market-league" size="sm" className="w-56">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {leagues.data.leagues.map((l) => (
                  <SelectItem key={l.id} value={l.id}>
                    {l.name}
                    {l.id === leagues.data.suggested && <span className="text-xs text-muted-foreground"> · {t('build.market.suggested')}</span>}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )
      }
      className="flex flex-col gap-6"
    >
      <EngineNotices />
      {leagues.isError ? (
        <ToolErrorState error={leagues.error} onRetry={() => void leagues.refetch()} />
      ) : !leagues.data || !current ? (
        <div className="flex flex-col gap-3">
          <Skeleton className="h-10 rounded-lg" />
          <Skeleton className="h-72 rounded-xl" />
        </div>
      ) : (
        <>
          <div className="flex flex-col gap-0.5 text-xs text-muted-foreground">
            <p>{t('build.market.disclaimer')}</p>
            <SourceLine source={leagues.data.categories[0]?.label ?? leagues.data.source} asOf={leagues.data.as_of} extra={leagues.data.categories[0]?.update_interval ? intervalText(t, leagues.data.categories[0].update_interval) : undefined} />
          </div>
          <div className="grid grid-cols-1 gap-6 2xl:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
            <PriceBrowser key={`${current}-${refreshKey}`} league={current} categories={leagues.data.categories[0]?.categories ?? []} refresh={refreshKey > 0} />
            <Converter league={current} />
          </div>
        </>
      )}
    </Page>
  );
}

/**
 * The provider's refresh note comes as free English text ("about hourly (poe.ninja docs)"): the known one is said in
 * the player's language, anything else is shown as it came.
 */
function intervalText(t: (key: string, params?: Record<string, string | number>) => string, v: string): string {
  return /^about hourly/i.test(v) ? t('build.market.interval.hourly') : t('build.market.interval', { v });
}

function PriceBrowser({ league, categories, refresh }: { league: string; categories: string[]; refresh: boolean }) {
  const { t, locale } = useI18n();
  const ids = useId();
  const [category, setCategory] = useState(categories[0] ?? 'Currency');
  const [query, setQuery] = useState('');
  const deferred = useDeferredValue(query.trim());
  const [selected, setSelected] = useState<string | null>(null);
  const prices = useTool<MarketPrices>('get_market_prices', { league, category, ...(deferred ? { query: deferred } : {}), limit: 50, ...(refresh ? { refresh: true } : {}) });
  const d = prices.data;

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Section title={t('build.market.prices')}>
        <div className="flex flex-wrap items-end gap-2">
          <div className="flex w-56 flex-col gap-1">
            <Label htmlFor={`${ids}-cat`} className="text-xs text-muted-foreground">
              {t('build.market.category')}
            </Label>
            <Select
              value={category}
              onValueChange={(v) => {
                setCategory(v);
                setSelected(null);
              }}
            >
              <SelectTrigger id={`${ids}-cat`} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {categories.map((c) => (
                  <SelectItem key={c} value={c}>
                    {categoryText(t, c)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="relative min-w-48 flex-1">
            <Label htmlFor={`${ids}-q`} className="sr-only">
              {t('build.market.search')}
            </Label>
            <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input id={`${ids}-q`} value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('build.market.search')} className="h-8 pl-8" />
          </div>
        </div>

        {d?.stale && (
          <output className="flex items-start gap-2 rounded-lg border border-warn/30 bg-warn-soft px-3 py-2 text-[0.8125rem]">
            <ClockAlertIcon className="mt-0.5 size-3.5 shrink-0 text-warn" />
            <span className="flex-1">
              {t('build.market.stale', { when: formatDateTime(locale, d.as_of) })}
              {(d.warnings ?? []).map((w) => (
                <span key={w} className="block text-xs text-muted-foreground">
                  {w}
                </span>
              ))}
            </span>
          </output>
        )}

        {prices.isError ? (
          <ToolErrorState error={prices.error} onRetry={() => void prices.refetch()} />
        ) : !d ? (
          <Skeleton className="h-72 rounded-xl" />
        ) : d.results.length === 0 ? (
          <EmptyBox title={t('build.market.none')} hint={t('build.market.noneHint')} />
        ) : (
          <div className="overflow-hidden rounded-xl border bg-card">
            <table className="w-full text-[0.8125rem]">
              <thead className="text-xs text-muted-foreground">
                <tr className="border-b">
                  <th className="px-3 py-2 text-left font-normal">{t('build.market.item')}</th>
                  <th className="px-3 py-2 text-right font-normal">{t('build.market.divine')}</th>
                  <th className="px-3 py-2 text-right font-normal">{t('build.market.exalted')}</th>
                  <th className="px-3 py-2 text-right font-normal">{t('build.market.change')}</th>
                  <th className="hidden px-3 py-2 text-right font-normal md:table-cell">{t('build.market.volume')}</th>
                  <th className="px-3 py-2 text-right font-normal">{t('build.market.confidence')}</th>
                </tr>
              </thead>
              <tbody>
                {d.results.map((r) => (
                  <PriceTableRow key={`${r.name}-${r.base ?? ''}`} row={r} selected={selected === r.name} onSelect={() => setSelected(r.name)} />
                ))}
              </tbody>
            </table>
          </div>
        )}
        {d && (
          <SourceLine
            source={d.source}
            asOf={d.as_of}
            extra={[d.fetched_at ? t('build.market.fetched', { when: formatRelative(locale, d.fetched_at) }) : null, d.note].filter(Boolean).join(' · ') || undefined}
          />
        )}
      </Section>

      {selected ? <History name={selected} league={league} category={category} /> : d && d.results.length > 0 && <p className="text-xs text-muted-foreground">{t('build.market.pickRow')}</p>}
    </div>
  );
}

function PriceTableRow({ row, selected, onSelect }: { row: PriceRow; selected: boolean; onSelect(): void }) {
  const { t, locale } = useI18n();
  const n = (v: number | null | undefined, digits: number) => (v == null ? '—' : v.toLocaleString(locale, { maximumFractionDigits: digits }));
  const change = row.change_7d_pct;
  return (
    <tr
      tabIndex={0}
      aria-selected={selected}
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect();
        }
      }}
      className={cn('cursor-pointer border-b outline-none last:border-0 hover:bg-muted/50 focus-visible:bg-muted/60', selected && 'bg-signal-soft hover:bg-signal-soft')}
    >
      <td className="px-3 py-1.5">
        <span className="font-medium">{row.name}</span>
        {row.base && <span className="ml-1.5 text-xs text-muted-foreground">{row.base}</span>}
        {row.stale && (
          <Badge variant="outline" className="ml-1.5 border-warn/40 text-[0.625rem] font-normal text-warn">
            {t('build.market.old')}
          </Badge>
        )}
        {row.reason && <span className="block text-xs text-muted-foreground">{row.reason}</span>}
      </td>
      <td className="px-3 py-1.5 text-right font-medium tabular-nums">{n(row.price, Math.abs(row.price ?? 0) < 1 ? 4 : 2)}</td>
      <td className="px-3 py-1.5 text-right text-muted-foreground tabular-nums">{n(row.price_exalted, 1)}</td>
      <td className={cn('px-3 py-1.5 text-right tabular-nums', change == null ? 'text-subtle-foreground' : 'text-muted-foreground')}>
        {change == null ? '—' : `${change.toLocaleString(locale, { maximumFractionDigits: 1, signDisplay: 'exceptZero' })}%`}
      </td>
      <td className="hidden px-3 py-1.5 text-right text-muted-foreground tabular-nums md:table-cell">{n(row.volume ?? row.listings, 0)}</td>
      <td className="px-3 py-1.5 text-right text-xs text-muted-foreground">{row.confidence ? t(`build.market.conf.${row.confidence}`) : '—'}</td>
    </tr>
  );
}

const chartConfig = { price: { label: 'Divine', color: 'var(--chart-1)' } } satisfies ChartConfig;

function History({ name, league, category }: { name: string; league: string; category: string }) {
  const { t, locale } = useI18n();
  const q = useTool<PriceHistory>('get_price_history', { name, league, category });
  const reduced = usePrefersReducedMotion();
  const series = q.data?.series[0];
  const data = useMemo(
    () =>
      (series?.points ?? []).map((p) => ({
        label: new Intl.DateTimeFormat(locale, { day: '2-digit', month: '2-digit' }).format(new Date(p.t ?? p.t_approx ?? '')),
        price: p.price,
      })),
    [series, locale],
  );
  const TrendIcon = q.data?.trend === 'up' ? TrendingUpIcon : q.data?.trend === 'down' ? TrendingDownIcon : MinusIcon;
  return (
    <Section title={t('build.market.history', { name })}>
      {q.isError ? (
        <ToolErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : !q.data ? (
        <Skeleton className="h-52 rounded-xl" />
      ) : (
        <div className="flex flex-col gap-3 rounded-xl border bg-card p-4">
          <div className="flex flex-wrap items-center gap-3 text-[0.8125rem]">
            <span className="flex items-center gap-1.5 font-medium">
              <TrendIcon className="size-4 text-muted-foreground" />
              {t(`build.market.trend.${q.data.trend}`)}
            </span>
            {q.data.change_pct != null && (
              <span className="text-muted-foreground tabular-nums">{q.data.change_pct.toLocaleString(locale, { maximumFractionDigits: 1, signDisplay: 'exceptZero' })}%</span>
            )}
            {series && <span className="text-xs text-subtle-foreground">{t('build.market.resolution', { v: series.resolution, unit: series.unit })}</span>}
          </div>
          {data.length > 1 ? (
            <ChartContainer config={chartConfig} className="aspect-auto h-44 w-full">
              <LineChart data={data} margin={{ left: 4, right: 8, top: 8, bottom: 0 }}>
                <CartesianGrid vertical={false} />
                <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={6} />
                <YAxis tickLine={false} axisLine={false} width={48} tickFormatter={(v: number) => v.toLocaleString(locale, { maximumFractionDigits: 3 })} domain={['auto', 'auto']} />
                <ChartTooltip content={<ChartTooltipContent />} />
                <Line dataKey="price" type="monotone" stroke="var(--color-price)" strokeWidth={2} dot={{ r: 2 }} isAnimationActive={!reduced} />
              </LineChart>
            </ChartContainer>
          ) : (
            <p className="text-[0.8125rem] text-muted-foreground">{t('build.market.noHistory')}</p>
          )}
          {series?.derived_from && <p className="text-[0.6875rem] text-subtle-foreground">{t('build.market.derived', { v: series.derived_from })}</p>}
          {q.data.note && <p className="text-xs text-muted-foreground">{q.data.note}</p>}
          <SourceLine source={series?.source} asOf={series?.as_of} />
        </div>
      )}
    </Section>
  );
}

function Converter({ league }: { league: string }) {
  const { t, locale } = useI18n();
  const ids = useId();
  const [amount, setAmount] = useState('1');
  const [from, setFrom] = useState(UNITS[0]!);
  const [to, setTo] = useState(UNITS[1]!);
  const run = useMutation({ mutationFn: (args: { amount: number; from: string; to: string }) => callTool<Conversion>('convert_currency', { ...args, league }) });
  const value = Number(amount.replace(',', '.'));
  const bad = amount.trim() === '' || !Number.isFinite(value) || value < 0;
  const d = run.data;
  return (
    <Section title={t('build.market.convert')}>
      <form
        className="flex flex-col gap-3 rounded-xl border bg-card p-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!bad && from.trim() && to.trim()) run.mutate({ amount: value, from: from.trim(), to: to.trim() });
        }}
      >
        <datalist id={`${ids}-units`}>
          {UNITS.map((u) => (
            <option key={u} value={u}>
              {u}
            </option>
          ))}
        </datalist>
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${ids}-amount`} className="text-xs text-muted-foreground">
            {t('build.market.amount')}
          </Label>
          <Input id={`${ids}-amount`} inputMode="decimal" value={amount} aria-invalid={bad || undefined} onChange={(e) => setAmount(e.target.value)} className="h-8 tabular-nums" />
        </div>
        <div className="grid grid-cols-[1fr_auto_1fr] items-end gap-2">
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${ids}-from`} className="text-xs text-muted-foreground">
              {t('build.market.from')}
            </Label>
            <Input id={`${ids}-from`} list={`${ids}-units`} value={from} onChange={(e) => setFrom(e.target.value)} className="h-8" />
          </div>
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label={t('build.market.swap')}
            onClick={() => {
              setFrom(to);
              setTo(from);
            }}
          >
            <ArrowRightLeftIcon />
          </Button>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${ids}-to`} className="text-xs text-muted-foreground">
              {t('build.market.to')}
            </Label>
            <Input id={`${ids}-to`} list={`${ids}-units`} value={to} onChange={(e) => setTo(e.target.value)} className="h-8" />
          </div>
        </div>
        <Button type="submit" className="self-start" disabled={bad || run.isPending || !from.trim() || !to.trim()}>
          {run.isPending ? <LoaderCircleIcon className="animate-spin motion-reduce:animate-none" /> : <ChartCandlestickIcon />}
          {t('build.market.convertRun')}
        </Button>

        {run.isError && <ToolErrorState error={run.error} />}
        {d && !run.isPending && (
          <div className="flex flex-col gap-1.5 border-t pt-3">
            <p className="text-xs text-muted-foreground tabular-nums">
              {d.amount.toLocaleString(locale)} {d.from} =
            </p>
            <p className="text-[1.75rem] leading-8 font-medium tracking-tight tabular-nums">
              {d.result.toLocaleString(locale, { maximumFractionDigits: d.result < 10 ? 4 : 2 })} <span className="text-base font-normal text-muted-foreground">{d.to}</span>
            </p>
            <p className="text-xs text-muted-foreground tabular-nums">
              {t('build.market.rate', { rate: d.rate.toLocaleString(locale, { maximumFractionDigits: 6 }), from: d.from, to: d.to })} · {t(`build.market.conf.${d.confidence}`)}
            </p>
            {d.stale && (
              <p className="flex items-start gap-2 text-xs text-warn">
                <ClockAlertIcon className="mt-0.5 size-3.5 shrink-0" />
                {t('build.market.stale', { when: formatDateTime(locale, d.as_of) })}
              </p>
            )}
            {d.note && <p className="text-[0.6875rem] text-subtle-foreground">{d.note}</p>}
            <SourceLine source={d.source} asOf={d.as_of} extra={d.league} />
          </div>
        )}
      </form>
    </Section>
  );
}

function categoryText(t: ReturnType<typeof useI18n>['t'], c: string) {
  const k = `build.market.cat.${c}`;
  const text = t(k);
  return text === k ? c : text;
}

function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    const m = window.matchMedia('(prefers-reduced-motion: reduce)');
    const on = () => setReduced(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return reduced;
}
