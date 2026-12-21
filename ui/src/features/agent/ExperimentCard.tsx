import { FlaskConicalIcon, SquareArrowOutUpRightIcon } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { useI18n } from '@/i18n/i18n';
import type { LabViewRef } from '@/features/lab/LabView';
import type { ExperimentProgress } from './session';

const RUNNING = new Set(['running', 'queued', 'starting']);

/**
 * An experiment the agent started, while PoB2 measures its candidates (`get_experiment`, read by the session). The
 * numbers of each candidate are drawn by the lab view when the result arrives; this card only says how far it is.
 */
export function ExperimentCard({ exp, onOpen }: { exp: ExperimentProgress; onOpen(view: LabViewRef): void }) {
  const { t, locale } = useI18n();
  const running = RUNNING.has(exp.status);
  const known = exp.done !== undefined && exp.total !== undefined && exp.total > 0;
  const statusKey = `agent.exp.status.${exp.status}`;
  const status = t(statusKey) === statusKey ? exp.status : t(statusKey);
  return (
    <section aria-label={t('agent.exp.title')} className="flex flex-col gap-2 rounded-lg border bg-card p-3">
      <div className="flex items-center gap-2">
        <FlaskConicalIcon aria-hidden className="size-4 shrink-0 text-primary" />
        <p className="min-w-0 flex-1 truncate text-sm font-medium">{exp.title || t('agent.exp.title')}</p>
        {exp.experiment && (
          <Button
            size="xs"
            variant="ghost"
            onClick={() => onOpen({ type: 'experiment', experiment: exp.experiment, build: exp.build })}
          >
            <SquareArrowOutUpRightIcon /> {t('agent.lab.open')}
          </Button>
        )}
      </div>
      {running && known && <Progress value={(100 * exp.done!) / exp.total!} aria-label={t('agent.exp.title')} />}
      <p className="text-xs text-muted-foreground tabular-nums" aria-live="polite">
        {[
          status,
          known
            ? t('agent.exp.progress', { done: exp.done!.toLocaleString(locale), total: exp.total!.toLocaleString(locale) })
            : exp.total
              ? t('agent.exp.candidates', { n: exp.total.toLocaleString(locale) })
              : '',
        ]
          .filter(Boolean)
          .join(' · ')}
      </p>
      {exp.experiment && <p className="font-mono text-[0.6875rem] text-subtle-foreground">{exp.experiment}</p>}
    </section>
  );
}
