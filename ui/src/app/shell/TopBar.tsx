import { MoonIcon, PanelRightIcon, SearchIcon, SunIcon } from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Kbd, KbdGroup } from '@/components/ui/kbd';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useCommands } from '@/app/commands';
import { useTheme } from '@/app/theme';
import { useI18n } from '@/i18n/i18n';
import { isMockBridge } from '@/lib/bridge';
import { useSelectedBuild } from '@/lib/selection';
import { LogoMark } from './Logo';

/** 52px, the height main/src/windowing/main-window.cjs gives the window buttons (TOPBAR_PX). Drags the window. */
export function TopBar({ agentOpen, onToggleAgent }: { agentOpen: boolean; onToggleAgent(): void }) {
  const { t } = useI18n();
  const { resolved, toggle } = useTheme();
  const { setOpen } = useCommands();
  const { build } = useSelectedBuild();

  return (
    <header className="app-drag pr-titlebar flex h-(--topbar-h) shrink-0 items-center gap-3 border-b bg-sidebar pl-4">
      <div className="flex min-w-0 items-center gap-2.5">
        <LogoMark className="size-5 text-primary" />
        <span className="text-[0.9375rem] font-semibold tracking-tight">Lodestar</span>
        {build && (
          <span className="flex min-w-0 items-center gap-2 text-muted-foreground">
            <span className="text-border-strong">/</span>
            <span className="truncate text-foreground/90">{build.name}</span>
            {/* On the main line the branch name says nothing to the player: only the version shows. */}
            <Badge variant="outline" className="text-[0.6875rem] font-normal">
              {build.current_branch !== 'main' && <span className="font-mono">{build.current_branch} · </span>}
              {t('build.overview.version', { rev: build.current_revision })}
            </Badge>
          </span>
        )}
        {isMockBridge && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Badge variant="secondary" className="app-no-drag bg-warn-soft text-warn">
                {t('ui.mock')}
              </Badge>
            </TooltipTrigger>
            <TooltipContent>{t('ui.mock.hint')}</TooltipContent>
          </Tooltip>
        )}
      </div>

      <div className="flex flex-1 justify-center">
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="app-no-drag flex h-8 w-full max-w-md items-center gap-2 rounded-md border bg-background px-2.5 text-muted-foreground transition-colors hover:border-border-strong hover:text-foreground"
        >
          <SearchIcon className="size-4" />
          <span className="flex-1 text-left">{t('ui.command.trigger')}</span>
          <KbdGroup>
            <Kbd>Ctrl</Kbd>
            <Kbd>K</Kbd>
          </KbdGroup>
        </button>
      </div>

      <div className="app-no-drag flex items-center gap-1">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon" onClick={toggle} aria-label={t('ui.theme.toggle')}>
              {resolved === 'dark' ? <SunIcon /> : <MoonIcon />}
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t('ui.theme.toggle')}</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              onClick={onToggleAgent}
              aria-pressed={agentOpen}
              aria-label={t('ui.agent.toggle')}
              className={agentOpen ? 'text-primary' : undefined}
            >
              <PanelRightIcon />
            </Button>
          </TooltipTrigger>
          <TooltipContent>
            {t('ui.kbd.agent')} <Kbd className="ml-1">Ctrl J</Kbd>
          </TooltipContent>
        </Tooltip>
      </div>
    </header>
  );
}
