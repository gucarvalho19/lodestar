import { useState } from 'react';
import { useQueryClient, useMutation } from '@tanstack/react-query';
import { toast } from 'sonner';
import { CircleDotIcon, FlaskConicalIcon, Trash2Icon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useI18n } from '@/i18n/i18n';
import { bridge, callTool } from '@/lib/bridge';
import type { BuildRow } from '@/lib/tool-types';
import { askAgent } from './agent-ask';
import { toastToolError, useActivateBuild, useToolAvailable } from './hooks';

/**
 * From the numbers to the lab in one click: hands the agent the standard experiment request for this build. The
 * agent creates the experiment (run_experiment); this screen only passes the sentence.
 */
export function ExperimentButton({ build }: { build: BuildRow }) {
  const { t } = useI18n();
  const ask = async () => {
    const question = t('cp.experiment');
    if (askAgent(question, { build: build.id })) {
      toast.success(t('build.item.asked'));
      return;
    }
    await bridge.clipboard.write(question);
    toast(t('build.item.copied'), { description: t('build.item.copiedHint') });
  };
  return (
    <Button size="sm" variant="outline" onClick={() => void ask()}>
      <FlaskConicalIcon /> {t('build.experiment')}
    </Button>
  );
}

export function ActivateButton({ build }: { build: BuildRow }) {
  const { t } = useI18n();
  const activate = useActivateBuild();
  if (build.active) return null;
  return (
    <Button size="sm" variant="outline" disabled={activate.isPending} onClick={() => activate.mutate(build)}>
      <CircleDotIcon /> {t('ui.builds.makeActive')}
    </Button>
  );
}

/**
 * Delete a build, after a confirmation (it cannot be undone). Only offered when the backend has `delete_build`: the
 * toolbox of 2026-12 has none (builds were deleted in the Upgrader, removed in D26), so in the app this stays hidden
 * until the backend adds it.
 */
export function DeleteBuildButton({ build }: { build: BuildRow }) {
  const { t } = useI18n();
  const available = useToolAvailable('delete_build');
  const [open, setOpen] = useState(false);
  const client = useQueryClient();
  const remove = useMutation({
    mutationFn: () => callTool('delete_build', { build: build.id }),
    onSuccess: async () => {
      setOpen(false);
      await client.invalidateQueries({ queryKey: ['tool'] });
      toast.success(t('build.delete.done', { name: build.name }));
    },
    onError: (e) => toastToolError(t, e),
  });
  if (!available) return null;
  return (
    <>
      <Button size="sm" variant="ghost" className="text-muted-foreground hover:text-loss" onClick={() => setOpen(true)}>
        <Trash2Icon /> {t('build.delete')}
      </Button>
      <Dialog open={open} onOpenChange={(v) => !remove.isPending && setOpen(v)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('build.delete.title', { name: build.name })}</DialogTitle>
            <DialogDescription>{t('build.delete.body')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline" disabled={remove.isPending}>
                {t('cp.cancel')}
              </Button>
            </DialogClose>
            <Button variant="destructive" disabled={remove.isPending} onClick={() => remove.mutate()}>
              <Trash2Icon /> {t('build.delete.confirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
