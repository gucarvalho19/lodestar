import { useState } from 'react';
import { CheckCircle2Icon, CircleDashedIcon, DownloadIcon, FolderOpenIcon, Loader2Icon, RefreshCwIcon, Undo2Icon } from '@/components/icons';
import type { PobManagedReply, PobManagedSource, PobManagedStatus } from '@ipc/pob-managed';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { Switch } from '@/components/ui/switch';
import { useI18n } from '@/i18n/i18n';
import { bridge } from '@/lib/bridge';
import { formatDateTime, formatNumber, formatRelative } from '@/lib/format';
import { cn } from '@/lib/utils';
import { managedError, usePobManagedAction } from './pob-managed';
import { Note, Row } from './shared';

/** Decimal megabytes, the unit the texts use ("about 80 MB"). */
const megabytes = (bytes: number) => Math.max(0, Math.round(bytes / 1_000_000));

/** "My folder" or "Managed by Lodestar". Changing it only changes which folder the engine reads. */
export function OriginPicker({ value, disabled, onChange }: { value: PobManagedSource; disabled?: boolean; onChange(source: PobManagedSource): void }) {
  const { t } = useI18n();
  return (
    <fieldset className="grid gap-1.5 sm:grid-cols-2" disabled={disabled}>
      <legend className="mb-1.5 text-[0.8125rem] font-medium">{t('settings.pob.origin')}</legend>
      {(['folder', 'managed'] as const).map((id) => {
        const checked = value === id;
        return (
          <label
            key={id}
            className={cn(
              'flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2.5 transition-colors hover:border-border-strong has-focus-visible:ring-3 has-focus-visible:ring-ring/50',
              checked && 'border-primary/50 bg-signal-soft hover:border-primary/60',
              disabled && 'cursor-default opacity-70',
            )}
          >
            <input type="radio" name="cp-pob-origin" className="sr-only" checked={checked} onChange={() => onChange(id)} />
            {checked ? <CheckCircle2Icon className="mt-0.5 size-4 shrink-0 text-primary" /> : <CircleDashedIcon className="mt-0.5 size-4 shrink-0 text-subtle-foreground" />}
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="text-[0.8125rem] font-medium">{t(`settings.pob.origin.${id}`)}</span>
              <span className="text-xs text-muted-foreground">{t(`settings.pob.origin.${id}.d`)}</span>
            </span>
          </label>
        );
      })}
    </fieldset>
  );
}

/** The running download: what it is doing, how far it is, and the way out. */
export function ManagedProgress({ managed, onCancel }: { managed: PobManagedStatus; onCancel(): void }) {
  const { t, locale } = useI18n();
  const job = managed.job;
  if (!job) return null;
  const v = job.version ?? '';
  const text =
    job.phase === 'downloading'
      ? t('settings.pob.m.phase.downloading', { v, done: formatNumber(locale, job.filesDone), total: formatNumber(locale, job.filesTotal), mb: formatNumber(locale, megabytes(job.bytes)) })
      : t(`settings.pob.m.phase.${job.phase}`, { v });
  const value = job.phase === 'downloading' ? (job.filesTotal ? (job.filesDone / job.filesTotal) * 100 : 0) : job.phase === 'checking' ? 0 : 100;
  return (
    <div className="flex flex-col gap-2 rounded-lg border bg-muted/30 px-3 py-2.5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <output className="flex items-center gap-2 text-[0.8125rem] tabular-nums">
          <Loader2Icon className="size-3.5 shrink-0 animate-spin text-muted-foreground" />
          {text}
        </output>
        <Button size="sm" variant="ghost" onClick={onCancel}>
          {t('settings.pob.m.cancel')}
        </Button>
      </div>
      <Progress value={value} aria-label={text} />
    </div>
  );
}

/** The managed copy: installed and published versions, download or update, the way back, and where it lives. */
export function ManagedPanel({ managed }: { managed: PobManagedStatus }) {
  const { t, locale } = useI18n();
  const action = usePobManagedAction();
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const act = async (call: () => Promise<PobManagedReply>, ok = '') => {
    setError('');
    setDone('');
    const code = await action.run(call);
    if (code) setError(code);
    else setDone(ok);
  };

  const { current, latest, job, previous } = managed;
  const busy = action.pending || !!job;
  const iso = (ms: number | null | undefined) => (ms ? new Date(ms).toISOString() : null);
  const shownError = error || (!job ? (managed.lastError?.code ?? '') : '');
  const canInstall = !current || managed.updateAvailable;
  const label = current && latest ? t('settings.pob.m.update', { v: latest.version }) : t('settings.pob.m.download');

  return (
    <div className="flex flex-col gap-4">
      <dl className="grid gap-x-6 gap-y-2 rounded-lg border bg-muted/30 px-3 py-2.5 text-[0.8125rem] sm:grid-cols-[auto_1fr]">
        <dt className="text-xs text-muted-foreground sm:pt-0.5">{t('settings.pob.m.installed')}</dt>
        <dd className="flex flex-col gap-0.5">
          {current ? (
            <>
              <span className="font-medium tabular-nums">{t('settings.pob.m.installed.v', { v: current.version })}</span>
              {current.bytes !== null && current.files !== null && (
                <span className="text-xs text-muted-foreground tabular-nums">
                  {t('settings.pob.m.installed.meta', { size: formatNumber(locale, megabytes(current.bytes)), files: formatNumber(locale, current.files), when: formatDateTime(locale, iso(current.installedAt)) })}
                </span>
              )}
            </>
          ) : (
            <span className="text-warn">{t('settings.pob.m.none')}</span>
          )}
        </dd>
        <dt className="text-xs text-muted-foreground sm:pt-0.5">{t('settings.pob.m.published')}</dt>
        <dd className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="tabular-nums">{latest ? t('settings.pob.m.published.v', { v: latest.version, when: formatRelative(locale, iso(latest.checkedAt)) }) : t('settings.pob.m.published.unknown')}</span>
          <Button size="xs" variant="ghost" disabled={busy} onClick={() => void act(() => bridge.pobManaged.check())}>
            <RefreshCwIcon /> {t('settings.pob.m.check')}
          </Button>
        </dd>
      </dl>

      {job ? (
        <ManagedProgress managed={managed} onCancel={() => void act(() => bridge.pobManaged.cancel())} />
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          {canInstall ? (
            <Button size="sm" disabled={busy} onClick={() => void act(() => bridge.pobManaged.install())}>
              <DownloadIcon /> {label}
            </Button>
          ) : (
            latest && <span className="text-[0.8125rem] text-gain">{t('settings.pob.m.upToDate')}</span>
          )}
          {previous && (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void act(() => bridge.pobManaged.rollback(), t('settings.pob.m.rolledBack', { v: previous.version }))}>
              <Undo2Icon /> {t('settings.pob.m.rollback', { v: previous.version })}
            </Button>
          )}
        </div>
      )}

      {managed.pending && <Note good>{t('settings.pob.m.pending', { v: managed.pending.version })}</Note>}
      {managed.held && !job && <p className="text-xs text-muted-foreground">{t('settings.pob.m.held', { v: managed.held })}</p>}
      {managed.rejected && !job && shownError !== 'SMOKE_FAILED' && <Note good={false}>{t('settings.pob.m.rejected', { v: managed.rejected.version })}</Note>}
      {shownError && <Note good={false}>{managedError(t, shownError)}</Note>}
      {!shownError && managed.checkError && !job && <Note good={false}>{t('settings.pob.m.checkFailed', { code: managed.checkError.code })}</Note>}
      <Note good>{done}</Note>

      <Row label={t('settings.pob.m.auto')} hint={t('settings.pob.m.auto.d')} htmlFor="cp-pob-auto">
        <Switch id="cp-pob-auto" checked={managed.autoUpdate} disabled={action.pending} onCheckedChange={(v) => void act(() => bridge.pobManaged.set({ autoUpdate: v }))} />
      </Row>

      <div className="flex flex-col gap-1.5">
        <span className="text-[0.8125rem] font-medium">{t('settings.pob.m.dir')}</span>
        <div className="flex flex-wrap items-center gap-2">
          <code className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground" title={managed.baseDir}>
            {managed.baseDir}
          </code>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void act(() => bridge.pobManaged.pickDir())}>
            <FolderOpenIcon /> {t('settings.pob.m.dir.pick')}
          </Button>
          {managed.customDir && (
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => void act(() => bridge.pobManaged.pickDir(true))}>
              {t('settings.pob.m.dir.reset')}
            </Button>
          )}
        </div>
        <p className="text-xs text-muted-foreground">{t('settings.pob.m.dir.note')}</p>
      </div>

      <p className="text-xs text-muted-foreground">{t('settings.pob.m.scope')}</p>
    </div>
  );
}
