import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Loader2Icon } from 'lucide-react';
import type { Config, Poe2dbTest, Status } from '@ipc/copilot';
import { Switch } from '@/components/ui/switch';
import { useI18n, type T } from '@/i18n/i18n';
import { copilot } from '@/lib/bridge';
import { formatDateTime, formatNumber } from '@/lib/format';
import { known, saveConfig, useStatusAction } from './lib';
import { Block, ExternalLink, Note, Row, SecretField, StateBadge } from './shared';

/** A source switch that saves on change (wiki, RePoE, PoE2DB). */
function useSourceSwitch(field: 'wiki' | 'repoe' | 'poe2db') {
  const qc = useQueryClient();
  const action = useStatusAction();
  const toggle = (value: boolean) => action.mutate(() => saveConfig(qc, { [field]: value } as Partial<Config>));
  return { toggle, busy: action.isPending, failed: action.isError };
}

function SourceSwitch({ id, label, checked, onChange, busy }: { id: string; label: string; checked: boolean; onChange(v: boolean): void; busy: boolean }) {
  return (
    <Row label={label} htmlFor={id}>
      {busy && <Loader2Icon className="size-3.5 animate-spin text-muted-foreground" />}
      <Switch id={id} checked={checked} disabled={busy} onCheckedChange={onChange} />
    </Row>
  );
}

export function WikiBlock({ status }: { status: Status }) {
  const { t } = useI18n();
  const sw = useSourceSwitch('wiki');
  const on = status.config.wiki;
  return (
    <Block
      id="wiki"
      title={t('cp.wiki')}
      desc={t('cp.wikiHint')}
      state={<StateBadge tone={on ? 'on' : 'off'}>{t(on ? 'settings.state.on' : 'settings.state.off')}</StateBadge>}
      egress={t('settings.wiki.egress')}
    >
      <SourceSwitch id="cp-wiki" label={t('settings.source.enable')} checked={on} onChange={sw.toggle} busy={sw.busy} />
      {sw.failed && <Note good={false}>{t('settings.failed')}</Note>}
      <p className="text-xs text-subtle-foreground">{t('cp.wikiCredit')}</p>
    </Block>
  );
}

export function RepoeBlock({ status }: { status: Status }) {
  const { t } = useI18n();
  const sw = useSourceSwitch('repoe');
  const on = status.config.repoe !== false;
  return (
    <Block
      id="repoe"
      title={t('cp.repoe')}
      desc={t('cp.repoeHint')}
      state={<StateBadge tone={on ? 'on' : 'off'}>{t(on ? 'settings.state.on' : 'settings.state.off')}</StateBadge>}
      egress={t('settings.repoe.egress')}
    >
      <SourceSwitch id="cp-repoe" label={t('settings.source.enable')} checked={on} onChange={sw.toggle} busy={sw.busy} />
      {sw.failed && <Note good={false}>{t('settings.failed')}</Note>}
      <p className="text-xs text-subtle-foreground">{t('cp.repoeCredit')}</p>
    </Block>
  );
}

/** The screen's sentence for a Firecrawl failure code; the backend's `error` is English, for the log. */
const fcReason = (t: T, code: string) => known(t, `cp.fc.err.${code}`) ?? t('cp.fc.err.other', { code });

function fcTestText(t: T, locale: string, r: Poe2dbTest): string {
  if (!r.ok) return fcReason(t, r.code);
  const n = (x: number) => formatNumber(locale, x);
  const credits =
    r.remaining_credits === null
      ? t('cp.fc.testOk')
      : r.plan_credits === null
        ? t('cp.fc.testCredits', { n: n(r.remaining_credits) })
        : t('cp.fc.testCreditsPlan', { n: n(r.remaining_credits), plan: n(r.plan_credits) });
  const end = r.period_end && Number.isFinite(Date.parse(r.period_end)) ? new Date(r.period_end).toLocaleDateString(locale) : '';
  return end ? `${credits} ${t('cp.fc.testRenew', { date: end })}` : credits;
}

/** PoE2DB through Firecrawl with the player's key (docs/copiloto/integracao-ui.md §2.4). */
export function Poe2dbBlock({ status }: { status: Status }) {
  const { t, locale } = useI18n();
  const sw = useSourceSwitch('poe2db');
  const keyAction = useStatusAction();
  const [note, setNote] = useState<{ good: boolean; text: string } | null>(null);
  const [testing, setTesting] = useState(false);
  const qc = useQueryClient();
  const fc = status.poe2db;
  if (!fc) return null;

  const on = status.config.poe2db === true;
  const tone = !on ? 'off' : fc.key ? 'on' : 'warn';
  const busy = keyAction.isPending || testing || sw.busy;

  const badKey = (key: string) => /\s/.test(key) || key.length > 512;
  const saveKey = (key: string | null) =>
    keyAction.mutate(() => copilot().poe2dbKey(key), {
      onSuccess: () => setNote({ good: true, text: t(key === null ? 'cp.fc.keyRemoved' : 'cp.fc.keyStored') }),
      onError: () => setNote({ good: false, text: t('cp.fc.keyFailed') }),
    });
  const test = async (key: string) => {
    if (key && badKey(key)) return setNote({ good: false, text: t('cp.fc.badKey') });
    setTesting(true);
    setNote(null);
    try {
      const r = await copilot().poe2dbTest(key || undefined);
      setNote({ good: r.ok, text: fcTestText(t, locale, r) });
      // The test can change what the status says about the saved key.
      qc.setQueryData(['copilot', 'status'], await copilot().status());
    } catch {
      setNote({ good: false, text: t('cp.fc.keyFailed') });
    } finally {
      setTesting(false);
    }
  };

  const [year, month] = String(fc.usage.month).split('-').map(Number);
  const monthName = year && month ? new Date(year, month - 1, 1).toLocaleDateString(locale, { month: 'long', year: 'numeric' }) : fc.usage.month;

  return (
    <Block
      id="poe2db"
      title={t('cp.fc.title')}
      desc={t('cp.fc.intro')}
      state={<StateBadge tone={tone}>{t(tone === 'on' ? 'settings.state.on' : tone === 'warn' ? 'settings.state.noKey' : 'settings.state.off')}</StateBadge>}
      egress={t('settings.poe2db.egress')}
    >
      <ul className="flex max-w-prose list-disc flex-col gap-1.5 pl-4 text-[0.8125rem] text-muted-foreground marker:text-subtle-foreground">
        <li>{t('cp.fc.cost')}</li>
        <li>
          {t('cp.fc.keyInfo')} <ExternalLink url="https://www.firecrawl.dev/">{t('cp.fc.site')}</ExternalLink>
        </li>
        <li>{t('cp.fc.thirdParty')}</li>
      </ul>

      <div className="flex flex-col gap-1">
        <SourceSwitch id="cp-poe2db" label={t('cp.fc.switch')} checked={on} onChange={sw.toggle} busy={sw.busy} />
        <output className={on && !fc.key ? 'block text-xs text-warn' : 'block text-xs text-muted-foreground'}>
          {t(!on ? 'cp.fc.stateOff' : fc.key ? 'cp.fc.stateOn' : 'cp.fc.stateNoKey')}
        </output>
        {sw.failed && <Note good={false}>{t('settings.failed')}</Note>}
      </div>

      <SecretField
        id="cp-poe2db-key"
        label={t('cp.fc.key')}
        saved={fc.key}
        savedText={t('cp.fc.keySaved')}
        noneText={t('cp.fc.keyNone')}
        newPlaceholder={t('cp.fc.keyNew')}
        otherPlaceholder={t('cp.fc.keyOther')}
        saveText={t('cp.fc.keySave')}
        replaceText={t('cp.fc.keyReplace')}
        removeText={t('cp.fc.keyRemove')}
        testText={t('cp.fc.keyTest')}
        busy={busy}
        onSave={(key) => {
          if (badKey(key)) {
            setNote({ good: false, text: t('cp.fc.badKey') });
            return false;
          }
          saveKey(key);
        }}
        onRemove={() => saveKey(null)}
        onTest={(key) => void test(key)}
        onTyping={() => setNote(null)}
      />
      <p className="-mt-2 text-xs text-subtle-foreground">{t('cp.fc.testHint')}</p>
      {(testing || keyAction.isPending) && (
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2Icon className="size-3.5 animate-spin" /> {t('cp.wait')}
        </p>
      )}
      <Note good={!!note?.good}>{note?.text}</Note>

      <div className="flex flex-col gap-2">
        <p className="text-xs font-medium text-muted-foreground">{t('settings.poe2db.usage')}</p>
        <dl className="grid grid-cols-3 overflow-hidden rounded-lg border">
          {[
            [t('settings.poe2db.usage.month', { month: monthName }), fc.usage.month_credits],
            [t('settings.poe2db.usage.pages'), fc.usage.month_pages],
            [t('settings.poe2db.usage.session'), fc.usage.session_credits],
          ].map(([label, value], i) => (
            <div key={String(label)} className={i < 2 ? 'border-r px-3 py-2' : 'px-3 py-2'}>
              <dt className="truncate text-[0.6875rem] text-muted-foreground">{label}</dt>
              <dd className="text-base font-medium tabular-nums">{formatNumber(locale, Number(value) || 0)}</dd>
            </div>
          ))}
        </dl>
        <p className="text-[0.6875rem] text-subtle-foreground">{t('cp.fc.usageNote')}</p>
      </div>

      {fc.blocked_until && <Note good={false}>{t('cp.fc.blocked', { time: formatDateTime(locale, fc.blocked_until) })}</Note>}
      {fc.last_error && <Note good={false}>{t('cp.fc.lastError', { date: formatDateTime(locale, fc.last_error.at), reason: fcReason(t, fc.last_error.code) })}</Note>}
    </Block>
  );
}
