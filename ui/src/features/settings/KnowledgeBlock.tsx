import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { InfoIcon, Loader2Icon, RefreshCwIcon, XIcon } from '@/components/icons';
import type { Freshness, FreshnessState, PatchRef, Status } from '@ipc/copilot';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { useI18n, type T } from '@/i18n/i18n';
import { copilot } from '@/lib/bridge';
import { formatDateTime, formatDay, formatRelative } from '@/lib/format';
import { useCopilotStatus } from '@/lib/status';
import { cn } from '@/lib/utils';
import { forumReason, known, saveConfig, STATUS_KEY, useFreshnessSync, useStatusAction } from './lib';
import { Block, ExternalLink, Note, Row, StateBadge } from './shared';

type Chip = FreshnessState | 'old';

/**
 * The patch notes category of the official Path of Exile 2 forum, where Grinding Gear Games posts the notes first
 * (docs/decisoes.md D37). Only a link for the player's browser: it works with every source turned off.
 */
const OFFICIAL_FORUM_URL = 'https://pathofexile2.com/community/patch-notes';

/**
 * The state of one source. No green or red here (ui/DESIGN.md: those mean better/worse according to the engine):
 * "newer version" is a warning, "not checked" is grey with a dashed border, like everything not verified.
 */
function StateChip({ state }: { state: Chip }) {
  const { t } = useI18n();
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-sm border px-1.5 text-[0.6875rem] leading-5 whitespace-nowrap',
        state === 'current' && 'border-border-strong text-foreground',
        state === 'behind' && 'border-warn/40 bg-warn-soft text-warn',
        (state === 'unknown' || state === 'old') && 'border-dashed border-border-strong text-subtle-foreground',
        state === 'off' && 'text-muted-foreground',
      )}
    >
      {t(`settings.kb.state.${state}`)}
    </span>
  );
}

const reasonText = (t: T, code: string | null | undefined) => (code ? (known(t, `settings.kb.reason.${code}`) ?? t('settings.kb.reason.other', { code })) : '');

function Source({
  name,
  here,
  latest,
  state,
  detail,
}: {
  name: string;
  here: ReactNode;
  latest: ReactNode;
  state: Chip;
  detail: ReactNode;
}) {
  return (
    <tr className="border-t align-top first:border-t-0">
      <th scope="row" className="py-2 pr-3 text-left font-medium">
        {name}
        <span className="block text-[0.6875rem] font-normal text-subtle-foreground">{detail}</span>
      </th>
      <td className="py-2 pr-3 tabular-nums">{here}</td>
      <td className="py-2 pr-3 tabular-nums">{latest}</td>
      <td className="py-2 text-right">
        <StateChip state={state} />
      </td>
    </tr>
  );
}

/** "1.0.0c · 16/12/2026": a version with its day, when the day is known. */
function Version({ version, day, url }: { version: string; day?: string | null; url?: string | null }) {
  const { locale } = useI18n();
  const text = day ? `${version} · ${formatDay(locale, day)}` : version;
  return url ? <ExternalLink url={url}>{text}</ExternalLink> : <span>{text}</span>;
}

/** Where a patch is known from: the official forum (D37) or the wiki. Metadata, in the quiet colour. */
function SourceTag({ source }: { source?: 'forum' | 'wiki' }) {
  const { t } = useI18n();
  return source ? <span className="text-xs text-subtle-foreground">{t(`settings.kb.from.${source}`)}</span> : null;
}

function PatchList({ patches, tag }: { patches: (PatchRef & { relation?: string })[]; tag?: boolean }) {
  const { t } = useI18n();
  return (
    <ul className="flex flex-col gap-1 text-[0.8125rem]">
      {patches.map((p) => (
        <li key={p.version} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 tabular-nums">
          <Version version={p.version} day={p.release_date} url={p.url} />
          <SourceTag source={p.source} />
          {tag && p.relation === 'same_day' && <span className="text-xs text-subtle-foreground">{t('settings.kb.after.sameDay')}</span>}
          {tag && p.relation === 'date_unknown' && <span className="text-xs text-subtle-foreground">{t('settings.kb.after.noDate')}</span>}
        </li>
      ))}
    </ul>
  );
}

/** What stands out for the whole block: something newer exists, something was never checked, or all is current. */
function overall(f: Freshness): Chip {
  const after = f.patches_after_pob?.patches.some((p) => p.relation !== 'same_day') ?? false;
  if (f.pob.status === 'behind' || f.repoe.status === 'behind' || after) return 'behind';
  const sources = [f.game, f.pob, f.repoe].filter((s) => s.status !== 'off');
  if (!sources.length) return 'off';
  if (sources.some((s) => s.status === 'unknown')) return 'unknown';
  return sources.some((s) => s.stale) ? 'old' : 'current';
}

/** Settings: how up to date the knowledge base is, "check now" and the switch that keeps it up to date (D34). */
export function KnowledgeBlock({ status }: { status: Status }) {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const check = useStatusAction();
  const keep = useStatusAction();
  useFreshnessSync();
  const f = status.freshness;
  if (!f) return null;
  const fo = status.forum ?? null;

  const api = copilot().freshness;
  const all = overall(f);
  const checked = (s: { checked_at: string | null; status: FreshnessState; reason: string | null; stale: boolean; error: { code: string } | null }) => {
    if (s.status === 'off') return reasonText(t, s.reason);
    const when = s.checked_at ? t('settings.kb.checked', { when: formatRelative(locale, s.checked_at) }) : t('settings.kb.neverChecked');
    // A failure after a good check: what is shown is the saved answer, and the reason says why it is not newer.
    const why = s.error?.code ?? (s.status === 'unknown' ? s.reason : null);
    return why && why !== 'NEVER_CHECKED' ? `${when} · ${reasonText(t, why)}` : when;
  };
  const chip = (s: { status: FreshnessState; stale: boolean }): Chip => (s.status === 'current' && s.stale ? 'old' : s.status);
  const after = f.patches_after_pob;
  const busy = check.isPending || f.checking;

  return (
    <Block
      id="knowledge"
      title={t('settings.kb.title')}
      desc={t('settings.kb.desc')}
      state={
        <StateBadge tone={all === 'behind' ? 'warn' : all === 'current' ? 'pending' : 'off'}>{t(`settings.kb.state.${all}`)}</StateBadge>
      }
      egress={fo?.enabled ? `${t('settings.kb.egress')} ${t('settings.kb.egress.forum')}` : t('settings.kb.egress')}
    >
      <table className="w-full text-[0.8125rem]">
        <thead>
          <tr className="text-left text-[0.6875rem] text-muted-foreground">
            <th scope="col" className="pb-1 font-normal">
              {t('settings.kb.col.source')}
            </th>
            <th scope="col" className="pb-1 font-normal">
              {t('settings.kb.col.here')}
            </th>
            <th scope="col" className="pb-1 font-normal">
              {t('settings.kb.col.latest')}
            </th>
            <th scope="col" className="pb-1 text-right font-normal">
              {t('settings.kb.col.state')}
            </th>
          </tr>
        </thead>
        <tbody>
          <Source
            name={t('settings.kb.src.game')}
            here={f.game.patches_known ? t('settings.kb.game.known', { n: f.game.patches_known, saved: f.game.notes_saved }) : '—'}
            latest={
              f.game.latest ? (
                <span className="flex flex-wrap items-baseline gap-x-2">
                  <Version version={f.game.latest.version} day={f.game.latest.release_date} url={f.game.latest.url} />
                  <SourceTag source={f.game.latest.source} />
                </span>
              ) : (
                '—'
              )
            }
            state={chip(f.game)}
            detail={checked(f.game)}
          />
          <Source
            name={t('settings.kb.src.pob')}
            here={f.pob.local ? <Version version={f.pob.local.version} day={f.pob.local.date} /> : '—'}
            latest={f.pob.latest ? <Version version={f.pob.latest.version} day={f.pob.latest.date} url={f.pob.latest.url} /> : '—'}
            state={chip(f.pob)}
            detail={checked(f.pob)}
          />
          <Source
            name={t('settings.kb.src.repoe')}
            here={f.repoe.local?.versions.length ? f.repoe.local.versions.join(', ') : f.repoe.status === 'off' ? '—' : t('settings.kb.repoe.onDemand')}
            latest={f.repoe.latest?.version ?? '—'}
            state={chip(f.repoe)}
            detail={checked(f.repoe)}
          />
        </tbody>
      </table>

      {/* The official forum as a source of the notes (D37): on, missing the key, paused or off, and what it cost. */}
      {fo && (
        <div className="flex flex-col gap-1 rounded-lg border px-3 py-2.5 text-[0.8125rem]">
          <p className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className="font-medium">{t('settings.kb.forum.title')}</span>
            <span className={fo.switch && !fo.key ? 'text-warn' : 'text-muted-foreground'}>
              {fo.blocked_until && fo.enabled
                ? t('settings.forum.blocked', { time: formatDateTime(locale, fo.blocked_until), reason: forumReason(t, fo.blocked_reason) })
                : t(fo.enabled ? 'settings.kb.forum.on' : fo.switch ? 'settings.kb.forum.noKey' : 'settings.kb.forum.off')}
            </span>
            {!fo.enabled && (
              // The option is a block of this same section, further down.
              <button
                type="button"
                className="rounded-sm text-xs text-primary underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
                onClick={() => document.getElementById('set-forum')?.scrollIntoView({ block: 'start' })}
              >
                {t('settings.kb.forum.open')}
              </button>
            )}
          </p>
          {(fo.enabled || fo.usage.month_credits > 0) && (
            <p className="text-xs text-muted-foreground tabular-nums">
              {t('settings.kb.forum.credits', { day: fo.usage.day_credits, cap: fo.usage.daily_cap, month: fo.usage.month_credits })}
              {fo.checked_at && ` · ${t('settings.kb.checked', { when: formatRelative(locale, fo.checked_at) })}`}
            </p>
          )}
        </div>
      )}

      {/* Opens in the player's browser: only a link, whatever the sources' switches say. */}
      <p className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-[0.8125rem]">
        <ExternalLink url={OFFICIAL_FORUM_URL}>{t('settings.kb.forum.link')}</ExternalLink>
        <span className="text-xs text-subtle-foreground">{t('settings.kb.forum.hint')}</span>
      </p>

      {after && f.pob.local && (
        <div className="flex flex-col gap-1.5 rounded-lg border px-3 py-2.5">
          <p className="text-[0.8125rem] font-medium">
            {t('settings.kb.after.title', { version: after.basis.pob_version, date: formatDay(locale, after.basis.pob_date) })}
          </p>
          {after.patches.length ? (
            <>
              <PatchList patches={after.patches} tag />
              <p className="max-w-prose text-xs text-muted-foreground">{t('settings.kb.after.hint')}</p>
            </>
          ) : (
            <p className="text-xs text-muted-foreground">{t('settings.kb.after.none')}</p>
          )}
        </div>
      )}

      {f.pob.status === 'behind' && f.pob.changes.length > 0 && (
        <details className="rounded-lg border px-3 py-2 text-[0.8125rem]">
          <summary className="cursor-pointer font-medium">{t('settings.kb.pob.changes', { version: f.pob.changes[0]!.version })}</summary>
          {f.pob.changes.map((c) => (
            <div key={c.version} className="mt-2">
              <p className="text-xs text-muted-foreground tabular-nums">
                <Version version={c.version} day={c.date} />
              </p>
              {/* Lines of PoB2's own changelog: data, shown as it is written (English). */}
              <pre className="mt-1 font-sans text-xs whitespace-pre-wrap text-muted-foreground">{c.lines.join('\n')}</pre>
              {c.total_lines > c.lines.length && <p className="text-xs text-subtle-foreground">{t('settings.kb.pob.more', { n: c.total_lines - c.lines.length })}</p>}
            </div>
          ))}
          <p className="mt-2 text-xs text-subtle-foreground">{t('settings.kb.pob.manual')}</p>
        </details>
      )}

      {f.announcements.items.some((a) => a.url) && (
        <details className="rounded-lg border px-3 py-2 text-[0.8125rem]">
          <summary className="cursor-pointer font-medium">{t('settings.kb.announce')}</summary>
          <ul className="mt-2 flex flex-col gap-1">
            {f.announcements.items
              .filter((a) => a.url)
              .map((a) => (
                <li key={a.id} className="flex flex-wrap items-baseline gap-x-2">
                  <ExternalLink url={a.url!}>{a.title}</ExternalLink>
                  {a.date && <span className="text-xs text-subtle-foreground tabular-nums">{formatDay(locale, a.date.slice(0, 10))}</span>}
                </li>
              ))}
          </ul>
        </details>
      )}

      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Button size="sm" variant="outline" disabled={busy || !api} onClick={() => check.mutate(() => api!.check())}>
          {busy ? <Loader2Icon className="animate-spin" /> : <RefreshCwIcon />}
          {t(busy ? 'settings.kb.checking' : 'settings.kb.check')}
        </Button>
        <span className="text-xs text-muted-foreground">
          {f.checked_at ? t('settings.kb.checked', { when: formatRelative(locale, f.checked_at) }) : t('settings.kb.neverChecked')}
          {f.next_check_at && ` · ${t('settings.kb.next', { when: formatRelative(locale, f.next_check_at) })}`}
        </span>
      </div>
      {check.isError && <Note good={false}>{t('settings.failed')}</Note>}

      <Row label={t('settings.kb.keep')} hint={t('settings.kb.keep.hint', { hours: f.interval_hours })} htmlFor="cp-freshness">
        {keep.isPending && <Loader2Icon className="size-3.5 animate-spin text-muted-foreground" />}
        <Switch id="cp-freshness" checked={f.enabled} disabled={keep.isPending} onCheckedChange={(v) => keep.mutate(() => saveConfig(qc, { freshness: v }))} />
      </Row>
      {keep.isError && <Note good={false}>{t('settings.failed')}</Note>}
      {f.enabled && !f.active && <p className="text-xs text-muted-foreground">{t('settings.kb.inactive')}</p>}
      {f.game.status === 'off' && <p className="text-xs text-muted-foreground">{t('settings.kb.wikiOff')}</p>}
      <p className="text-xs text-subtle-foreground">
        {t('settings.kb.credit')}
        {fo?.enabled && ` ${t('settings.kb.credit.forum')}`}
      </p>
    </Block>
  );
}

/**
 * The quiet notice on the build pages: a new game patch or a newer PoB2 appeared since the player last closed it.
 * No modal; it stays until dismissed and links each patch to its source.
 */
export function KnowledgeNotice() {
  const { t } = useI18n();
  const status = useCopilotStatus();
  const qc = useQueryClient();
  useFreshnessSync();
  const notice = status.data?.freshness?.notice;
  const api = copilot().freshness;
  if (!notice || !api) return null;
  const dismiss = async () => {
    try {
      qc.setQueryData(STATUS_KEY, await api.dismiss());
    } catch {
      /* the notice stays; the next status says the truth */
    }
  };
  return (
    <output className="flex items-start gap-2 rounded-lg border px-3 py-2 text-[0.8125rem]">
      <InfoIcon className="mt-0.5 size-3.5 shrink-0 text-primary" />
      <span className="flex flex-1 flex-col gap-1">
        {notice.patches.length > 0 && (
          <span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span>{t(notice.patches.length === 1 ? 'settings.kb.notice.patch.one' : 'settings.kb.notice.patch')}</span>
            {notice.patches.map((p) => (
              <Version key={p.version} version={p.version} day={p.release_date} url={p.url} />
            ))}
          </span>
        )}
        {notice.pob && (
          <span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span>{t('settings.kb.notice.pob', { local: notice.pob.local })}</span>
            <Version version={notice.pob.latest} day={notice.pob.date} url={notice.pob.url} />
          </span>
        )}
      </span>
      <Button size="xs" variant="ghost" asChild>
        <Link to="/configuracoes?s=sources">{t('settings.kb.notice.open')}</Link>
      </Button>
      <Button size="xs" variant="ghost" onClick={() => void dismiss()}>
        <XIcon /> {t('cp.dismiss')}
      </Button>
    </output>
  );
}
