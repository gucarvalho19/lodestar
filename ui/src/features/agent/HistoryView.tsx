import { useEffect, useMemo, useRef, useState } from 'react';
import { MessageSquareIcon, SearchIcon, Trash2Icon } from '@/components/icons';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { useI18n } from '@/i18n/i18n';
import { formatRelative } from '@/lib/format';
import type { BuildRow } from '@/lib/tool-types';
import { cn } from '@/lib/utils';
import { conversationBuild, type HistoryRow } from './session';

type Scope = 'build' | 'all';

/**
 * The saved conversations (`copilot.list`), newest first, with a search on the title. By default only the ones about
 * the selected build (the link is kept on this computer when a message is sent); "Todas" shows every one.
 */
export function HistoryView({
  rows,
  loaded,
  current,
  build,
  builds,
  busy,
  onOpen,
  onDelete,
}: {
  rows: HistoryRow[];
  loaded: boolean;
  current: string;
  build: BuildRow | null;
  builds: BuildRow[];
  busy: boolean;
  onOpen(id: string): void;
  onDelete(id: string): void;
}) {
  const { t, locale } = useI18n();
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<Scope>(build ? 'build' : 'all');
  const [toDelete, setToDelete] = useState<HistoryRow | null>(null);
  const names = useMemo(() => new Map(builds.map((b) => [b.id, b.name])), [builds]);
  const searchRef = useRef<HTMLInputElement>(null);
  // Opening the history puts the cursor in the search, so the keyboard can filter at once.
  useEffect(() => searchRef.current?.focus(), []);

  const shown = useMemo(() => {
    const q = query.trim().toLocaleLowerCase(locale);
    return rows.filter(
      (r) =>
        (scope === 'all' || !build || conversationBuild(r.id) === build.id) &&
        (!q || (r.title || '').toLocaleLowerCase(locale).includes(q)),
    );
  }, [rows, query, scope, build, locale]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-col gap-2 border-b p-3">
        <div className="relative">
          <SearchIcon aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-subtle-foreground" />
          <Input
            ref={searchRef}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('agent.history.search')}
            aria-label={t('agent.history.search')}
            className="h-8 pl-8 text-[0.8125rem]"
          />
        </div>
        {build && (
          <ToggleGroup
            type="single"
            size="sm"
            variant="outline"
            value={scope}
            onValueChange={(v) => v && setScope(v as Scope)}
            aria-label={t('agent.history.scope')}
            className="self-start"
          >
            <ToggleGroupItem value="build" className="px-2.5 text-xs data-[state=on]:border-primary/40 data-[state=on]:bg-signal-soft data-[state=on]:text-foreground">
              {t('agent.history.thisBuild')}
            </ToggleGroupItem>
            <ToggleGroupItem value="all" className="px-2.5 text-xs data-[state=on]:border-primary/40 data-[state=on]:bg-signal-soft data-[state=on]:text-foreground">
              {t('agent.history.all')}
            </ToggleGroupItem>
          </ToggleGroup>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {!loaded ? (
          <div className="flex flex-col gap-1.5 p-1">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-11 rounded-md" />
            ))}
          </div>
        ) : shown.length === 0 ? (
          <div className="m-1 rounded-lg border border-dashed p-4 text-center">
            <p className="text-sm font-medium">{query ? t('agent.history.noMatch') : scope === 'build' && rows.length ? t('agent.history.emptyBuild') : t('agent.history.empty')}</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {query ? t('agent.history.noMatchHint') : scope === 'build' && rows.length ? t('agent.history.emptyBuildHint') : t('agent.history.emptyHint')}
            </p>
          </div>
        ) : (
          <ul className="flex flex-col gap-0.5" aria-label={t('cp.history')}>
            {shown.map((r) => {
              const about = conversationBuild(r.id);
              const other = about && about !== build?.id ? names.get(about) : undefined;
              return (
                <li key={r.id} className="group relative">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onOpen(r.id)}
                    aria-current={r.id === current ? 'true' : undefined}
                    className={cn(
                      'flex w-full min-w-0 items-start gap-2 rounded-md px-2 py-2 pr-9 text-left transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none disabled:opacity-60',
                      r.id === current && 'bg-signal-soft hover:bg-signal-soft',
                    )}
                  >
                    <MessageSquareIcon aria-hidden className={cn('mt-0.5 size-3.5 shrink-0', r.id === current ? 'text-primary' : 'text-subtle-foreground')} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[0.8125rem]">{r.title || t('agent.history.untitled')}</span>
                      <span className="block truncate text-[0.6875rem] text-subtle-foreground">
                        {[r.updatedAt && formatRelative(locale, r.updatedAt), other, r.messageCount !== undefined && t('agent.history.messages', { n: r.messageCount })]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </span>
                  </button>
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    disabled={busy}
                    aria-label={t('agent.history.delete', { title: r.title || t('agent.history.untitled') })}
                    onClick={() => setToDelete(r)}
                    className="absolute top-2 right-1.5 text-subtle-foreground opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:text-foreground"
                  >
                    <Trash2Icon />
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <Dialog open={!!toDelete} onOpenChange={(open) => !open && setToDelete(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{t('agent.history.deleteTitle')}</DialogTitle>
            <DialogDescription>{t('agent.history.deleteBody', { title: toDelete?.title || t('agent.history.untitled') })}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline" size="sm">
                {t('cp.cancel')}
              </Button>
            </DialogClose>
            <Button
              variant="destructive"
              size="sm"
              onClick={() => {
                if (toDelete) onDelete(toDelete.id);
                setToDelete(null);
              }}
            >
              <Trash2Icon /> {t('cp.delete')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
