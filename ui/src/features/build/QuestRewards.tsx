import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { CheckIcon, LoaderCircleIcon, ScaleIcon, TriangleAlertIcon, XIcon } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { useI18n, type T } from '@/i18n/i18n';
import { callTool } from '@/lib/bridge';
import { formatDateTime } from '@/lib/format';
import { useTool } from '@/lib/query';
import type { BuildSummary, QuestRewardsState } from '@/lib/tool-types';
import { DeltaTable } from './DeltaTable';
import { toastToolError, useToolAvailable } from './hooks';
import type { ApplyQuestRewards, QuestHypothesis, QuestRewardRow } from './types';

// Campaign quest rewards of a build from before PoB2 0.27.0 (docs/decisoes.md D36). The backend says what is wrong
// with a code and fields (`quest_rewards` of the build answers); the sentences are written here. Every number of the
// before/after comes from `apply_quest_rewards`, which measures in PoB2; nothing is calculated on the screen.

/** The sentence of the notice, from the code and the evidence. */
function questRewardsText(t: T, state: QuestRewardsState): string {
  if (state.code === 'QUEST_REWARDS_COUNTED_TWICE') return t('build.quest.twice');
  // A newer build (created here, or corrected before) whose quest nodes were never taken or were taken off.
  const key = state.evidence === 'no_quest_nodes' && state.legacy === false ? 'build.quest.why.no_quest_nodes.current' : `build.quest.why.${state.evidence}`;
  const why = t(key, { tree: state.tree_version ?? '—' });
  return `${why === key ? t('build.quest.why.legacy_config') : why} ${t('build.quest.effect')}`;
}

function hypothesisText(t: T, h: QuestHypothesis): string | null {
  const key = `build.quest.hyp.${h.code}`;
  if (h.code === 'DEFAULTS_AS_OLD_POB' && !h.count) return null;
  const text = t(key, { n: String(h.count ?? 0), names: (h.names ?? []).join(', '), tree: h.tree_version ?? '—' });
  return text === key ? null : text;
}

/**
 * The amber notice of a build whose quest rewards the PoB2 in use does not count, with the one-step fix: "see what
 * changes" measures before and after in PoB2 and writes nothing; "apply" keeps the result as a new revision.
 */
export function QuestRewardsNotice({ state, buildId, className }: { state: QuestRewardsState; buildId: string; className?: string }) {
  const { t, locale } = useI18n();
  const client = useQueryClient();
  const available = useToolAvailable('apply_quest_rewards');
  const [open, setOpen] = useState(false);
  const fixable = state.code === 'QUEST_REWARDS_NOT_ALLOCATED' && !!available;
  const preview = useMutation({
    mutationFn: () => callTool<ApplyQuestRewards>('apply_quest_rewards', { build: buildId }),
    onError: (e) => {
      setOpen(false);
      toastToolError(t, e);
    },
  });
  const save = useMutation({
    mutationFn: () => callTool<ApplyQuestRewards>('apply_quest_rewards', { build: buildId, save: true }),
    onSuccess: async (d) => {
      setOpen(false);
      await Promise.all([client.invalidateQueries({ queryKey: ['tool'] }), client.invalidateQueries({ queryKey: ['copilot', 'status'] })]);
      toast.success(t('build.quest.done'), { description: d.revision ? t('build.quest.done.rev', { rev: d.revision }) : undefined });
    },
    onError: (e) => toastToolError(t, e),
  });
  const show = () => {
    setOpen(true);
    preview.mutate();
  };
  const d = preview.data;
  return (
    <div className={`rounded-lg border border-warn/30 bg-warn-soft px-3 py-2.5 text-[0.8125rem] ${className ?? ''}`}>
      <div className="flex items-start gap-2">
        <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0 text-warn" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="font-medium">{t(state.code === 'QUEST_REWARDS_COUNTED_TWICE' ? 'build.quest.title.twice' : 'build.quest.title')}</p>
          <p className="mt-0.5 max-w-prose text-muted-foreground">{questRewardsText(t, state)}</p>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
            {fixable && !open && (
              <Button size="xs" variant="outline" onClick={show}>
                <ScaleIcon /> {t('build.quest.preview')}
              </Button>
            )}
            <code className="font-mono text-[0.625rem] text-subtle-foreground">{state.code}</code>
          </div>
        </div>
      </div>
      {open && (
        <div className="mt-3 flex flex-col gap-3 border-t border-warn/30 pt-3">
          {preview.isPending || !d ? (
            <output className="flex items-center gap-2 text-muted-foreground">
              <LoaderCircleIcon className="size-3.5 animate-spin" aria-hidden /> {t('build.quest.measuring')}
            </output>
          ) : !d.applicable ? (
            <p className="text-muted-foreground">{t('build.quest.nothing')}</p>
          ) : (
            <>
              <p className="max-w-prose">{t(`build.quest.mode.${d.mode ?? 'nodes'}`, { n: String(d.rewards.length) })}</p>
              <DeltaTable deltas={d.deltas} locale={locale} />
              <RewardList title={t('build.quest.rewards', { n: String(d.rewards.length) })} rows={d.rewards} />
              {d.unmatched.length > 0 && <RewardList title={t('build.quest.unmatched', { n: String(d.unmatched.length) })} rows={d.unmatched} muted />}
              <div>
                <p className="text-xs font-medium">{t('build.quest.hypotheses')}</p>
                <ul className="mt-1 flex max-w-prose list-disc flex-col gap-0.5 pl-4 text-xs text-muted-foreground">
                  {d.hypotheses.map((h) => {
                    const text = hypothesisText(t, h);
                    return text ? <li key={h.code}>{text}</li> : null;
                  })}
                  {d.unticked > 0 && <li>{t('build.quest.hyp.unticked', { n: String(d.unticked) })}</li>}
                </ul>
              </div>
              <p className="text-[0.6875rem] text-subtle-foreground">
                {t('ui.summary.source', { source: d.source ?? '—', when: formatDateTime(locale, d.as_of) })} · {t('build.quest.notSaved')}
              </p>
            </>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {d?.applicable && !preview.isPending && (
              <Button size="sm" disabled={save.isPending} onClick={() => save.mutate()}>
                {save.isPending ? <LoaderCircleIcon className="animate-spin" /> : <CheckIcon />} {t('build.quest.apply')}
              </Button>
            )}
            <Button size="sm" variant="ghost" disabled={save.isPending} onClick={() => setOpen(false)}>
              <XIcon /> {t('build.quest.close')}
            </Button>
            {d?.applicable && !preview.isPending && <span className="text-xs text-muted-foreground">{t('build.quest.keeps')}</span>}
          </div>
        </div>
      )}
    </div>
  );
}

/** The rewards as they will be written: PoB2's own modifier lines (English, as in the build file) and their place. */
function RewardList({ title, rows, muted }: { title: string; rows: QuestRewardRow[]; muted?: boolean }) {
  const { t } = useI18n();
  return (
    <details className="text-xs">
      <summary className="cursor-pointer font-medium select-none">{title}</summary>
      <ul className={`mt-1 flex flex-col gap-0.5 ${muted ? 'text-subtle-foreground' : 'text-muted-foreground'}`}>
        {rows.map((r, i) => (
          <li key={`${i}-${r.lines.join('|')}`} className="flex flex-wrap items-baseline gap-x-2">
            <span className="text-foreground">{r.lines.join(' · ')}</span>
            {r.node && <span>{r.node.option ? `${r.node.name} · ${r.node.option}` : r.node.name}</span>}
            <span className="text-[0.6875rem] text-subtle-foreground">{t(r.origin === 'choice' ? 'build.quest.origin.choice' : 'build.quest.origin.default')}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

/**
 * The notice on top of a build area: read from the same `get_build_summary` call the overview makes (same cache key),
 * shown only when the backend flags the build.
 */
export function QuestRewardsBanner({ buildId }: { buildId: string }) {
  const summary = useTool<BuildSummary>('get_build_summary', { build: buildId, include_notables: false });
  const state = summary.data?.quest_rewards;
  if (!state) return null;
  return <QuestRewardsNotice key={`${buildId}:${summary.data?.build.revision}`} state={state} buildId={buildId} />;
}
