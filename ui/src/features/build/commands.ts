import { useMemo } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { CircleDotIcon, DownloadIcon, FilePlus2Icon } from '@/components/icons';
import { useRegisterCommands, type Command } from '@/app/commands';
import { useI18n } from '@/i18n/i18n';
import { useSelectedBuild } from '@/lib/selection';
import { useActivateBuild, useToolAvailable } from './hooks';

/**
 * Palette commands of the build areas (Ctrl+K), present on every build screen: import a build, start one from scratch, make the selected
 * build the active one, plus the page's own commands (`extra`, memoized by the caller).
 */
export function useBuildCommands(extra: Command[] = NONE) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { search } = useLocation();
  const { build } = useSelectedBuild();
  const { mutate: activate } = useActivateBuild();
  const canCreate = useToolAvailable('create_build');
  const items = useMemo<Command[]>(() => {
    const out: Command[] = [
      {
        id: 'build.import',
        label: t('build.cmd.import'),
        icon: DownloadIcon,
        keywords: ['import', 'importar', 'pob', 'xml', 'link'],
        run: () => {
          const p = new URLSearchParams(search);
          p.delete('new');
          p.set('import', '1');
          navigate({ pathname: '/copilot', search: `?${p.toString()}` });
        },
      },
    ];
    if (canCreate)
      out.push({
        id: 'build.new',
        label: t('build.cmd.new'),
        icon: FilePlus2Icon,
        keywords: ['new', 'nova', 'zero', 'scratch', 'create_build'],
        run: () => {
          const p = new URLSearchParams(search);
          p.delete('import');
          p.set('new', '1');
          navigate({ pathname: '/copilot', search: `?${p.toString()}` });
        },
      });
    if (build && !build.active)
      out.push({ id: 'build.activate', label: t('build.cmd.activate', { name: build.name }), icon: CircleDotIcon, keywords: ['active', 'ativa', 'load_build'], run: () => activate(build) });
    return [...out, ...extra];
  }, [t, navigate, search, build, extra, activate, canCreate]);
  useRegisterCommands('build.actions', t('build.cmd.group'), items);
}

const NONE: Command[] = [];
