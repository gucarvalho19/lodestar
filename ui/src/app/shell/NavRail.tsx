import { NavLink, useLocation, useMatch } from 'react-router';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { areaById, RAIL_FOOT, RAIL_GROUPS, type Area } from '@/app/areas';
import { useI18n } from '@/i18n/i18n';
import { useTool } from '@/lib/query';
import type { ListBuilds } from '@/lib/tool-types';

function RailLink({ area, dim }: { area: Area; dim?: boolean }) {
  const { t } = useI18n();
  const { search } = useLocation();
  // Keep ?build= when moving between areas; settings and help do not need it.
  const keep = area.path.startsWith('/copilot') ? search : '';
  const Icon = area.icon;
  // The trigger's Slot joins class names as text, so the link gets a plain string and not NavLink's function form
  // (which reached the page as its own source code, and the active area lost its highlight).
  const isActive = !!useMatch({ path: area.path, end: area.path === '/copilot' });
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <NavLink
          aria-label={t(area.label)}
          to={{ pathname: area.path, search: keep }}
          end={area.path === '/copilot'}
          className={cn(
            'group relative flex w-full flex-col items-center gap-1 rounded-md px-1 py-2 text-[0.6875rem] leading-none text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground',
            isActive && 'bg-sidebar-accent text-foreground',
            // Still a link: the area itself says a build is missing and where to bring one.
            dim && !isActive && 'opacity-45 hover:opacity-100 focus-visible:opacity-100',
          )}
        >
          <span
            aria-hidden
            className={cn('absolute top-2 bottom-2 -left-2 w-0.5 rounded-full bg-primary transition-opacity', isActive ? 'opacity-100' : 'opacity-0')}
          />
          <Icon className={cn('size-[18px]', isActive && 'text-primary')} strokeWidth={1.75} />
          <span className="max-w-full truncate">{t(area.short)}</span>
        </NavLink>
      </TooltipTrigger>
      <TooltipContent side="right">
        {t(area.label)}
        {dim && <span className="block text-[0.6875rem] opacity-80">{t('ui.rail.needsBuild')}</span>}
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * Narrow rail: every area with icon and a short label, so nothing needs a hover to be understood. The areas come in
 * groups with a thin line between them (the build, testing, planning, notes), and the ones that show a build are
 * dimmed while the list has none, so a first use reads as "start at the top".
 */
export function NavRail() {
  const { t } = useI18n();
  const list = useTool<ListBuilds>('list_builds');
  const noBuild = list.isSuccess && list.data.builds.length === 0;
  return (
    <nav aria-label={t('nav.sections')} className="flex w-[72px] shrink-0 flex-col items-center border-r bg-sidebar px-2 py-2">
      {RAIL_GROUPS.map((group, i) => (
        <ul key={group.id} aria-label={t(group.label)} className={cn('flex w-full flex-col gap-0.5', i > 0 && 'mt-1.5 border-t pt-1.5')}>
          {group.areas.map((id) => {
            const area = areaById(id);
            return (
              <li key={id}>
                <RailLink area={area} dim={noBuild && area.needsBuild} />
              </li>
            );
          })}
        </ul>
      ))}
      <ul className="mt-auto flex w-full flex-col gap-0.5 border-t pt-2">
        {RAIL_FOOT.map((id) => (
          <li key={id}>
            <RailLink area={areaById(id)} />
          </li>
        ))}
      </ul>
    </nav>
  );
}
