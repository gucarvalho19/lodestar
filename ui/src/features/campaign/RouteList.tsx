import { useState } from 'react';
import { CheckIcon, CrosshairIcon, RotateCcwIcon } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { useI18n } from '@/i18n/i18n';
import { cn } from '@/lib/utils';
import type { CampaignHook } from './hooks';
import { stepRewards, toRoman } from './model';
import { KindBadge, RewardChips, StepDetails } from './parts';

const ITEM_ON = 'px-2.5 text-xs data-[state=on]:border-primary/40 data-[state=on]:bg-signal-soft data-[state=on]:text-foreground';

/** Steps of one act; the current one open with its details. A click on a row makes it the current step. */
export function RouteList({ c }: { c: CampaignHook }) {
  const { t, lang } = useI18n();
  const { state, view, tracker } = c;
  const campaign = state.campaign!;
  const currentAct = view.current?.act ?? campaign.acts[0] ?? 1;
  // null = follow the current step's act.
  const [picked, setPicked] = useState<number | null>(null);
  const act = picked ?? currentAct;
  const steps = campaign.stepsOfAct(act);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <ToggleGroup type="single" size="sm" variant="outline" value={String(act)} onValueChange={(v) => v && setPicked(Number(v) === currentAct ? null : Number(v))} aria-label={t('campaign.tab.route')}>
          {campaign.acts.map((a) => (
            <ToggleGroupItem key={a} value={String(a)} className={ITEM_ON} aria-label={t('campaign.act', { n: a })}>
              {toRoman(a)}
              {a === currentAct && <span aria-hidden className="ml-1 size-1.5 rounded-full bg-primary" />}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <Button size="sm" variant="ghost" onClick={() => tracker.resetRoute()}>
          <RotateCcwIcon /> {t('campaign.route.reset')}
        </Button>
      </div>
      <ol className="overflow-hidden rounded-xl border bg-card">
        {steps.map((s) => {
          const here = s.index === view.index && !view.finished;
          const done = s.index < view.index || (view.finished && s.index <= view.index);
          const rewards = stepRewards(s);
          return (
            <li key={s.id} aria-current={here ? 'step' : undefined} className={cn('group border-b last:border-b-0', here && 'bg-signal-soft/60')}>
              <div className="flex items-start gap-3 px-3 py-2.5">
                <span className={cn('mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border font-mono text-[0.6875rem] tabular', here ? 'border-primary bg-primary text-primary-foreground' : done ? 'border-transparent bg-muted text-muted-foreground' : 'text-muted-foreground')}>
                  {done ? <CheckIcon className="size-3" /> : s.index + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={cn('font-medium', done && 'text-muted-foreground')}>{s.title}</span>
                    <KindBadge step={s} />
                    {here && <span className="text-xs font-medium text-primary">{t('campaign.step.here')}</span>}
                  </div>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {campaign.areaName(s.area)}
                    {s.target && <> → {campaign.areaName(s.target)}</>}
                  </p>
                  {here ? (
                    <div className="mt-2">
                      <StepDetails step={s} lang={lang} compact />
                    </div>
                  ) : (
                    rewards.length > 0 && (
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        <RewardChips items={rewards.flatMap((r) => r.items)} />
                      </div>
                    )
                  )}
                </div>
                {!here && (
                  <Button size="icon-sm" variant="ghost" className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100" aria-label={t('campaign.step.setHere')} title={t('campaign.step.setHere')} onClick={() => tracker.goTo(s.id)}>
                    <CrosshairIcon />
                  </Button>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
