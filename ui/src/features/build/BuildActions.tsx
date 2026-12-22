import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useQueryClient, useMutation } from '@tanstack/react-query';
import { toast } from 'sonner';
import { CircleDotIcon, CircleSlashIcon, FlagIcon, FlaskConicalIcon, MoreHorizontalIcon, PencilIcon, RefreshCwIcon, Settings2Icon, Trash2Icon, UserRoundIcon } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useI18n } from '@/i18n/i18n';
import { bridge, callTool } from '@/lib/bridge';
import type { BuildRow } from '@/lib/tool-types';
import { askAgent } from './agent-ask';
import { toastToolError, useActivateBuild, useSetRole, useToolAvailable } from './hooks';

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
 * Where a saved build is managed: make it the active one, say what it is to the player (reference or my character,
 * `set_build_role`, D40), rename it, delete it. One menu, used on every row of the build list and next to the selected
 * build's name. Rename and delete are `rename_build` and `delete_build`; each entry is left out when the backend does
 * not have the tool.
 */
export function BuildMenu({ build, labeled = false, className }: { build: BuildRow; labeled?: boolean; className?: string }) {
  const { t } = useI18n();
  const canRename = useToolAvailable('rename_build');
  const canDelete = useToolAvailable('delete_build');
  const canRole = useToolAvailable('set_build_role');
  const activate = useActivateBuild();
  const setRole = useSetRole();
  const navigate = useNavigate();
  const [dialog, setDialog] = useState<'rename' | 'delete' | null>(null);
  if (!canRename && !canDelete && !canRole && build.active) return null;
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          {labeled ? (
            <Button size="sm" variant="outline" className={className}>
              <Settings2Icon /> {t('build.manage')}
            </Button>
          ) : (
            <Button size="icon-sm" variant="ghost" className={className} aria-label={t('build.manage.of', { name: build.name })}>
              <MoreHorizontalIcon />
            </Button>
          )}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-52">
          {!build.active && (
            <DropdownMenuItem disabled={activate.isPending} onSelect={() => activate.mutate(build)}>
              <CircleDotIcon /> {t('ui.builds.makeActive')}
            </DropdownMenuItem>
          )}
          {canRole && (
            <>
              {!build.active && <DropdownMenuSeparator />}
              {build.role === 'character' && (
                // The character evolved: the import panel opens ready to add a new version to this build.
                <DropdownMenuItem onSelect={() => navigate({ pathname: '/copilot', search: `?build=${encodeURIComponent(build.id)}&import=character` })}>
                  <RefreshCwIcon /> {t('build.role.update')}
                </DropdownMenuItem>
              )}
              {build.role !== 'reference' && (
                <DropdownMenuItem disabled={setRole.isPending} onSelect={() => setRole.mutate({ build, role: 'reference' })}>
                  <FlagIcon /> {t('build.role.setReference')}
                </DropdownMenuItem>
              )}
              {build.role !== 'character' && (
                <DropdownMenuItem disabled={setRole.isPending} onSelect={() => setRole.mutate({ build, role: 'character' })}>
                  <UserRoundIcon /> {t('build.role.setCharacter')}
                </DropdownMenuItem>
              )}
              {build.role && (
                <DropdownMenuItem disabled={setRole.isPending} onSelect={() => setRole.mutate({ build, role: 'none' })}>
                  <CircleSlashIcon /> {t('build.role.clear')}
                </DropdownMenuItem>
              )}
              {(canRename || canDelete) && <DropdownMenuSeparator />}
            </>
          )}
          {canRename && (
            <DropdownMenuItem onSelect={() => setDialog('rename')}>
              <PencilIcon /> {t('build.rename')}
            </DropdownMenuItem>
          )}
          {canDelete && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={() => setDialog('delete')}>
                <Trash2Icon /> {t('build.delete')}
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <RenameBuildDialog build={build} open={dialog === 'rename'} onClose={() => setDialog(null)} />
      <DeleteBuildDialog build={build} open={dialog === 'delete'} onClose={() => setDialog(null)} />
    </>
  );
}

function RenameBuildDialog({ build, open, onClose }: { build: BuildRow; open: boolean; onClose(): void }) {
  const { t } = useI18n();
  const client = useQueryClient();
  const [name, setName] = useState(build.name);
  const [seen, setSeen] = useState(open);
  // Start from the current name every time the dialog opens.
  if (seen !== open) {
    setSeen(open);
    if (open) setName(build.name);
  }
  const clean = name.replace(/\s+/g, ' ').trim();
  const rename = useMutation({
    mutationFn: () => callTool('rename_build', { build: build.id, name: clean }),
    onSuccess: async () => {
      onClose();
      await client.invalidateQueries({ queryKey: ['tool'] });
      toast.success(t('build.rename.done', { name: clean }));
    },
    onError: (e) => toastToolError(t, e),
  });
  const ready = !!clean && clean !== build.name && !rename.isPending;
  return (
    <Dialog open={open} onOpenChange={(v) => !v && !rename.isPending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form
          className="contents"
          onSubmit={(e) => {
            e.preventDefault();
            if (ready) rename.mutate();
          }}
        >
          <DialogHeader>
            <DialogTitle>{t('build.rename.title')}</DialogTitle>
            <DialogDescription>{t('build.rename.body')}</DialogDescription>
          </DialogHeader>
          <Input value={name} maxLength={120} aria-label={t('build.rename.label')} onChange={(e) => setName(e.target.value)} onFocus={(e) => e.target.select()} />
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline" disabled={rename.isPending}>
                {t('cp.cancel')}
              </Button>
            </DialogClose>
            <Button type="submit" disabled={!ready}>
              {t('cp.save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Deleting cannot be undone, so it always asks; the answer of `delete_build` says how many experiments went along. */
function DeleteBuildDialog({ build, open, onClose }: { build: BuildRow; open: boolean; onClose(): void }) {
  const { t } = useI18n();
  const client = useQueryClient();
  const remove = useMutation({
    mutationFn: () => callTool('delete_build', { build: build.id }),
    onSuccess: async () => {
      onClose();
      await client.invalidateQueries({ queryKey: ['tool'] });
      toast.success(t('build.delete.done', { name: build.name }));
    },
    onError: (e) => toastToolError(t, e),
  });
  return (
    <Dialog open={open} onOpenChange={(v) => !v && !remove.isPending && onClose()}>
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
  );
}
