import { useState } from 'react';
import { Link } from 'react-router';
import { ArrowUpIcon, BrainIcon, PlusIcon, SparklesIcon, XIcon } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Textarea } from '@/components/ui/textarea';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useI18n } from '@/i18n/i18n';
import { useCopilotStatus } from '@/lib/status';
import { useSelectedBuild } from '@/lib/selection';

/**
 * Phase 1: the frame of the agent, docked right. The conversation (send/listen/confirm, tool cards, lab views from
 * tool_result.info.view) is built here by the agent worker; see README.md in this folder.
 */
export function AgentPanel({ onClose }: { onClose(): void }) {
  const { t } = useI18n();
  const status = useCopilotStatus();
  const { build } = useSelectedBuild();
  const [draft, setDraft] = useState('');
  const cfg = status.data?.config;
  const on = !!cfg?.enabled && !!cfg.provider;
  const effort = status.data?.effort;

  return (
    <aside aria-label={t('ui.agent.title')} className="flex h-full min-w-0 flex-col bg-background">
      <header className="flex h-11 shrink-0 items-center gap-2 border-b px-3">
        <SparklesIcon className="size-4 text-primary" />
        <span className="font-medium">{t('ui.agent.title')}</span>
        {build && <span className="truncate text-xs text-muted-foreground">· {build.name}</span>}
        <div className="ml-auto flex items-center gap-0.5">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label={t('ui.agent.new')} disabled>
                <PlusIcon />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{t('ui.agent.new')}</TooltipContent>
          </Tooltip>
          <Button variant="ghost" size="icon-sm" aria-label={t('ui.agent.toggle')} onClick={onClose}>
            <XIcon />
          </Button>
        </div>
      </header>

      <ScrollArea className="min-h-0 flex-1">
        <div className="flex min-h-full flex-col justify-end gap-4 p-4">
          <div className="space-y-1.5">
            <p className="text-[0.9375rem] font-medium">{on ? t('ui.agent.ready') : t('ui.agent.off')}</p>
            {!on && (
              <Button asChild size="sm" variant="outline">
                <Link to="/configuracoes?s=copilot">{t('ui.agent.openSettings')}</Link>
              </Button>
            )}
          </div>
          {on && (
            <div className="flex flex-col gap-1.5">
              <p className="text-xs text-muted-foreground">{t('cp.suggest')}</p>
              {['ui.agent.s1', 'ui.agent.s2', 'ui.agent.s3'].map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setDraft(t(k))}
                  className="rounded-md border bg-card px-3 py-2 text-left text-[0.8125rem] transition-colors hover:border-border-strong hover:bg-accent"
                >
                  {t(k)}
                </button>
              ))}
            </div>
          )}
        </div>
      </ScrollArea>

      <div className="shrink-0 p-3 pt-0">
        <div className="rounded-lg border bg-card shadow-xs focus-within:border-border-strong">
          <Textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={t('ui.agent.placeholder')}
            className="max-h-40 min-h-16 resize-none border-0 bg-transparent shadow-none focus-visible:ring-0 dark:bg-transparent"
          />
          <div className="flex items-center gap-1.5 px-2 pb-2">
            {cfg?.provider && (
              <Badge variant="secondary" className="font-mono text-[0.6875rem] font-normal">
                {cfg.provider} · {cfg.model || status.data?.models?.[cfg.provider] || '—'}
              </Badge>
            )}
            {effort && effort.options.length > 0 && (
              <Badge variant="outline" className="gap-1 text-[0.6875rem] font-normal">
                <BrainIcon className="size-3" />
                {t('cp.effort')}: {t(`cp.effort.${effort.value || 'default'}`)}
              </Badge>
            )}
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="ml-auto">
                  <Button size="icon-sm" disabled aria-label={t('cp.send')}>
                    <ArrowUpIcon />
                  </Button>
                </span>
              </TooltipTrigger>
              <TooltipContent>{t('ui.agent.frame')}</TooltipContent>
            </Tooltip>
          </div>
        </div>
      </div>
    </aside>
  );
}
