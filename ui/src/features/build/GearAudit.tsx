import { Fragment, useState } from 'react';
import { ChevronDownIcon, ChevronRightIcon } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Section } from '@/components/page';
import { useI18n, type T } from '@/i18n/i18n';
import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/utils';
import { slotText } from './engine-text';
import { auditCodeText, reasonText, setName, useAudit, useAuditAvailable } from './audit-lib';
import { AuditFooter, ChangesList, LimitsList, MeasureBar, ObjectiveToggle, Pct, UnderstatedMark } from './audit-shared';
import { JudgmentTag } from './shared';
import type { AuditCode, AuditObjective, GearAuditResult, GearAuditSlot } from './audit-types';

// Weight of each equipped piece (audit_gear, docs/decisoes.md D44): what the build loses without it, measured by PoB2
// one piece at a time when the player asks. The order is the backend's rule of thumb (`upgrade_order`, marked as a
// heuristic); the screen only shows it, with the reasons as codes put in words.

const DEFAULT_LIMIT_S = 20;
const MORE_TIME_S = 60;

/** The slot as the player reads it: weapon sets, tree jewels, flasks and charms get their own words. */
function slotLabel(t: T, s: GearAuditSlot): string {
  const n = /\d+/.exec(s.slot)?.[0] ?? '';
  if ((s.kind === 'weapon' || s.kind === 'offhand') && s.weapon_set) return t(`build.audit.gear.slot.${s.kind}`, { set: setName(s.weapon_set) });
  if (s.kind === 'jewel') return s.node?.name && s.node.name !== 'Jewel Socket' ? `${t('build.audit.gear.slot.jewel')} · ${s.node.name}` : t('build.audit.gear.slot.jewel');
  if (s.kind === 'flask' || s.kind === 'charm') return t(`build.audit.gear.slot.${s.kind}`, { n });
  if (s.kind === 'item_socket') return t('build.audit.gear.slot.item_socket', { parent: s.parent_slot ? slotText(t, s.parent_slot) : '—' });
  return slotText(t, s.slot);
}

function noteText(t: T, note: AuditCode): string | null {
  switch (note.code) {
    case 'OTHER_WEAPON_SET':
      return t(note.in_full_dps ? 'build.audit.gear.note.OTHER_WEAPON_SET.fullDps' : 'build.audit.gear.note.OTHER_WEAPON_SET', { set: setName(note.set), calculated: setName(note.calculated) });
    case 'RUNES':
      return Number(note.count) === 1 ? t('build.audit.gear.note.RUNES.one') : t('build.audit.gear.note.RUNES', { n: String(note.count) });
    case 'CHARM_SLOTS':
      return t('build.audit.gear.note.CHARM_SLOTS', { limit: String(note.limit), worn: String(note.charms_worn) });
    case 'SOCKETED_JEWELS':
      return t('build.audit.gear.note.SOCKETED_JEWELS', { names: Array.isArray(note.jewels) ? note.jewels.map((j: { name?: string }) => j.name ?? '').join(', ') : '' });
    case 'GRANTS_SKILLS':
      return t('build.audit.gear.note.GRANTS_SKILLS', { skills: Array.isArray(note.skills) ? note.skills.join(', ') : '' });
    case 'NOT_IN_USE':
    case 'SLOT_CLOSED':
    case 'SOCKET_INACTIVE':
    case 'MAIN_HAND_TAKES_BOTH':
      return t(`build.audit.gear.note.${note.code}`);
  }
  return null;
}

/** Rows in the backend's upgrade order first, then the pieces with no weight (not counted, main skill, not measured). */
function ordered(d: GearAuditResult): GearAuditSlot[] {
  const bySlot = new Map(d.slots.map((s) => [s.slot, s]));
  const first = d.upgrade_order.map((slot) => bySlot.get(slot)).filter((s): s is GearAuditSlot => !!s);
  const seen = new Set(first.map((s) => s.slot));
  return [...first, ...d.slots.filter((s) => !seen.has(s.slot))];
}

export function GearAudit({ buildId }: { buildId: string }) {
  const { t } = useI18n();
  const available = useAuditAvailable('audit_gear');
  const [objective, setObjective] = useState<AuditObjective>('balanced');
  const [limit, setLimit] = useState(DEFAULT_LIMIT_S);
  const { q, elapsed, run } = useAudit<GearAuditResult>('audit_gear', { build: buildId, objective, time_limit_s: limit });
  if (available === false) return null;
  const d = q.data;
  return (
    <Section title={t('build.audit.gear.title')} aside={<JudgmentTag>{t('build.audit.gear.heuristic')}</JudgmentTag>}>
      <p className="max-w-prose text-xs text-muted-foreground">{t('build.audit.gear.hint')}</p>
      <MeasureBar label={t('build.audit.gear.measure')} pending={q.isFetching} elapsed={elapsed} measured={!!d} onRun={run} error={q.error}>
        <ObjectiveToggle label={t('build.audit.gear.objective')} value={objective} onChange={setObjective} disabled={q.isFetching} />
      </MeasureBar>
      {d && <GearAuditBody d={d} onMoreTime={limit < MORE_TIME_S ? () => setLimit(MORE_TIME_S) : undefined} />}
    </Section>
  );
}

function GearAuditBody({ d, onMoreTime }: { d: GearAuditResult; onMoreTime?: () => void }) {
  const { t } = useI18n();
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const toggle = (slot: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(slot)) next.delete(slot);
      else next.add(slot);
      return next;
    });
  const rows = ordered(d);
  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs text-muted-foreground tabular-nums">
        {t('build.audit.gear.summary', { measured: String(d.summary.measured), empty: String(d.summary.empty), notCounted: String(d.summary.not_counted) })}
        {d.weapon_set.calculated != null && <> · {t('build.audit.gear.weaponSet', { n: setName(d.weapon_set.calculated) })}</>}
      </p>
      <p className="max-w-3xl text-xs text-muted-foreground">{t('build.audit.gear.heuristicNote')}</p>
      {rows.length === 0 ? (
        <p className="text-[0.8125rem] text-muted-foreground">{t('build.audit.gear.none')}</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full min-w-[34rem] text-[0.8125rem]">
            <thead className="text-xs text-muted-foreground">
              <tr className="border-b">
                <th className="w-12 px-3 py-2 text-left font-normal">{t('build.audit.gear.col.order')}</th>
                <th className="px-3 py-2 text-left font-normal">{t('build.audit.gear.col.slot')}</th>
                <th className="px-3 py-2 text-right font-normal" title={t('build.audit.gear.weightHint')}>
                  {t('build.audit.gear.col.weight')}
                </th>
                <th className="px-3 py-2 text-right font-normal">{t('build.audit.col.damage')}</th>
                <th className="px-3 py-2 text-right font-normal">{t('build.audit.col.defense')}</th>
                <th className="hidden px-3 py-2 text-right font-normal md:table-cell">{t('build.audit.col.maxHit')}</th>
                <th className="hidden px-3 py-2 text-left font-normal 2xl:table-cell">{t('build.audit.col.why')}</th>
                <th className="w-8 px-1 py-2">
                  <span className="sr-only">{t('build.audit.changes')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => (
                <GearRow key={s.slot} s={s} open={open.has(s.slot)} onToggle={() => toggle(s.slot)} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-[0.6875rem] text-subtle-foreground">{t('build.audit.gear.weightHint')}</p>
      <LimitsList keys={['build.audit.gear.limit.1', 'build.audit.gear.limit.2', 'build.audit.gear.limit.3', 'build.audit.gear.limit.4']} />
      <AuditFooter search={d.search} source={d.source} asOf={d.as_of} revision={d.build.revision} onMoreTime={onMoreTime} moreTimeS={MORE_TIME_S} />
    </div>
  );
}

function GearRow({ s, open, onToggle }: { s: GearAuditSlot; open: boolean; onToggle(): void }) {
  const { t, locale } = useI18n();
  const measured = s.status === 'measured';
  const dim = s.status === 'empty' || s.counted === false;
  const causes = s.causes ?? [];
  const notes = s.notes.map((n) => noteText(t, n)).filter((x): x is string => !!x);
  const reasons = causes.map((c) => auditCodeText(t, locale, c));
  const expandable = measured || notes.length > 0 || s.status === 'not_measured';
  const label = slotLabel(t, s);
  return (
    <Fragment>
      <tr className={cn('border-b align-top last:border-0', open && 'border-b-0', dim && 'text-muted-foreground')}>
        <td className="px-3 py-2 text-xs text-subtle-foreground tabular-nums">{s.rank ?? ''}</td>
        <td className="px-3 py-2">
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="text-xs text-muted-foreground">{label}</span>
            {s.item ? (
              <span className="truncate font-medium" title={s.item.base && s.item.base !== s.item.name ? `${s.item.name} · ${s.item.base}` : s.item.name}>
                {s.item.name}
              </span>
            ) : (
              <span className="text-[0.8125rem] italic">{t('build.audit.gear.emptyRow')}</span>
            )}
            <span className="flex flex-wrap gap-1">
              {s.status === 'empty' && <JudgmentTag>{t('build.audit.gear.empty')}</JudgmentTag>}
              {s.counted === false && <JudgmentTag>{t('build.audit.gear.notCounted')}</JudgmentTag>}
              {s.status === 'not_measured' && <JudgmentTag>{t('build.audit.gear.notMeasured')}</JudgmentTag>}
              {s.nothing_measured && s.counted !== false && <JudgmentTag>{t('build.audit.notVerified')}</JudgmentTag>}
              {s.understated && <UnderstatedMark />}
            </span>
          </div>
        </td>
        <td className="px-3 py-2 text-right">
          {measured && s.weight_pct != null ? (
            <span className="text-[0.875rem] font-medium tabular-nums">{formatNumber(locale, s.weight_pct, 1)}%</span>
          ) : measured ? (
            <span className="text-xs text-subtle-foreground">{t('build.audit.gear.noWeight')}</span>
          ) : (
            <span className="text-subtle-foreground">—</span>
          )}
        </td>
        <td className="px-3 py-2 text-right">{measured ? <Pct value={s.damage?.pct} /> : <span className="text-subtle-foreground">—</span>}</td>
        <td className="px-3 py-2 text-right">{measured ? <Pct value={s.defense?.pct} /> : <span className="text-subtle-foreground">—</span>}</td>
        <td className="hidden px-3 py-2 text-right md:table-cell">{measured ? <Pct value={s.max_hit?.pct} /> : <span className="text-subtle-foreground">—</span>}</td>
        <td className="hidden max-w-80 px-3 py-2 text-xs text-muted-foreground 2xl:table-cell">{reasons.length ? reasons.join(' ') : ''}</td>
        <td className="px-1 py-1.5 text-right">
          {expandable && (
            <Button size="icon-xs" variant="ghost" aria-expanded={open} aria-label={t('build.audit.details', { name: label })} onClick={onToggle}>
              {open ? <ChevronDownIcon /> : <ChevronRightIcon />}
            </Button>
          )}
        </td>
      </tr>
      {open && (
        <tr className="border-b last:border-0">
          <td colSpan={8} className="px-3 pb-3 pl-15">
            <div className="flex max-w-3xl flex-col gap-2 rounded-lg bg-muted/40 px-3 py-2 text-xs">
              {s.item?.base && s.item.base !== s.item.name && <p className="text-muted-foreground">{s.item.base}</p>}
              {reasons.length > 0 && (
                <ul className="flex flex-col gap-0.5">
                  {reasons.map((r, i) => (
                    <li key={`${i}-${r}`}>{r}</li>
                  ))}
                </ul>
              )}
              {notes.length > 0 && (
                <ul className="flex flex-col gap-0.5 text-muted-foreground">
                  {notes.map((r, i) => (
                    <li key={`${i}-${r}`}>{r}</li>
                  ))}
                </ul>
              )}
              {s.nothing_measured && s.counted !== false && <p className="text-muted-foreground">{t('build.audit.gear.nothing')}</p>}
              {s.status === 'not_measured' && s.reason && <p className="text-muted-foreground">{reasonText(t, s.reason)}</p>}
              {measured && <ChangesList resists={s.resists} changes={s.changes} />}
            </div>
          </td>
        </tr>
      )}
    </Fragment>
  );
}
