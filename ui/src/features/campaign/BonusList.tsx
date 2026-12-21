import { useMemo, useState } from 'react';
import { CheckIcon, CircleDashedIcon, CrosshairIcon } from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { useI18n } from '@/i18n/i18n';
import { cn } from '@/lib/utils';
import type { CampaignHook } from './hooks';
import { bonusSteps } from './model';

type Filter = 'all' | 'pending' | 'done';
const ITEM_ON = 'px-2.5 text-xs data-[state=on]:border-primary/40 data-[state=on]:bg-signal-soft data-[state=on]:text-foreground';

/** Permanent bonuses of the campaign (resistances, spirit, passives) by act; "done" follows the route's current step. */
export function BonusList({ c, onGo }: { c: CampaignHook; onGo(): void }) {
  const { t } = useI18n();
  const { state, view, tracker } = c;
  const campaign = state.campaign!;
  const [filter, setFilter] = useState<Filter>('all');
  const rows = useMemo(() => {
    const index = new Map(campaign.steps.map((s) => [s.id, s.index]));
    return campaign.bonuses.map((b, i) => {
      const { stepId, doneId } = bonusSteps(campaign, b);
      const doneAt = index.get(doneId) ?? Infinity;
      return { key: `${b.act}-${i}`, b, stepId, done: view.finished || view.index > doneAt };
    });
  }, [campaign, view.index, view.finished]);
  const doneCount = rows.filter((r) => r.done).length;
  const shown = rows.filter((r) => filter === 'all' || (filter === 'done') === r.done);
  const acts = [...new Set(shown.map((r) => r.b.act))];

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="max-w-prose text-xs text-muted-foreground">{t('campaign.rewards.desc')}</p>
        <div className="flex items-center gap-3">
          <span className="text-xs text-muted-foreground tabular">{t('campaign.rewards.count', { done: doneCount, total: rows.length })}</span>
          <ToggleGroup type="single" size="sm" variant="outline" value={filter} onValueChange={(v) => v && setFilter(v as Filter)} aria-label={t('campaign.tab.rewards')}>
            <ToggleGroupItem value="all" className={ITEM_ON}>
              {t('campaign.rewards.all')}
            </ToggleGroupItem>
            <ToggleGroupItem value="pending" className={ITEM_ON}>
              {t('campaign.rewards.pending')}
            </ToggleGroupItem>
            <ToggleGroupItem value="done" className={ITEM_ON}>
              {t('campaign.rewards.done')}
            </ToggleGroupItem>
          </ToggleGroup>
        </div>
      </div>
      {acts.map((act) => (
        <section key={act} aria-label={t('campaign.act', { n: act })} className="overflow-hidden rounded-xl border bg-card">
          <h3 className="border-b bg-muted/40 px-3 py-1.5 text-xs font-medium text-muted-foreground">
            {t('campaign.act', { n: act })}
          </h3>
          <ul>
            {shown
              .filter((r) => r.b.act === act)
              .map(({ key, b, stepId, done }) => (
                <li key={key} className="group flex items-start gap-3 border-b px-3 py-2.5 last:border-b-0">
                  {done ? <CheckIcon className="mt-0.5 size-4 shrink-0 text-gain" aria-label={t('campaign.rewards.done')} /> : <CircleDashedIcon className="mt-0.5 size-4 shrink-0 text-subtle-foreground" aria-label={t('campaign.rewards.pending')} />}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={cn('font-medium', done && 'text-muted-foreground')}>{b.title}</span>
                      {b.where && <span className="text-xs text-muted-foreground">{t('campaign.rewards.where', { area: b.where })}</span>}
                    </div>
                    <p className="mt-0.5 max-w-prose text-xs text-muted-foreground">{b.how}</p>
                    {b.options?.length ? (
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {b.options.map((o) => (
                          <Badge key={o} variant="outline" className="h-auto min-h-5 px-1.5 py-0.5 text-left text-[0.6875rem] font-normal whitespace-normal">
                            {o}
                          </Badge>
                        ))}
                      </div>
                    ) : null}
                    {b.warn && <p className="mt-1 text-xs text-warn">{b.warn}</p>}
                  </div>
                  {stepId && (
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                      aria-label={t('campaign.rewards.go')}
                      title={t('campaign.rewards.go')}
                      onClick={() => {
                        tracker.goTo(stepId);
                        onGo();
                      }}
                    >
                      <CrosshairIcon />
                    </Button>
                  )}
                </li>
              ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
