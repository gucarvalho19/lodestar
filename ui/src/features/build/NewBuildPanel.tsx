import { useId, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { FilePlus2Icon, LoaderCircleIcon, XIcon } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { useI18n } from '@/i18n/i18n';
import { bridge, callTool } from '@/lib/bridge';
import { useTool } from '@/lib/query';
import { useSelectedBuild } from '@/lib/selection';
import { cn } from '@/lib/utils';
import { askAgent } from './agent-ask';
import { SourceLine, ToolErrorState } from './shared';
import type { BuildClasses, CreateBuildResult } from './types';

const NO_ASCENDANCY = '-';

/**
 * A build from scratch (`create_build`): PoB2 itself creates the empty build of the chosen class, ascendancy and
 * level, and it is saved like an import (revision r1). The classes come from the passive tree of the player's PoB2
 * (`list_build_classes`); nothing about them is kept in the app. The build is empty: the agent assembles it by
 * conversation (passives, gems, items), each step measured by PoB2.
 */
export function NewBuildPanel({ onClose, className }: { onClose?: () => void; className?: string }) {
  const { t } = useI18n();
  const ids = useId();
  const client = useQueryClient();
  const { select } = useSelectedBuild();
  const classes = useTool<BuildClasses>('list_build_classes', {});
  const [cls, setCls] = useState('');
  const [asc, setAsc] = useState(NO_ASCENDANCY);
  const [level, setLevel] = useState('1');
  const [name, setName] = useState('');
  const picked = classes.data?.classes.find((c) => c.name === cls);
  const lvl = Math.trunc(Number(level));
  const levelOk = Number.isFinite(lvl) && lvl >= 1 && lvl <= 100;
  // The default name is written here, in the player's language (D21): the backend only knows class, ascendancy and level.
  const defaultName = picked && levelOk ? t('build.new.defaultName', { who: asc !== NO_ASCENDANCY ? asc : picked.name, level: lvl }) : '';

  const run = useMutation({
    mutationFn: () => callTool<CreateBuildResult>('create_build', { class: cls, level: lvl, ...(asc !== NO_ASCENDANCY ? { ascendancy: asc } : {}), ...(name.trim() || defaultName ? { name: name.trim() || defaultName } : {}) }),
    onSuccess: async (res) => {
      // The active build changed: every cached number may be another build's now.
      await client.invalidateQueries({ queryKey: ['tool'] });
      select(res.build.id);
      const question = t('build.new.askPrompt');
      toast.success(res.build.name, {
        description: t('build.new.done'),
        action: {
          label: t('build.new.ask'),
          onClick: () => {
            if (askAgent(question, { build: res.build.id })) return;
            void bridge.clipboard.write(question);
            toast(t('build.item.copied'), { description: t('build.item.copiedHint') });
          },
        },
      });
      onClose?.();
    },
  });
  const ready = !!picked && levelOk && !run.isPending;

  return (
    <section aria-labelledby={`${ids}-title`} className={cn('flex flex-col gap-3 rounded-xl border bg-card p-4', className)}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 id={`${ids}-title`} className="font-medium">
            {t('build.new.title')}
          </h2>
          <p className="mt-0.5 max-w-prose text-xs text-muted-foreground">{t('build.new.hint')}</p>
        </div>
        {onClose && (
          <Button size="icon-sm" variant="ghost" aria-label={t('build.new.close')} onClick={onClose}>
            <XIcon />
          </Button>
        )}
      </div>

      {classes.isPending ? (
        <Skeleton className="h-14 rounded-lg" />
      ) : classes.isError ? (
        <ToolErrorState error={classes.error} onRetry={() => void classes.refetch()} />
      ) : (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!ready) return;
            run.reset();
            run.mutate();
          }}
        >
          <div className="flex min-w-40 flex-col gap-1">
            <Label htmlFor={`${ids}-class`} className="text-xs text-muted-foreground">
              {t('build.new.class')}
            </Label>
            <Select
              value={cls}
              onValueChange={(v) => {
                setCls(v);
                setAsc(NO_ASCENDANCY);
              }}
              disabled={run.isPending}
            >
              <SelectTrigger id={`${ids}-class`} className="h-8 w-full">
                <SelectValue placeholder={t('build.new.pickClass')} />
              </SelectTrigger>
              <SelectContent>
                {classes.data.classes.map((c) => (
                  <SelectItem key={c.name} value={c.name}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex min-w-48 flex-col gap-1">
            <Label htmlFor={`${ids}-asc`} className="text-xs text-muted-foreground">
              {t('build.new.ascendancy')}
            </Label>
            <Select value={asc} onValueChange={setAsc} disabled={!picked || run.isPending}>
              <SelectTrigger id={`${ids}-asc`} className="h-8 w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NO_ASCENDANCY}>{t('build.new.noAscendancy')}</SelectItem>
                {(picked?.ascendancies ?? []).map((a) => (
                  <SelectItem key={a} value={a}>
                    {a}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex w-20 flex-col gap-1">
            <Label htmlFor={`${ids}-level`} className="text-xs text-muted-foreground">
              {t('build.new.level')}
            </Label>
            <Input id={`${ids}-level`} type="number" min={1} max={100} inputMode="numeric" value={level} onChange={(e) => setLevel(e.target.value)} aria-invalid={!levelOk || undefined} disabled={run.isPending} className="h-8 tabular-nums" />
          </div>
          <div className="flex min-w-48 flex-1 flex-col gap-1">
            <Label htmlFor={`${ids}-name`} className="text-xs text-muted-foreground">
              {t('build.import.name')}
            </Label>
            <Input id={`${ids}-name`} value={name} onChange={(e) => setName(e.target.value)} placeholder={defaultName} maxLength={120} disabled={run.isPending} className="h-8" />
          </div>
          <Button type="submit" disabled={!ready}>
            {run.isPending ? <LoaderCircleIcon className="animate-spin motion-reduce:animate-none" /> : <FilePlus2Icon />}
            {t('build.new.create')}
          </Button>
        </form>
      )}

      {run.isPending && <output className="rounded-lg border border-primary/30 bg-signal-soft px-3 py-2 text-[0.8125rem]">{t('build.new.progress')}</output>}
      {run.isError && <ToolErrorState error={run.error} />}
      {classes.data && <SourceLine source={classes.data.source} asOf={classes.data.as_of} />}
    </section>
  );
}
