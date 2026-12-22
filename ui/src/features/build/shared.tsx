import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { AlertCircleIcon, DownloadIcon, FlagIcon, InfoIcon, RotateCwIcon, TriangleAlertIcon, UserRoundIcon, XIcon } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Page } from '@/components/page';
import { useI18n } from '@/i18n/i18n';
import { copilot, ToolError } from '@/lib/bridge';
import { formatDateTime } from '@/lib/format';
import { useCopilotStatus } from '@/lib/status';
import { useSelectedBuild } from '@/lib/selection';
import type { BuildRole } from '@/lib/tool-types';
import { KnowledgeNotice } from '@/features/settings/KnowledgeBlock';
import { cn } from '@/lib/utils';
import { splitWarning, toolErrorText, toolReasonText, warningText } from './engine-text';
import { toastToolError } from './hooks';
import { QuestRewardsBanner } from './QuestRewards';

/** Source and date of a result, as small metadata. Both come from the backend; nothing here is made up. */
export function SourceLine({ source, asOf, extra, className }: { source?: string | null; asOf?: string | null; extra?: ReactNode; className?: string }) {
  const { t, locale } = useI18n();
  if (!source && !asOf) return null;
  return (
    <p className={cn('text-[0.6875rem] text-subtle-foreground', className)}>
      {t('ui.summary.source', { source: source ?? '—', when: formatDateTime(locale, asOf) })}
      {extra && <> · {extra}</>}
    </p>
  );
}

/** A failed call with the backend's code put in words, the backend's own message under it, and "Try again". */
export function ToolErrorState({ error, onRetry, className }: { error: unknown; onRetry?: () => void; className?: string }) {
  const { t } = useI18n();
  const code = error instanceof ToolError ? error.code : null;
  const message = error instanceof Error ? error.message : String(error);
  const details = error instanceof ToolError ? error.details : null;
  const sentence = toolErrorText(t, code, message, details);
  // A refusal the screen explains by its reason shows the code and the reason, not the backend's English sentence.
  const explained = toolReasonText(t, code, details) !== null;
  return (
    <div role="alert" className={cn('flex items-start gap-3 rounded-lg border border-loss/30 bg-loss-soft p-3 text-sm', className)}>
      <AlertCircleIcon className="mt-0.5 size-4 shrink-0 text-loss" />
      <div className="min-w-0 flex-1">
        <p className="font-medium">{sentence}</p>
        {explained && (
          <p className="mt-0.5 font-mono text-xs break-words text-muted-foreground">
            {code} · {details?.reason}
          </p>
        )}
        {!explained && sentence !== message && (
          <p className="mt-0.5 text-[0.8125rem] break-words text-muted-foreground">
            {code && <code className="mr-1.5 font-mono text-xs">{code}</code>}
            {message}
          </p>
        )}
      </div>
      {onRetry && (
        <Button size="sm" variant="outline" onClick={onRetry}>
          <RotateCwIcon /> {t('ui.error.retry')}
        </Button>
      )}
    </div>
  );
}

/** Dashed box with one sentence of what to do, and an optional action. */
export function EmptyBox({ title, hint, action, className }: { title: ReactNode; hint?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cn('flex flex-col items-center gap-2 rounded-xl border border-dashed px-4 py-8 text-center', className)}>
      <p className="font-medium">{title}</p>
      {hint && <p className="max-w-prose text-xs text-muted-foreground">{hint}</p>}
      {action && <div className="mt-1">{action}</div>}
    </div>
  );
}

/**
 * Engine warnings ("CODE: detail") as sentences, amber: they are the engine's, not the screen's judgment. The quest
 * reward warning is left out: every build area shows it once on top, with its fix (QuestRewards.tsx).
 */
export function WarningList({ warnings, className }: { warnings: string[]; className?: string }) {
  const { t, locale } = useI18n();
  const rows = warnings.filter((w) => !w.startsWith('QUEST_REWARDS_'));
  if (!rows.length) return null;
  return (
    <ul className={cn('flex flex-col gap-1.5', className)}>
      {rows.map((w) => (
        <li key={w} className="flex items-start gap-2 rounded-lg border border-warn/30 bg-warn-soft px-3 py-2 text-[0.8125rem]">
          <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0 text-warn" />
          <span className="flex-1">{warningText(t, locale, w)}</span>
          <code className="font-mono text-[0.625rem] text-subtle-foreground">{splitWarning(w).code}</code>
        </li>
      ))}
    </ul>
  );
}

/**
 * The PoB2 notices every build area shows: the engine could not start, the PoB2 folder changed version since last
 * time (until the player dismisses it: `dismissPobChange`), or the version is newer/older than the checked one.
 * Last, the knowledge-base notice (a new game patch or a newer PoB2 was published; D34).
 */
export function EngineNotices() {
  const { t } = useI18n();
  const status = useCopilotStatus();
  const client = useQueryClient();
  const s = status.data;
  if (!s) return null;
  const dismiss = async () => {
    try {
      client.setQueryData(['copilot', 'status'], await copilot().dismissPobChange());
    } catch (e) {
      toastToolError(t, e);
    }
  };
  return (
    <>
      {s.error && (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-loss/30 bg-loss-soft px-3 py-2 text-[0.8125rem]">
          <AlertCircleIcon className="mt-0.5 size-3.5 shrink-0 text-loss" />
          <span className="flex-1">
            {t('cp.engine')} · {s.error}
          </span>
          <Button size="xs" variant="outline" asChild>
            <Link to="/configuracoes?s=copilot&focus=pob">{t('build.engine.openSettings')}</Link>
          </Button>
        </div>
      )}
      {!s.error && !s.mock && !s.config.pobPath && !s.pob?.path && (
        <output className="flex items-start gap-2 rounded-lg border px-3 py-2 text-[0.8125rem]">
          <InfoIcon className="mt-0.5 size-3.5 shrink-0 text-primary" />
          <span className="flex-1">{t('build.engine.noPath')}</span>
          <Button size="xs" asChild>
            <Link to="/configuracoes?s=copilot&focus=pob">{t('build.engine.setPob')}</Link>
          </Button>
        </output>
      )}
      {s.pobChange && (
        <output className="flex items-start gap-2 rounded-lg border border-primary/30 bg-signal-soft px-3 py-2 text-[0.8125rem]">
          <InfoIcon className="mt-0.5 size-3.5 shrink-0 text-primary" />
          <span className="flex-1">
            {t('cp.pobChanged', { from: s.pobChange.from, to: s.pobChange.to })}
            {s.pobChange.quest_rewards && <> {t('cp.pobChanged.quest', { n: String(s.pobChange.quest_rewards.builds), names: s.pobChange.quest_rewards.names.join(', ') })}</>}
          </span>
          <Button size="xs" variant="ghost" onClick={() => void dismiss()}>
            <XIcon /> {t('cp.dismiss')}
          </Button>
        </output>
      )}
      {s.pob?.tested === 'newer' && (
        <output className="flex items-start gap-2 rounded-lg border px-3 py-2 text-[0.8125rem] text-muted-foreground">
          <InfoIcon className="mt-0.5 size-3.5 shrink-0" />
          {t('cp.newer', { v: s.pob.version ?? '—', latest: s.pob.tested_latest })}
        </output>
      )}
      {s.pob?.tested === 'older' && (
        <output className="flex items-start gap-2 rounded-lg border border-warn/30 bg-warn-soft px-3 py-2 text-[0.8125rem]">
          <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0 text-warn" />
          {t('cp.older', { latest: s.pob.tested_latest })}
        </output>
      )}
      <KnowledgeNotice />
    </>
  );
}

/**
 * The page frame of the build areas: engine notices on top, then the selected build's content, or the right state
 * when the build list is loading, failed or empty.
 */
export function BuildAreaPage({
  title,
  sub,
  actions,
  children,
}: {
  title: string;
  sub: string;
  actions?: ReactNode;
  children: (buildId: string) => ReactNode;
}) {
  const { id, list, builds } = useSelectedBuild();
  return (
    <Page title={title} sub={sub} actions={actions} className="flex flex-col gap-6">
      <EngineNotices />
      {list.isPending ? (
        <div className="flex flex-col gap-3">
          <Skeleton className="h-24 rounded-xl" />
          <Skeleton className="h-48 rounded-xl" />
        </div>
      ) : list.isError ? (
        <ToolErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : builds.length === 0 || !id ? (
        <NoBuildState />
      ) : (
        <>
          <QuestRewardsBanner buildId={id} />
          {children(id)}
        </>
      )}
    </Page>
  );
}

/** No build yet: send the player to the import on the overview. */
export function NoBuildState() {
  const { t } = useI18n();
  return (
    <EmptyBox
      title={t('build.noBuild.title')}
      hint={t('build.noBuild.hint')}
      action={
        <Button size="sm" asChild>
          <Link to="/copilot?import=1">
            <DownloadIcon /> {t('build.import.open')}
          </Link>
        </Button>
      }
    />
  );
}

/** "Heuristic"/"judgment" tag: what the backend marks as a rule of thumb, never in green or red. */
export function JudgmentTag({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex items-center rounded-sm border border-dashed border-border-strong px-1 text-[0.625rem] leading-4 text-subtle-foreground">
      {children}
    </span>
  );
}

/** Shown while an area's code loads on its first visit (a lazy route): the page's shape, no text. */
export function AreaFallback() {
  return (
    <div aria-busy="true" className="flex flex-col gap-4 p-6">
      <Skeleton className="h-8 w-48" />
      <Skeleton className="h-4 w-80" />
      <Skeleton className="h-64 rounded-xl" />
    </div>
  );
}

/**
 * What a build is to the player (D40): the reference or their own character. Neutral on purpose: the role is a label,
 * not a state of the engine, so it takes no color of its own (ui/DESIGN.md §2.1).
 */
export function RoleBadge({ role, className }: { role?: BuildRole | null; className?: string }) {
  const { t } = useI18n();
  if (role !== 'reference' && role !== 'character') return null;
  const Icon = role === 'reference' ? FlagIcon : UserRoundIcon;
  return (
    <span className={cn('inline-flex shrink-0 items-center gap-1 rounded-sm border border-border-strong px-1.5 text-[0.6875rem] leading-5 text-foreground/80', className)}>
      <Icon className="size-3" />
      {t(`build.role.${role}`)}
    </span>
  );
}
