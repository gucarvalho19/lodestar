import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ChevronRightIcon, Loader2Icon, NotebookPenIcon, PencilIcon, SparklesIcon, Trash2Icon, TriangleAlertIcon, UserIcon } from '@/components/icons';
import type { Note, NotesChange, NotesOverview, NotesResult, NoteTarget } from '@ipc/copilot';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { ErrorState, Page, Section } from '@/components/page';
import { useRegisterCommands, type Command } from '@/app/commands';
import { useI18n, type T } from '@/i18n/i18n';
import { copilot, ToolError } from '@/lib/bridge';
import { formatDateTime, formatNumber, formatRelative } from '@/lib/format';
import { useSelectedBuild } from '@/lib/selection';
import { useCopilotStatus } from '@/lib/status';
import { cn } from '@/lib/utils';
import { known, noteLength, NOTES_KEY, undoChange, unwrapNotes } from './lib';

type Group = NonNullable<NotesOverview['build']> | NotesOverview['player'];

/** The sentence for a notes failure code, with the limits in it. */
function noteError(t: T, err: unknown, limits?: NotesOverview['limits']): string {
  const code = err instanceof ToolError ? err.code : 'UNAVAILABLE';
  const params = { max: limits?.note_chars ?? 0, n: limits?.scope_notes ?? 0, total: limits?.scope_chars ?? 0 };
  return known(t, `cp.note_${code}`, params) ?? `${t('cp.note_UNAVAILABLE')} (${code})`;
}

/**
 * #/copilot/notes: what the agent remembers about the player and about the selected build
 * (docs/copiloto/integracao-ui.md §2.2). The screen writes through copilot.notes (origin "player"), never through the
 * note tools; every change, the agent's included, can be undone.
 */
export function NotesPage() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const { id: buildId, list: builds } = useSelectedBuild();
  const agent = useCopilotStatus();
  const notes = useQuery({
    queryKey: [...NOTES_KEY, buildId],
    queryFn: async () => unwrapNotes('notes', await copilot().notes.list(buildId ? { build: buildId } : {})),
    enabled: !builds.isPending,
  });
  const playerRef = useRef<HTMLInputElement>(null);
  const buildRef = useRef<HTMLInputElement>(null);

  // Every change, from this screen or from the agent, refreshes the list; the agent's own get a toast with Undo.
  useEffect(
    () =>
      copilot().notes.listen((change) => {
        void qc.invalidateQueries({ queryKey: NOTES_KEY });
        if (change.by === 'copilot') announceAgentChange(t, change, () => qc.invalidateQueries({ queryKey: NOTES_KEY }));
      }),
    [qc, t],
  );

  const commands = useMemo<Command[]>(
    () => [
      { id: 'notes.player', label: t('settings.cmd.notes.player'), keywords: ['note', 'nota'], icon: NotebookPenIcon, run: () => setTimeout(() => playerRef.current?.focus(), 60) },
      { id: 'notes.build', label: t('settings.cmd.notes.build'), keywords: ['note', 'nota', 'build'], icon: NotebookPenIcon, run: () => setTimeout(() => buildRef.current?.focus(), 60) },
    ],
    [t],
  );
  useRegisterCommands('settings.notes', t('settings.cmd.notes'), commands);

  const d = notes.data;
  const offline = !!agent.data && !(agent.data.config.enabled && agent.data.config.provider);

  return (
    <Page title={t('cp.notes')} sub={t('ui.area.notes.sub')}>
      <div className="flex max-w-6xl flex-col gap-6">
        <p className="max-w-prose text-[0.8125rem] text-muted-foreground">
          {t('cp.notePrivacy')} {offline && <span className="text-foreground/80">{t('settings.notes.offline')}</span>}
        </p>

        {notes.isPending ? (
          <div className="grid gap-6 xl:grid-cols-2">
            {[0, 1].map((i) => (
              <div key={i} className="flex flex-col gap-2">
                <Skeleton className="h-4 w-40" />
                <Skeleton className="h-9" />
                <Skeleton className="h-16" />
                <Skeleton className="h-16" />
              </div>
            ))}
          </div>
        ) : notes.isError ? (
          <ErrorState error={notes.error} onRetry={() => void notes.refetch()} />
        ) : d ? (
          <>
            <div className="grid items-start gap-6 xl:grid-cols-2">
              <NoteGroup title={t('cp.notePlayer')} desc={t('settings.notes.player.desc')} target={{ scope: 'player' }} group={d.player} limits={d.limits} placeholder={t('cp.noteHint')} empty={t('settings.notes.empty.player')} inputRef={playerRef} />
              {d.build ? (
                <NoteGroup
                  title={t('cp.noteBuild', { name: d.build.name })}
                  desc={t('settings.notes.build.desc')}
                  target={{ scope: 'build', build: d.build.id }}
                  group={d.build}
                  limits={d.limits}
                  placeholder={t('cp.noteGoal')}
                  empty={t('settings.notes.empty.build')}
                  inputRef={buildRef}
                />
              ) : (
                <Section title={t('cp.noteBuild', { name: '—' })}>
                  <div className="rounded-xl border border-dashed p-5 text-center">
                    <p className="font-medium">{t('cp.noteNoBuild')}</p>
                    <p className="mt-1 text-xs text-muted-foreground">{t('ui.builds.emptyHint')}</p>
                  </div>
                </Section>
              )}
            </div>
            {d.orphans.length > 0 && <Orphans orphans={d.orphans} />}
          </>
        ) : null}
      </div>
    </Page>
  );
}

function announceAgentChange(t: T, change: NotesChange, refresh: () => void) {
  const note = change.note ?? change.previous;
  toast(t(`settings.notes.agent.${change.action}`), {
    description: [change.build_name ?? (change.scope === 'player' ? t('cp.notePlayer') : null), note?.text].filter(Boolean).join(' · '),
    action:
      change.action === 'clear'
        ? undefined
        : {
            label: t('settings.notes.undo'),
            onClick: () =>
              void undoChange(change).then((r) => {
                if (r.ok) toast.success(t('settings.notes.undone'));
                else toast.error(noteError(t, new ToolError('notes', r.code, r.error)));
                refresh();
              }),
          },
  });
}

/** Runs one notes call and refreshes the list. */
function useNotesWrite() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (run: () => Promise<NotesResult<object>>) => unwrapNotes('notes', await run()) as Record<string, unknown>,
    onSettled: () => qc.invalidateQueries({ queryKey: NOTES_KEY }),
  });
}

function NoteGroup({
  title,
  desc,
  target,
  group,
  limits,
  placeholder,
  empty,
  inputRef,
}: {
  title: string;
  desc: string;
  target: NoteTarget;
  group: Group;
  limits: NotesOverview['limits'];
  placeholder: string;
  empty: string;
  inputRef: RefObject<HTMLInputElement | null>;
}) {
  const { t, locale } = useI18n();
  const write = useNotesWrite();
  const qc = useQueryClient();
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const length = noteLength(text);
  const over = length > limits.note_chars;
  const full = group.notes.length >= limits.scope_notes;
  const counterId = `notes-${target.scope}-counter`;

  const add = () => {
    if (!text.trim() || write.isPending) return;
    setError('');
    write.mutate(() => copilot().notes.add({ ...target, text }), {
      onSuccess: (r) => {
        if (r.duplicate === true) return setError(t('settings.notes.duplicate'));
        setText('');
      },
      // The typed text stays in the field: the player shortens it, the screen never cuts it.
      onError: (e) => setError(noteError(t, e, limits)),
    });
  };

  const undoToast = (title: string, note: Note) =>
    toast(title, {
      description: note.text,
      action: {
        label: t('settings.notes.undo'),
        onClick: () =>
          void copilot()
            .notes.restore({ ...target, note })
            .then((r) => {
              if (!r.ok) toast.error(noteError(t, new ToolError('notes', r.code, r.error), limits));
              void qc.invalidateQueries({ queryKey: NOTES_KEY });
            }),
      },
    });

  return (
    <Section
      title={
        <span className="flex flex-col gap-0.5">
          <span className="text-foreground">{title}</span>
          <span className="font-normal text-subtle-foreground">{desc}</span>
        </span>
      }
      aside={
        <span className={cn('tabular-nums', full && 'text-warn')}>
          {t('cp.noteUsage', { n: group.notes.length, max: limits.scope_notes, chars: formatNumber(locale, group.chars), total: formatNumber(locale, limits.scope_chars) })}
        </span>
      }
    >
      {group.unreadable && (
        <p className="flex items-start gap-2 rounded-lg border border-warn/30 bg-warn-soft px-3 py-2 text-[0.8125rem]">
          <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0 text-warn" />
          {t('cp.noteUnreadable')}
        </p>
      )}

      <form
        className="flex flex-col gap-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <div className="flex items-center gap-2">
          <Input
            ref={inputRef}
            value={text}
            aria-label={title}
            aria-describedby={counterId}
            aria-invalid={over || undefined}
            placeholder={placeholder}
            disabled={write.isPending}
            onChange={(e) => {
              setText(e.target.value);
              setError('');
            }}
            className="flex-1"
          />
          <Button type="submit" size="sm" disabled={write.isPending || !text.trim()}>
            {write.isPending && <Loader2Icon className="animate-spin" />}
            {t('cp.noteAdd')}
          </Button>
        </div>
        <div className="flex items-baseline justify-between gap-3 text-xs">
          <span role={error ? 'alert' : undefined} className={error ? 'text-warn' : 'text-subtle-foreground'}>
            {error || t('settings.notes.limit', { max: limits.note_chars })}
          </span>
          <span id={counterId} className={cn('shrink-0 tabular-nums', over ? 'font-medium text-warn' : 'text-subtle-foreground')}>
            {t('settings.notes.counter', { n: length, max: limits.note_chars })}
          </span>
        </div>
      </form>

      {group.notes.length === 0 ? (
        <p className="rounded-lg border border-dashed px-3 py-4 text-center text-[0.8125rem] text-muted-foreground">{empty}</p>
      ) : (
        <ul className="divide-y overflow-hidden rounded-xl border bg-card">
          {group.notes.map((note) => (
            <NoteRow
              key={note.id}
              note={note}
              limits={limits}
              onSave={(next) =>
                new Promise<string | null>((resolve) =>
                  write.mutate(() => copilot().notes.update({ ...target, id: note.id, text: next }), {
                    onSuccess: (r) => {
                      if (!r.unchanged && r.previous) undoToast(t('settings.notes.changed'), r.previous as Note);
                      resolve(null);
                    },
                    onError: (e) => resolve(noteError(t, e, limits)),
                  }),
                )
              }
              onDelete={() =>
                write.mutate(() => copilot().notes.remove({ ...target, id: note.id }), {
                  onSuccess: (r) => undoToast(t('settings.notes.deleted'), r.removed as Note),
                  onError: (e) => toast.error(noteError(t, e, limits)),
                })
              }
              busy={write.isPending}
            />
          ))}
        </ul>
      )}
    </Section>
  );
}

function NoteRow({ note, limits, onSave, onDelete, busy }: { note: Note; limits: NotesOverview['limits']; onSave(text: string): Promise<string | null>; onDelete(): void; busy: boolean }) {
  const { t, locale } = useI18n();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(note.text);
  const field = useRef<HTMLInputElement>(null);
  // Focus moves into the field when editing starts, and back to the row's edit button when it ends.
  const editButton = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(false);
  useEffect(() => {
    if (editing) field.current?.focus();
    else if (wasEditing.current) editButton.current?.focus();
    wasEditing.current = editing;
  }, [editing]);
  const [error, setError] = useState('');
  const length = noteLength(text);
  const edited = note.updated_at !== note.created_at;
  const byAgent = note.origin === 'copilot';

  const save = async () => {
    const result = await onSave(text);
    if (result) setError(result);
    else setEditing(false);
  };

  if (editing)
    return (
      <li className="flex flex-col gap-1.5 bg-signal-soft/40 px-3 py-2.5">
        <div className="flex items-center gap-2">
          <Input
            ref={field}
            value={text}
            aria-label={t('settings.notes.edit.label')}
            aria-invalid={length > limits.note_chars || undefined}
            onChange={(e) => {
              setText(e.target.value);
              setError('');
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void save();
              if (e.key === 'Escape') {
                setText(note.text);
                setEditing(false);
              }
            }}
            className="flex-1"
          />
          <Button size="sm" disabled={busy || !text.trim()} onClick={() => void save()}>
            {t('cp.save')}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setText(note.text);
              setEditing(false);
            }}
          >
            {t('cp.cancel')}
          </Button>
        </div>
        <div className="flex justify-between gap-3 text-xs">
          <span role={error ? 'alert' : undefined} className="text-warn">
            {error}
          </span>
          <span className={cn('tabular-nums', length > limits.note_chars ? 'font-medium text-warn' : 'text-subtle-foreground')}>{t('settings.notes.counter', { n: length, max: limits.note_chars })}</span>
        </div>
      </li>
    );

  return (
    <li className="group flex items-start gap-3 px-3 py-2.5">
      <div className="min-w-0 flex-1">
        <p className="text-[0.875rem] break-words">{note.text}</p>
        <p className="mt-1 flex items-center gap-2 text-[0.6875rem] text-subtle-foreground">
          <Badge variant="outline" className={cn('h-4.5 gap-1 px-1.5 text-[0.625rem] font-normal', byAgent && 'border-primary/40 text-primary')}>
            {byAgent ? <SparklesIcon className="size-2.5" /> : <UserIcon className="size-2.5" />}
            {t(byAgent ? 'settings.notes.by.copilot' : 'settings.notes.by.player')}
          </Badge>
          <time dateTime={note.updated_at} title={formatDateTime(locale, note.updated_at)}>
            {t(edited ? 'settings.notes.edited' : 'settings.notes.created', { when: formatRelative(locale, note.updated_at) })}
          </time>
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-0.5 opacity-70 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button ref={editButton} size="icon-sm" variant="ghost" aria-label={t('cp.noteEdit')} disabled={busy} onClick={() => setEditing(true)}>
              <PencilIcon />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t('cp.noteEdit')}</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button size="icon-sm" variant="ghost" className="hover:text-loss" aria-label={t('cp.delete')} disabled={busy} onClick={onDelete}>
              <Trash2Icon />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t('cp.delete')}</TooltipContent>
        </Tooltip>
      </div>
    </li>
  );
}

/** Notes of builds that no longer exist: never sent to the model; cleared only after a confirmation. */
function Orphans({ orphans }: { orphans: NotesOverview['orphans'] }) {
  const { t, tn, locale } = useI18n();
  const write = useNotesWrite();
  const [confirm, setConfirm] = useState<string | null>(null);
  return (
    <Collapsible className="rounded-xl border bg-card">
      <CollapsibleTrigger className="group flex w-full items-center gap-2 px-4 py-3 text-left text-[0.8125rem] text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none">
        <ChevronRightIcon className="size-4 transition-transform group-data-[state=open]:rotate-90" />
        {t('cp.noteOrphans', { n: orphans.length })}
      </CollapsibleTrigger>
      <CollapsibleContent>
        <ul className="divide-y border-t">
          {orphans.map((o) => (
            <li key={o.build_id} className="flex flex-col gap-2 px-4 py-3">
              <div className="flex items-center gap-3">
                <code className="font-mono text-xs">{o.build_id}</code>
                <span className="text-[0.6875rem] text-subtle-foreground">
                  {tn('settings.notes.orphans.count', o.notes.length)} · {formatDateTime(locale, o.updated_at)}
                </span>
                <Button size="sm" variant="outline" className="ml-auto hover:text-loss" disabled={write.isPending} onClick={() => setConfirm(o.build_id)}>
                  <Trash2Icon /> {t('settings.notes.orphans.clear')}
                </Button>
              </div>
              {o.unreadable && <p className="text-xs text-warn">{t('cp.noteUnreadable')}</p>}
              <ul className="flex flex-col gap-1">
                {o.notes.map((n) => (
                  <li key={n.id} className="text-[0.8125rem] text-muted-foreground">
                    {n.text} <span className="text-[0.6875rem] text-subtle-foreground">· {t(n.origin === 'copilot' ? 'settings.notes.by.copilot' : 'settings.notes.by.player')}</span>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      </CollapsibleContent>
      <Dialog open={!!confirm} onOpenChange={(open) => !open && setConfirm(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('settings.notes.orphans.title')}</DialogTitle>
            <DialogDescription>{t('settings.notes.orphans.desc', { id: confirm ?? '' })}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline">{t('cp.cancel')}</Button>
            </DialogClose>
            <Button
              variant="destructive"
              disabled={write.isPending}
              onClick={() =>
                confirm &&
                write.mutate(() => copilot().notes.clearOrphan({ build: confirm }), {
                  onSuccess: () => setConfirm(null),
                  onError: (e) => toast.error(noteError(t, e)),
                })
              }
            >
              {t('cp.noteSure')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Collapsible>
  );
}
