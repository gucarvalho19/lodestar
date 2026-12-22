import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { DownloadIcon, FolderOpenIcon, Loader2Icon, TriangleAlertIcon } from '@/components/icons';
import type { PobVersionInfo, Status } from '@ipc/copilot';
import type { PobValidationData } from '@ipc/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useI18n, type T } from '@/i18n/i18n';
import { bridge, copilot } from '@/lib/bridge';
import { saveConfig, useStatusAction } from './lib';
import { managedError, usePobManaged, usePobManagedAction } from './pob-managed';
import { ManagedPanel, ManagedProgress, OriginPicker } from './PobManaged';
import { Block, ExternalLink, Note, StateBadge } from './shared';

export const POB_URL = 'https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2';

/** What the version means for the player (docs/copiloto/integracao-ui.md §2.3), as sentences. */
function versionLines(t: T, info: Partial<PobVersionInfo> & { version?: string | null }): { text: string; warn: boolean }[] {
  const v = info.version ?? '';
  const latest = info.tested_latest ?? '';
  const out: { text: string; warn: boolean }[] = [];
  if (info.tested === 'yes') out.push({ text: t('settings.pob.tested.yes'), warn: false });
  if (info.tested === 'newer') out.push({ text: t('cp.newer', { v, latest }), warn: true });
  if (info.tested === 'older') out.push({ text: t('cp.older', { latest }), warn: true });
  if (info.tested === 'unknown') out.push({ text: t('settings.pob.tested.unknown'), warn: true });
  if (info.build_planner_export === false) out.push({ text: t('cp.noPlanner', { since: info.build_planner_export_since ?? '' }), warn: true });
  return out;
}

/**
 * PoB2: what is in use and its version, where it comes from (the player's folder or the copy the app keeps, D36), a
 * folder picker with a check before saving, and the "version changed" notice until the player closes it. `compact`
 * drops the block frame (first-run steps) and offers the download as the short path.
 */
export function PobBlock({ status, compact, onSaved }: { status: Status; compact?: boolean; onSaved?(): void }) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const action = useStatusAction();
  const managed = usePobManaged().data;
  const origin = usePobManagedAction();
  const [originError, setOriginError] = useState('');
  const source = managed?.source ?? 'folder';
  // With the managed copy in use, the folder the engine reads is not the player's: the field shows only theirs.
  const savedPath = status.config.pobPath || (source === 'managed' ? '' : status.pob?.path || '');
  const [path, setPath] = useState(savedPath);
  const [check, setCheck] = useState<{ good: boolean; data?: PobValidationData; error?: string } | null>(null);
  const [checking, setChecking] = useState(false);
  const [done, setDone] = useState('');

  const [seen, setSeen] = useState(savedPath);
  if (seen !== savedPath) {
    setSeen(savedPath);
    setPath(savedPath);
  }

  const busy = action.isPending || checking;
  const dirty = path.trim() !== savedPath;

  const validate = async (target = path.trim()) => {
    if (!target) return null;
    setChecking(true);
    setDone('');
    try {
      const r = await bridge.pob.validate(target);
      const result = r.ok && r.data.valid ? { good: true, data: r.data } : { good: false, error: r.ok ? r.data.message || t('settings.pob.invalid') : r.error || t('settings.pob.invalid') };
      setCheck(result);
      return result;
    } catch {
      setCheck({ good: false, error: t('settings.failed') });
      return null;
    } finally {
      setChecking(false);
    }
  };

  const pick = async () => {
    const chosen = await bridge.pob.pickFolder();
    if (!chosen) return;
    setPath(chosen);
    void validate(chosen);
  };

  const use = async () => {
    const result = check?.good && check.data?.path === path.trim() ? check : await validate();
    if (!result?.good) return;
    action.mutate(() => saveConfig(qc, { pobPath: path.trim() }), {
      onSuccess: () => {
        setDone(t('settings.pob.saved'));
        onSaved?.();
      },
      onError: () => setDone(''),
    });
  };

  const setSource = async (next: 'folder' | 'managed') => {
    if (next === source) return;
    setOriginError(await origin.run(() => bridge.pobManaged.set({ source: next })));
  };

  // First run: one click picks the managed copy and starts the download; the step moves on when it is in use.
  const waiting = useRef(false);
  const download = async () => {
    setOriginError('');
    const code = (await origin.run(() => bridge.pobManaged.set({ source: 'managed' }))) || (await origin.run(() => bridge.pobManaged.install()));
    if (code) setOriginError(code);
    else waiting.current = true;
  };
  useEffect(() => {
    if (!waiting.current || !managed || managed.job) return;
    if (managed.lastError) waiting.current = false;
    else if (managed.source === 'managed' && managed.current) {
      waiting.current = false;
      onSaved?.();
    }
  }, [managed, onSaved]);

  const pob = status.pob;
  const change = status.pobChange;
  const tone = pob ? (pob.tested === 'yes' ? 'on' : 'warn') : 'warn';

  const body = (
    <div className="flex flex-col gap-4">
      {change && (
        <output className="flex flex-wrap items-center gap-3 rounded-lg border border-warn/30 bg-warn-soft px-3 py-2 text-[0.8125rem]">
          <TriangleAlertIcon className="size-4 shrink-0 text-warn" />
          <span className="flex-1">
            {t('settings.pob.changed', { from: change.from, to: change.to })}
            {change.quest_rewards && <> {t('settings.pob.changed.quest', { n: String(change.quest_rewards.builds), names: change.quest_rewards.names.join(', ') })}</>}
          </span>
          <Button size="sm" variant="outline" disabled={action.isPending} onClick={() => action.mutate(() => copilot().dismissPobChange())}>
            {t('settings.pob.changed.ok')}
          </Button>
        </output>
      )}

      {!compact && (
        <div className="flex flex-col gap-1 rounded-lg border bg-muted/30 px-3 py-2.5">
          <span className="text-xs text-muted-foreground">{t('settings.pob.inUse')}</span>
          {pob ? (
            <>
              <span className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <span className="text-base font-medium tabular-nums">{pob.version ? t('settings.pob.version', { v: pob.version }) : t('settings.pob.versionUnknown')}</span>
                <code className="min-w-0 truncate font-mono text-xs text-muted-foreground" title={pob.path}>
                  {pob.path}
                </code>
              </span>
              {versionLines(t, pob).map((l) => (
                <span key={l.text} className={l.warn ? 'text-xs text-warn' : 'text-xs text-muted-foreground'}>
                  {l.text}
                </span>
              ))}
            </>
          ) : (
            <span className="text-[0.8125rem] text-warn">{t('settings.pob.none')}</span>
          )}
        </div>
      )}

      {compact && managed && (
        <div className="flex flex-col gap-2">
          {managed.job ? (
            <ManagedProgress managed={managed} onCancel={() => void origin.run(() => bridge.pobManaged.cancel())} />
          ) : (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <Button size="sm" disabled={origin.pending} onClick={() => void download()}>
                <DownloadIcon /> {t('settings.first.pob.download')}
              </Button>
              <span className="text-xs text-muted-foreground">{t('settings.first.pob.download.d')}</span>
            </div>
          )}
          {!managed.job && (originError || managed.lastError) && <Note good={false}>{managedError(t, originError || managed.lastError!.code)}</Note>}
          <span className="mt-2 text-[0.8125rem] font-medium">{t('settings.first.pob.or')}</span>
        </div>
      )}

      {!compact && managed && (
        <>
          <OriginPicker value={source} disabled={origin.pending || !!managed.job} onChange={(next) => void setSource(next)} />
          {originError && <Note good={false}>{managedError(t, originError)}</Note>}
        </>
      )}

      {!compact && managed && source === 'managed' && <ManagedPanel managed={managed} />}

      {(compact || source === 'folder') && (
      <div className="flex flex-col gap-2">
        <Label htmlFor="cp-pob" className="text-[0.8125rem]">
          {t('settings.pob.folder')}
        </Label>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            id="cp-pob"
            value={path}
            spellCheck={false}
            placeholder={'C:\\…\\Path of Building Community (PoE2)'}
            onChange={(e) => {
              setPath(e.target.value);
              setCheck(null);
              setDone('');
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void use();
            }}
            className="min-w-64 flex-1 font-mono text-xs placeholder:font-sans"
          />
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void pick()}>
            <FolderOpenIcon /> {t('cp.pick')}
          </Button>
          <Button size="sm" variant="outline" disabled={busy || !path.trim()} onClick={() => void validate()}>
            {checking && <Loader2Icon className="animate-spin" />}
            {t('cp.validate')}
          </Button>
          <Button size="sm" disabled={busy || !path.trim() || (!dirty && !!pob)} onClick={() => void use()}>
            {action.isPending && <Loader2Icon className="animate-spin" />}
            {t('settings.pob.use')}
          </Button>
        </div>
        {check?.good && check.data && (
          <output className="flex flex-col gap-0.5 text-[0.8125rem]">
            <span className="text-gain">
              {t('cp.valid')}
              {check.data.version ? ` · ${t('settings.pob.version', { v: check.data.version })}` : ''}
            </span>
            {versionLines(t, check.data)
              .filter((l) => l.warn)
              .map((l) => (
                <span key={l.text} className="text-xs text-warn">
                  {l.text}
                </span>
              ))}
          </output>
        )}
        {check && !check.good && <Note good={false}>{check.error}</Note>}
        <Note good>{done}</Note>
        {action.isError && <Note good={false}>{t('settings.failed')}</Note>}
      </div>
      )}
      <p className="text-xs text-muted-foreground">
        <ExternalLink url={POB_URL}>{t('settings.pob.get')}</ExternalLink>
      </p>
    </div>
  );

  if (compact) return body;
  return (
    <Block
      id="pob"
      title={t('settings.pob.title')}
      desc={t('settings.pob.desc')}
      state={<StateBadge tone={tone}>{pob?.version ? `PoB2 ${pob.version}` : t(pob ? 'settings.pob.versionUnknown' : 'settings.state.off')}</StateBadge>}
      egress={source === 'managed' ? t('settings.pob.m.egress') : null}
    >
      {body}
    </Block>
  );
}
