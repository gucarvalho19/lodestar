import { NavLink, useLocation } from 'react-router';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { APP_AREAS, LAB_AREAS, type Area } from '@/app/areas';
import { useI18n } from '@/i18n/i18n';

function RailLink({ area }: { area: Area }) {
  const { t } = useI18n();
  const { search } = useLocation();
  // Keep ?build= when moving between areas; settings and help do not need it.
  const keep = area.path.startsWith('/copilot') ? search : '';
  const Icon = area.icon;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <NavLink
          aria-label={t(area.label)}
          to={{ pathname: area.path, search: keep }}
          end={area.path === '/copilot'}
          className={({ isActive }) =>
            cn(
              'group relative flex w-full flex-col items-center gap-1 rounded-md px-1 py-2 text-[0.6875rem] leading-none text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground',
              isActive && 'bg-sidebar-accent text-foreground',
            )
          }
        >
          {({ isActive }) => (
            <>
              <span
                aria-hidden
                className={cn(
                  'absolute top-2 bottom-2 -left-2 w-0.5 rounded-full bg-primary transition-opacity',
                  isActive ? 'opacity-100' : 'opacity-0',
                )}
              />
              <Icon className={cn('size-[18px]', isActive && 'text-primary')} strokeWidth={1.75} />
              <span className="max-w-full truncate">{t(area.short)}</span>
            </>
          )}
        </NavLink>
      </TooltipTrigger>
      <TooltipContent side="right">{t(area.label)}</TooltipContent>
    </Tooltip>
  );
}

/** Narrow rail: every area with icon and a short label, so nothing needs a hover to be understood. */
export function NavRail() {
  const { t } = useI18n();
  return (
    <nav aria-label={t('nav.sections')} className="flex w-[72px] shrink-0 flex-col items-center gap-0.5 border-r bg-sidebar px-2 py-2">
      <div className="flex w-full flex-col gap-0.5">
        {LAB_AREAS.map((a) => (
          <RailLink key={a.id} area={a} />
        ))}
      </div>
      <div className="mt-auto flex w-full flex-col gap-0.5 border-t pt-2">
        {APP_AREAS.map((a) => (
          <RailLink key={a.id} area={a} />
        ))}
      </div>
    </nav>
  );
}
