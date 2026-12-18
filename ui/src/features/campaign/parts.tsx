import { Badge } from '@/components/ui/badge';
import { useI18n } from '@/i18n/i18n';
import { cn } from '@/lib/utils';
import { optionalInfo, stepRewards, type FlatStep, type RewardItem } from './model';

export function KindBadge({ step }: { step: FlatStep }) {
  const { t } = useI18n();
  return (
    <Badge variant={step.kind === 'boss' ? 'secondary' : 'outline'} className="h-5 px-1.5 text-[0.6875rem]">
      {t(`campaign.kind.${step.kind}`)}
    </Badge>
  );
}

/** Notes, rewards and optional side areas of one step. */
export function StepDetails({ step, lang, compact }: { step: FlatStep; lang: 'pt-BR' | 'en'; compact?: boolean }) {
  const { t } = useI18n();
  const rewards = stepRewards(step);
  const optionals = (step.optionals ?? []).map((o) => optionalInfo(o, lang));
  if (!step.notes?.length && !rewards.length && !optionals.length) return null;
  return (
    <div className={cn('flex flex-col gap-2 text-[0.8125rem]', compact && 'text-xs')}>
      {step.notes?.length ? (
        <ul className="flex list-disc flex-col gap-0.5 pl-4 text-muted-foreground marker:text-subtle-foreground">
          {step.notes.map((n, i) => (
            <li key={i}>{n}</li>
          ))}
        </ul>
      ) : null}
      {rewards.map((r, i) => (
        <div key={i} className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-muted-foreground">{r.from ? t('campaign.step.rewardFrom', { who: r.from }) : t('campaign.step.reward')}:</span>
          <RewardChips items={r.items} />
        </div>
      ))}
      {optionals.map((o, i) => (
        <div key={i} className="flex flex-wrap items-center gap-1.5 text-muted-foreground">
          <Badge variant="outline" className="h-5 px-1.5 text-[0.6875rem]">
            {t('campaign.step.optional')}
          </Badge>
          <span>{o.text}</span>
          {o.items.length > 0 && <RewardChips items={o.items} />}
        </div>
      ))}
    </div>
  );
}

/** Reward names as the game writes them; gems and permanent bonuses stand out a little. */
export function RewardChips({ items }: { items: RewardItem[] }) {
  return (
    <>
      {items.map((it, i) => (
        <Badge key={i} variant="outline" className={cn('h-auto min-h-5 px-1.5 py-0.5 text-left text-[0.6875rem] font-normal whitespace-normal', (it.kind === 'gem' || it.kind === 'passive' || it.kind === 'book') && 'border-primary/30 text-foreground')}>
          {it.label}
        </Badge>
      ))}
    </>
  );
}
