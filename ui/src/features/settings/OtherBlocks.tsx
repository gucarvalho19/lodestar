import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { DownloadIcon, Loader2Icon, MonitorIcon, MoonIcon, RotateCwIcon, SunIcon } from '@/components/icons';
import type { JevRoute, Status } from '@ipc/copilot';
import type { AppConfig, UpdateStatus } from '@ipc/types';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { useTheme, type ThemeChoice } from '@/app/theme';
import { useI18n, type T } from '@/i18n/i18n';
import { bridge, copilot } from '@/lib/bridge';
import { formatDateTime, formatNumber } from '@/lib/format';
import { known, STATUS_KEY, UPDATE_KEY, useStatusAction } from './lib';
import { Block, Note, Row, SecretField, StateBadge } from './shared';

const jevReason = (t: T, code: string, detail?: string) =>
  (known(t, `lab.jev.err.${code}`) ?? t('lab.jev.err.other', { code })) + (detail ? ` (${detail})` : '');

/**
 * Jev (TypeSafe) as the lab's decision provider (renderer/src/web/copilot/lab/jev-settings.component.ts). Each control
 * saves on its own. It judges candidates PoB2 already measured; it never produces a build number.
 */
export function JevBlock({ status }: { status: Status }) {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const action = useStatusAction();
  const [note, setNote] = useState<{ good: boolean; text: string } | null>(null);
  const [testing, setTesting] = useState(false);
  const j = status.jev;
  const busy = action.isPending || testing;

  if (!j)
    return (
      <Block id="jev" title={t('lab.jev.title')} desc={t('lab.jev.intro')} egress={t('settings.jev.egress')}>
        <p className="text-[0.8125rem] text-muted-foreground">{t('settings.jev.unavailable')}</p>
      </Block>
    );

  const run = (fn: () => Promise<Status>, ok?: string) =>
    action.mutate(fn, {
      onSuccess: () => setNote(ok ? { good: true, text: ok } : null),
      onError: () => setNote({ good: false, text: t('lab.jev.failed') }),
    });
  // Another route has another default model: the saved model goes back to "the route's default".
  const set = (change: { enabled?: boolean; route?: JevRoute }) =>
    run(() => copilot().jevSet({ enabled: change.enabled ?? j.switch, route: change.route ?? j.route, model: '' }));
  const test = async (key: string) => {
    if (key && /\s/.test(key)) return setNote({ good: false, text: t('lab.jev.badKey') });
    setTesting(true);
    setNote(null);
    try {
      const r = await copilot().jevTest(key || undefined);
      setNote(r.ok ? { good: true, text: t('lab.jev.testOk', { model: r.model }) } : { good: false, text: jevReason(t, r.code, r.error) });
      qc.setQueryData(STATUS_KEY, await copilot().status());
    } catch {
      setNote({ good: false, text: t('lab.jev.failed') });
    } finally {
      setTesting(false);
    }
  };

  const tone = j.enabled ? 'on' : j.switch ? 'warn' : 'off';
  return (
    <Block
      id="jev"
      title={t('lab.jev.title')}
      desc={t('lab.jev.intro')}
      state={<StateBadge tone={tone}>{t(tone === 'on' ? 'settings.state.on' : tone === 'warn' ? 'settings.state.noKey' : 'settings.state.off')}</StateBadge>}
      egress={t('settings.jev.egress')}
    >
      <ul className="flex max-w-prose list-disc flex-col gap-1.5 pl-4 text-[0.8125rem] text-muted-foreground marker:text-subtle-foreground">
        <li>{t('lab.jev.role')}</li>
        <li>{t('lab.jev.cost')}</li>
      </ul>
      <div className="flex flex-col gap-1">
        <Row label={t('lab.jev.switch')} htmlFor="cp-jev">
          <Switch id="cp-jev" checked={j.switch} disabled={busy} onCheckedChange={(v) => set({ enabled: v })} />
        </Row>
        <output className={tone === 'warn' ? 'block text-xs text-warn' : 'block text-xs text-muted-foreground'}>
          {t(j.enabled ? 'lab.jev.stateOn' : j.switch ? 'lab.jev.stateNoKey' : 'lab.jev.stateOff')}
        </output>
      </div>
      <Row label={t('lab.jev.route')} hint={t('lab.jev.model', { model: j.model })} htmlFor="cp-jev-route">
        <Select value={j.route} disabled={busy} onValueChange={(v) => set({ route: v as JevRoute })}>
          <SelectTrigger id="cp-jev-route" size="sm" className="w-72">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="typesafe">{t('lab.jev.routeTypesafe')}</SelectItem>
            <SelectItem value="vercel">{t('lab.jev.routeVercel')}</SelectItem>
          </SelectContent>
        </Select>
      </Row>
      <SecretField
        id="cp-jev-key"
        label={t('lab.jev.key')}
        saved={j.key}
        savedText={t('lab.jev.keySaved')}
        noneText={t('lab.jev.keyNone')}
        newPlaceholder={t('cp.fc.keyNew')}
        otherPlaceholder={t('cp.fc.keyOther')}
        saveText={t('lab.jev.keySave')}
        replaceText={t('lab.jev.keyReplace')}
        removeText={t('lab.jev.keyRemove')}
        testText={t('lab.jev.test')}
        busy={busy}
        maxLength={500}
        onSave={(key) => {
          if (/\s/.test(key)) {
            setNote({ good: false, text: t('lab.jev.badKey') });
            return false;
          }
          run(() => copilot().jevKey(key), t('lab.jev.keyStored'));
        }}
        onRemove={() => run(() => copilot().jevKey(null), t('lab.jev.keyRemoved'))}
        onTest={(key) => void test(key)}
        onTyping={() => setNote(null)}
      />
      {busy && (
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2Icon className="size-3.5 animate-spin" /> {t('lab.loading')}
        </p>
      )}
      <Note good={!!note?.good}>{note?.text}</Note>
      <div className="flex flex-col gap-2">
        <p className="text-xs font-medium text-muted-foreground">{t('settings.jev.usage.title')}</p>
        <dl className="grid grid-cols-3 overflow-hidden rounded-lg border">
          {[
            [t('settings.jev.usage.requests'), j.usage.requests],
            [t('settings.jev.usage.tokens'), j.usage.input_tokens],
            [t('settings.jev.usage.failures'), j.usage.failures],
          ].map(([label, value], i) => (
            <div key={String(label)} className={i < 2 ? 'border-r px-3 py-2' : 'px-3 py-2'}>
              <dt className="truncate text-[0.6875rem] text-muted-foreground">{label}</dt>
              <dd className="text-base font-medium tabular-nums">{formatNumber(locale, Number(value) || 0)}</dd>
            </div>
          ))}
        </dl>
      </div>
      {j.last && !j.last.ok && <Note good={false}>{t('lab.jev.lastError', { reason: jevReason(t, j.last.code ?? '', j.last.error) })}</Note>}
    </Block>
  );
}

/** App language (config `ui.lang`, the same field the Angular UI uses) and theme (this computer). */
export function InterfaceBlock() {
  const { t, lang, setLang } = useI18n();
  const { choice, setChoice } = useTheme();
  return (
    <Block id="interface" title={t('settings.interface.title')} desc={t('settings.interface.desc')} egress={null}>
      <Row label={t('settings.interface.lang')}>
        <ToggleGroup type="single" variant="outline" size="sm" aria-label={t('settings.interface.lang')} value={lang} onValueChange={(v) => v && setLang(v as 'pt-BR' | 'en')}>
          <ToggleGroupItem value="pt-BR">Português (Brasil)</ToggleGroupItem>
          <ToggleGroupItem value="en">English</ToggleGroupItem>
        </ToggleGroup>
      </Row>
      <Row label={t('settings.interface.theme')}>
        <ToggleGroup type="single" variant="outline" size="sm" aria-label={t('settings.interface.theme')} value={choice} onValueChange={(v) => v && setChoice(v as ThemeChoice)}>
          <ToggleGroupItem value="light">
            <SunIcon /> {t('ui.theme.light')}
          </ToggleGroupItem>
          <ToggleGroupItem value="dark">
            <MoonIcon /> {t('ui.theme.dark')}
          </ToggleGroupItem>
          <ToggleGroupItem value="system">
            <MonitorIcon /> {t('ui.theme.system')}
          </ToggleGroupItem>
        </ToggleGroup>
      </Row>
    </Block>
  );
}


/** Installed version, the update check and the auto-check switch (renderer/src/web/settings/settings-version). */
export function VersionBlock() {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const update = useQuery({ queryKey: UPDATE_KEY, queryFn: () => bridge.update.get() });
  const config = useQuery({ queryKey: ['app', 'config'], queryFn: () => bridge.config.get() });
  const [checking, setChecking] = useState(false);

  useEffect(() => bridge.update.onStatus((s) => qc.setQueryData(UPDATE_KEY, s)), [qc]);

  const check = async () => {
    setChecking(true);
    try {
      qc.setQueryData(UPDATE_KEY, await bridge.update.check());
    } catch {
      qc.setQueryData<UpdateStatus | null>(UPDATE_KEY, (s) => (s ? { ...s, state: 'error' } : s));
    } finally {
      setChecking(false);
    }
  };
  const setAuto = async (autoCheck: boolean) => {
    const cfg = config.data;
    const full: AppConfig = {
      version: cfg?.version ?? 1,
      updates: { autoCheck },
      ui: { lang: cfg?.ui?.lang ?? 'pt-BR', appScale: cfg?.ui?.appScale ?? 1 },
      window: { disableGpu: cfg?.window?.disableGpu ?? false },
    };
    qc.setQueryData(['app', 'config'], full);
    await bridge.config.set(full);
  };

  const up = update.data;
  const state = checking ? 'checking' : up?.state;
  return (
    <Block
      id="version"
      title={t('settings.version.title')}
      desc={t('settings.version.desc')}
      state={up?.state === 'available' ? <StateBadge tone="pending">{t('update.available', { v: up.latest ?? '' })}</StateBadge> : undefined}
      egress={t('settings.version.egress')}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/30 px-3 py-2.5">
        <div className="flex flex-col gap-0.5">
          <span className="text-base font-medium tabular-nums">
            {t('settings.version.current', { v: up?.current ?? '—' })}
            {up && <span className="ml-2 text-xs font-normal text-muted-foreground">· {t(`update.kind.${up.kind}`)}</span>}
          </span>
          <output className="block text-xs text-muted-foreground">
            {state === 'checking' && t('update.checking')}
            {state === 'none' && t('update.upToDate')}
            {state === 'available' && <span className="text-primary">{t('update.available', { v: up?.latest ?? '' })}</span>}
            {state === 'downloading' && t('update.downloading', { p: Math.round(up?.progress ?? 0) })}
            {state === 'installing' && t('update.installing')}
            {state === 'error' && <span className="text-warn">{t('settings.version.error')}</span>}
            {up?.checkedAt && state !== 'checking' && <span className="ml-2 text-subtle-foreground">{t('settings.version.checkedAt', { when: formatDateTime(locale, new Date(up.checkedAt).toISOString()) })}</span>}
          </output>
        </div>
        {up?.state === 'available' && up.kind !== 'dev' ? (
          <Button size="sm" onClick={() => void bridge.update.install()}>
            <DownloadIcon /> {t('update.install')}
          </Button>
        ) : (
          <Button size="sm" variant="outline" disabled={checking || state === 'downloading' || state === 'installing'} onClick={() => void check()}>
            {checking ? <Loader2Icon className="animate-spin" /> : <RotateCwIcon />} {t('update.checkNow')}
          </Button>
        )}
      </div>
      {up?.state === 'available' && up.kind === 'dev' && <p className="text-xs text-muted-foreground">{t('settings.version.devNote')}</p>}
      {up?.notes && <p className="max-w-prose text-xs whitespace-pre-line text-muted-foreground">{up.notes}</p>}
      <Row label={t('set.upd.auto')} hint={t('set.upd.auto.d')} htmlFor="set-auto-update">
        <Switch id="set-auto-update" checked={config.data?.updates?.autoCheck ?? true} disabled={config.isPending} onCheckedChange={(v) => void setAuto(v)} />
      </Row>
      {update.isError && <Note good={false}>{t('settings.version.error')}</Note>}
    </Block>
  );
}
