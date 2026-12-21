import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { KeyRoundIcon, Loader2Icon } from '@/components/icons';
import type { Config, Poe2dbTest, Status } from '@ipc/copilot';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { useI18n, type T } from '@/i18n/i18n';
import { copilot } from '@/lib/bridge';
import { formatDateTime, formatNumber } from '@/lib/format';
import { forumReason, known, saveConfig, useStatusAction } from './lib';
import { Block, ExternalLink, Note, Row, SecretField, StateBadge } from './shared';

/** The Terms of Use the forum block cites (clause 7, "Restrictions"). Only a link for the player's browser. */
const GGG_TERMS_URL = 'https://www.pathofexile.com/legal/terms-of-use-and-privacy-policy';
/** The field of the Firecrawl key, in the PoE2DB block: the forum block sends the player there. */
const FIRECRAWL_KEY_FIELD = 'cp-poe2db-key';

/** A source switch that saves on change (wiki, RePoE, PoE2DB, official forum). */
function useSourceSwitch(field: 'wiki' | 'repoe' | 'poe2db' | 'forum') {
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
      {/* The same key turns the official forum on (its switch comes on): said where the key is saved. */}
      {status.forum?.switch && <p className="max-w-prose text-xs text-muted-foreground">{t('settings.forum.keyShared')}</p>}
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

/** Why the forum is paused or failed, in the player's language. */

/**
 * The official forum as a source of patch notes, read through Firecrawl with the player's key (docs/decisoes.md D37).
 * The switch comes on; without the key nothing is read, and the block says so and points at the key field.
 */
export function ForumBlock({ status }: { status: Status }) {
  const { t, locale } = useI18n();
  const sw = useSourceSwitch('forum');
  const fo = status.forum;
  if (!fo) return null;

  const on = status.config.forum !== false;
  const tone = !on ? 'off' : fo.key ? 'on' : 'warn';
  const n = (x: number) => formatNumber(locale, Number(x) || 0);
  const [year, month] = String(fo.usage.month).split('-').map(Number);
  const monthName = year && month ? new Date(year, month - 1, 1).toLocaleDateString(locale, { month: 'long', year: 'numeric' }) : fo.usage.month;
  const toKey = () => {
    const field = document.getElementById(FIRECRAWL_KEY_FIELD);
    field?.scrollIntoView({ block: 'center' });
    field?.focus({ preventScroll: true });
  };

  return (
    <Block
      id="forum"
      title={t('settings.forum.title')}
      desc={t('settings.forum.intro')}
      state={<StateBadge tone={tone}>{t(tone === 'on' ? 'settings.state.on' : tone === 'warn' ? 'settings.forum.needsKey' : 'settings.state.off')}</StateBadge>}
      egress={t('settings.forum.egress')}
    >
      <ul className="flex max-w-prose list-disc flex-col gap-1.5 pl-4 text-[0.8125rem] text-muted-foreground marker:text-subtle-foreground">
        <li>{t('settings.forum.who')}</li>
        <li>
          {t('settings.forum.terms')} <ExternalLink url={GGG_TERMS_URL}>{t('settings.forum.termsLink')}</ExternalLink>
        </li>
        <li>{t('settings.forum.cost', { hours: fo.list_interval_hours, perDay: Math.round(24 / (fo.list_interval_hours || 6)), cap: fo.usage.daily_cap })}</li>
        <li>{t('settings.forum.what')}</li>
      </ul>

      <div className="flex flex-col gap-1">
        <SourceSwitch id="cp-forum" label={t('settings.forum.switch')} checked={on} onChange={sw.toggle} busy={sw.busy} />
        <output className={on && !fo.key ? 'block text-xs text-warn' : 'block text-xs text-muted-foreground'}>
          {t(!on ? 'settings.forum.stateOff' : fo.key ? 'settings.forum.stateOn' : 'settings.forum.stateNoKey')}
        </output>
        {on && !fo.key && (
          <Button size="xs" variant="outline" className="self-start" onClick={toKey}>
            <KeyRoundIcon /> {t('settings.forum.toKey')}
          </Button>
        )}
        {sw.failed && <Note good={false}>{t('settings.failed')}</Note>}
      </div>

      <div className="flex flex-col gap-2">
        <p className="text-xs font-medium text-muted-foreground">{t('settings.forum.usage')}</p>
        <dl className="grid grid-cols-3 overflow-hidden rounded-lg border">
          {[
            [t('settings.forum.usage.day', { cap: n(fo.usage.daily_cap) }), fo.usage.day_credits],
            [t('settings.poe2db.usage.month', { month: monthName }), fo.usage.month_credits],
            [t('settings.forum.usage.pages'), fo.usage.month_pages],
          ].map(([label, value], i) => (
            <div key={String(label)} className={i < 2 ? 'border-r px-3 py-2' : 'px-3 py-2'}>
              <dt className="truncate text-[0.6875rem] text-muted-foreground">{label}</dt>
              <dd className="text-base font-medium tabular-nums">{n(Number(value))}</dd>
            </div>
          ))}
        </dl>
        <p className="text-[0.6875rem] text-subtle-foreground">
          {fo.checked_at ? t('settings.forum.checked', { when: formatDateTime(locale, fo.checked_at), posts: n(fo.posts), notes: n(fo.notes_saved) }) : t('settings.forum.neverChecked')}
        </p>
      </div>

      {fo.blocked_until && <Note good={false}>{t('settings.forum.blocked', { time: formatDateTime(locale, fo.blocked_until), reason: forumReason(t, fo.blocked_reason) })}</Note>}
      {fo.last_error && !fo.blocked_until && (
        <Note good={false}>{t('cp.fc.lastError', { date: formatDateTime(locale, fo.last_error.at), reason: forumReason(t, fo.last_error.reason ?? fo.last_error.code) })}</Note>
      )}
      <p className="text-xs text-subtle-foreground">{t('settings.forum.credit')}</p>
    </Block>
  );
}
