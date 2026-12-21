import { useQuery } from '@tanstack/react-query';
import { CheckIcon, ShieldQuestionIcon, XIcon } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/i18n/i18n';
import { copilot } from '@/lib/bridge';
import { cn } from '@/lib/utils';
import type { Step } from './segments';
import { argLines, toolLabel } from './summary';

const NOTE_TOOLS = new Set(['update_note', 'remove_note']);

/** For a note the player wrote: the note as it is now, read through the notes channel (integracao-ui.md §2.2). */
function useNote(id: unknown, enabled: boolean) {
  return useQuery({
    queryKey: ['agent', 'confirm-note', id],
    enabled: enabled && typeof id === 'string',
    queryFn: async () => {
      const res = await copilot().notes.list();
      if (!res.ok) return null;
      const note = res.player.notes.find((n) => n.id === id) ?? res.build?.notes.find((n) => n.id === id);
      return note ? { note, build: note.scope === 'build' ? res.build?.name ?? '' : '' } : null;
    },
  });
}

/**
 * The agent wants to change something and waits for the player (`confirm_request`). It says what changes, in plain
 * words when it can (a note: before and after), else the tool and its arguments. Nothing changes until "Aprovar".
 */
export function ConfirmCard({ step, decide, busy }: { step: Step; decide(yes: boolean): void; busy?: boolean }) {
  const { t } = useI18n();
  const req = step.confirm ?? step.call;
  const isNote = NOTE_TOOLS.has(req.name);
  const note = useNote(req.args['id'], isNote);
  const args = argLines(req.args ?? {});
  const titleId = `confirm-${req.id}`;
  return (
    <section
      role="alertdialog"
      aria-labelledby={titleId}
      className="flex flex-col gap-2.5 rounded-lg border border-primary/50 bg-signal-soft p-3"
    >
      <header className="flex items-start gap-2">
        <ShieldQuestionIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" />
        <div className="min-w-0">
          <h3 id={titleId} className="text-sm font-medium">
            {t('agent.confirm.title', { action: toolLabel(t, req.name) })}
          </h3>
          <p className="text-xs text-muted-foreground">{t('agent.confirm.hint')}</p>
        </div>
      </header>

      {isNote && note.data ? (
        <div className="flex flex-col gap-1.5 text-[0.8125rem]">
          <p className="text-xs text-subtle-foreground">
            {note.data.note.scope === 'player' ? t('cp.notePlayer') : t('cp.noteBuild', { name: note.data.build })}
          </p>
          <div className="rounded-md border bg-card p-2">
            <p className="text-xs text-muted-foreground">{t('cp.noteBefore')}</p>
            <p className={cn(req.name === 'remove_note' && 'line-through decoration-loss/60')}>“{note.data.note.text}”</p>
          </div>
          {req.name === 'update_note' && typeof req.args['text'] === 'string' && (
            <div className="rounded-md border bg-card p-2">
              <p className="text-xs text-muted-foreground">{t('cp.noteAfter')}</p>
              <p>“{req.args['text']}”</p>
            </div>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-1.5">
          {req.summary && <p className="text-[0.8125rem]">{req.summary}</p>}
          {args.length > 0 && (
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-0.5 rounded-md border bg-card p-2 font-mono text-[0.6875rem]">
              {args.map((a) => (
                <div key={a.key} className="contents">
                  <dt className="text-subtle-foreground">{a.key}</dt>
                  <dd className={cn('min-w-0', a.block ? 'max-h-40 overflow-auto whitespace-pre' : 'break-words')}>{a.value}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      )}

      <div className="flex items-center gap-2">
        <Button size="sm" onClick={() => decide(true)} disabled={busy}>
          <CheckIcon /> {t('cp.approve')}
        </Button>
        <Button size="sm" variant="outline" onClick={() => decide(false)} disabled={busy}>
          <XIcon /> {t('cp.reject')}
        </Button>
      </div>
    </section>
  );
}
