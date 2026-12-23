import { useState } from 'react';
import { ChevronDownIcon, ChevronRightIcon, CircleDashedIcon, CircleSlashIcon, TriangleAlertIcon } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Section } from '@/components/page';
import { useI18n, type T } from '@/i18n/i18n';
import { isMockBridge } from '@/lib/bridge';
import { useTool } from '@/lib/query';
import { useCopilotStatus } from '@/lib/status';
import { cn } from '@/lib/utils';
import { slotText } from './engine-text';
import { SourceLine, ToolErrorState } from './shared';
import './origin-mock';
import type { NotCalculated, NotCalculatedEntry, NotCalculatedSeverity } from './origin-types';

// "Não calculado" (docs/decisoes.md D45): one list of what the build's numbers leave out, as PoB2 itself marks it.
// Everything shown comes from `list_not_calculated` (codes and fields); this file only writes the sentences. An item
// PoB2 could not load is the gravest case and comes first, in the warning tone; an unread line is grey and dashed, the
// "não verificado" of ui/DESIGN.md (never red: PoB2 not counting a line says nothing about the game).

const GROUPS: NotCalculatedSeverity[] = ['missing', 'line', 'inactive'];

/** Where the entry is, in the player's words: the slot, the passive, the gem's group, the block. */
function placeText(t: T, e: NotCalculatedEntry): string {
  if (e.kind === 'passive') return e.node != null ? t('build.nc.where.node', { node: e.node }) : t('build.nc.where.tree');
  if (e.kind === 'gem') {
    const args = { group: e.group ?? '—', gem: e.gem_index ?? '—', skill: e.skill ?? '' };
    return e.skill && e.skill !== e.name ? t('build.nc.where.groupSkill', args) : t('build.nc.where.group', args);
  }
  if (e.kind === 'skill_group') return t('build.nc.where.fileGroup', { n: e.file_position ?? '—' });
  if (e.kind === 'custom_modifier') return t('build.nc.where.block', { block: e.block ?? 'Default' });
  if (e.kind === 'quest_rewards') return t('build.nc.where.tree');
  const slot = e.slot ?? '';
  const numbered = /^(Flask|Charm) (\d+)$/.exec(slot);
  if (numbered) return t(numbered[1] === 'Flask' ? 'build.nc.where.flask' : 'build.nc.where.charm', { n: numbered[2]! });
  if (e.node != null || /^Jewel \d+$/.test(slot)) return t('build.nc.where.jewel', { node: e.node ?? slot.replace(/\D+/g, '') });
  const swap = /^(.*) Swap$/.exec(slot);
  if (swap) return t('build.nc.where.swap', { slot: slotText(t, swap[1]!) });
  return slotText(t, slot);
}

/** Why it is out, from the code (and the reason, when the code has more than one cause). */
function reasonText(t: T, e: NotCalculatedEntry, weaponSet: number | null): string {
  const args = { base: e.base ?? '—', n: e.lines_total ?? 0, set: weaponSet ?? '—' };
  for (const key of [`build.nc.code.${e.code}.${e.reason}`, `build.nc.code.${e.code}`, `build.nc.reason.${e.reason}`]) {
    const text = t(key, args);
    if (text !== key) return text;
  }
  // A code newer than this screen: the code itself, never a made-up sentence.
  return e.reason ? `${e.code} · ${e.reason}` : e.code;
}

function kindText(t: T, e: NotCalculatedEntry): string {
  return t(e.kind === 'gem' && e.support ? 'build.nc.kind.support' : `build.nc.kind.${e.kind}`);
}

function nameOf(t: T, e: NotCalculatedEntry): string {
  if (e.kind === 'quest_rewards') return t('build.nc.kind.quest_rewards');
  if (e.kind === 'custom_modifier') return t('build.nc.kind.custom_modifier');
  if (e.kind === 'skill_group') return e.name ?? e.gems?.join(', ') ?? t('build.nc.unnamed');
  return e.name ?? e.base ?? t('build.nc.unnamed');
}

function EntryRow({ entry, weaponSet }: { entry: NotCalculatedEntry; weaponSet: number | null }) {
  const { t } = useI18n();
  const named = entry.kind !== 'quest_rewards' && entry.kind !== 'custom_modifier';
  return (
    <li className="flex flex-col gap-1 px-3 py-2.5 text-[0.8125rem]">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span className="font-medium">{nameOf(t, entry)}</span>
        <span className="text-xs text-muted-foreground">
          {named && <>{kindText(t, entry)} · </>}
          {placeText(t, entry)}
        </span>
        <code className="ml-auto font-mono text-[0.625rem] text-subtle-foreground">{entry.code}</code>
      </div>
      {entry.line && <p className="rounded-md border border-dashed border-border-strong px-2 py-1 font-mono text-xs break-words text-muted-foreground">{entry.line}</p>}
      <p className="text-xs text-muted-foreground">
        {reasonText(t, entry, weaponSet)}
        {entry.unparsed && <> {t('build.nc.unparsed', { part: entry.unparsed })}</>}
      </p>
    </li>
  );
}

function Group({ severity, entries, weaponSet }: { severity: NotCalculatedSeverity; entries: NotCalculatedEntry[]; weaponSet: number | null }) {
  const { t } = useI18n();
  // What the build itself turned off is the longest and least urgent part: folded until asked for.
  const [open, setOpen] = useState(severity !== 'inactive');
  if (entries.length === 0) return null;
  const Icon = severity === 'missing' ? TriangleAlertIcon : severity === 'line' ? CircleDashedIcon : CircleSlashIcon;
  const listId = `nc-${severity}`;
  return (
    <div
      className={cn(
        'overflow-hidden rounded-xl border bg-card',
        severity === 'missing' && 'border-warn/50',
        severity === 'line' && 'border-dashed border-border-strong',
      )}
    >
      <div className={cn('flex items-start gap-2.5 px-3 py-2.5', severity === 'missing' && 'bg-warn-soft')}>
        <Icon className={cn('mt-0.5 size-4 shrink-0', severity === 'missing' ? 'text-warn' : 'text-muted-foreground')} />
        <div className="min-w-0 flex-1">
          <h3 className="text-[0.8125rem] font-medium">
            {t(`build.nc.group.${severity}`)} <span className="font-normal text-muted-foreground tabular-nums">· {entries.length}</span>
          </h3>
          <p className="text-xs text-muted-foreground">{t(`build.nc.group.${severity}.hint`)}</p>
        </div>
        {severity === 'inactive' && (
          <Button size="sm" variant="ghost" aria-expanded={open} aria-controls={listId} onClick={() => setOpen((v) => !v)}>
            {open ? <ChevronDownIcon /> : <ChevronRightIcon />} {t(open ? 'build.nc.hide' : 'build.nc.show')}
          </Button>
        )}
      </div>
      {open && (
        <ul id={listId} className="flex flex-col divide-y border-t">
          {entries.map((e, i) => (
            <EntryRow key={`${e.code}-${e.slot ?? e.node ?? `${e.group}-${e.gem_index}`}-${i}`} entry={e} weaponSet={weaponSet} />
          ))}
        </ul>
      )}
    </div>
  );
}

/** The block of the Números tab. Hidden when the backend does not offer the tool (an older backend). */
export function NotCalculatedBlock({ buildId }: { buildId: string }) {
  const { t } = useI18n();
  const status = useCopilotStatus();
  const offered = isMockBridge || !!status.data?.tools.includes('list_not_calculated');
  const q = useTool<NotCalculated>('list_not_calculated', { build: buildId }, { enabled: offered });
  if (!offered) return null;

  const d = q.data;
  const counts = d && d.summary.total > 0 ? GROUPS.filter((g) => d.summary[g] > 0).map((g) => t(`build.nc.count.${g}`, { n: d.summary[g] })).join(' · ') : undefined;
  const covered = d?.not_covered.map((code) => {
    const text = t(`build.nc.cover.${code}`);
    return text === `build.nc.cover.${code}` ? code : text;
  });

  return (
    <Section title={t('build.nc.title')} aside={counts}>
      <p className="max-w-prose text-xs text-muted-foreground">{t('build.nc.sub')}</p>
      {q.isError ? (
        <ToolErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : !d ? (
        <Skeleton className="h-32 rounded-xl" />
      ) : (
        <>
          {d.summary.total === 0 ? (
            <p className="rounded-xl border border-dashed p-4 text-center text-[0.8125rem] text-muted-foreground">{t('build.nc.empty')}</p>
          ) : (
            <div className="flex flex-col gap-3">
              {GROUPS.map((g) => (
                <Group key={g} severity={g} entries={d.entries.filter((e) => e.severity === g)} weaponSet={d.checked.weapon_set} />
              ))}
              {d.entries_more ? <p className="text-xs text-muted-foreground">{t('build.nc.more', { n: d.entries_more })}</p> : null}
            </div>
          )}
          <div className="flex flex-col gap-1 text-xs text-muted-foreground">
            <p>
              {t('build.nc.incomplete')} {covered && covered.length > 0 && t('build.nc.notCovered', { list: covered.join('; ') })}
            </p>
            <p>{t('build.nc.checked', { items: d.checked.items_equipped, lines: d.checked.item_lines, passives: d.checked.passives_allocated, gems: d.checked.gems })}</p>
            {!d.checked.file_compared && <p>{t('build.nc.fileNotCompared')}</p>}
          </div>
          <SourceLine source={d.source} asOf={d.as_of} />
        </>
      )}
    </Section>
  );
}
