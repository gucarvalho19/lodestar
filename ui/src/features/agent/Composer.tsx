import { useState, type Ref } from 'react';
import { Link } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowUpIcon, BrainIcon, SquareIcon } from '@/components/icons';
import type { Effort, Status } from '@ipc/copilot';
import { Button } from '@/components/ui/button';
import { Kbd } from '@/components/ui/kbd';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useI18n } from '@/i18n/i18n';
import { copilot } from '@/lib/bridge';
import { cn } from '@/lib/utils';

const MAX_CHARS = 16_000;
const DEFAULT = 'default';

/** The reasoning effort of the provider in use (`status().effort`); hidden when the provider has none (D30). */
function EffortPicker({ status, disabled }: { status: Status; disabled: boolean }) {
  const { t } = useI18n();
  const client = useQueryClient();
  const [saving, setSaving] = useState(false);
  const effort = status.effort;
  if (!effort || effort.options.length === 0) return null;
  const change = async (value: string) => {
    setSaving(true);
    try {
      const next = await copilot().effort((value === DEFAULT ? '' : value) as Effort);
      client.setQueryData(['copilot', 'status'], next);
    } finally {
      setSaving(false);
    }
  };
  const options = effort.options.filter((o) => o !== '');
  return (
    <Tooltip>
      <Select value={effort.value || DEFAULT} onValueChange={(v) => void change(v)} disabled={disabled || saving}>
        <TooltipTrigger asChild>
          <SelectTrigger size="sm" aria-label={t('cp.effort')} className="h-6 gap-1 border-transparent bg-transparent px-1.5 text-[0.6875rem] text-muted-foreground shadow-none hover:bg-muted dark:bg-transparent">
            <BrainIcon className="size-3" />
            <SelectValue />
          </SelectTrigger>
        </TooltipTrigger>
        <SelectContent align="start">
          <SelectItem value={DEFAULT} className="text-xs">
            {t('cp.effort.default')}
          </SelectItem>
          {options.map((o) => (
            <SelectItem key={o} value={o} className="text-xs">
              {t(`cp.effort.${o}`)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <TooltipContent className="max-w-64">
        {t('cp.effort')}: {t('cp.effortHint')}
      </TooltipContent>
    </Tooltip>
  );
}

/** Provider and model answering now: the configured model, else the provider's default from `status().models`. */
function ProviderBadge({ status }: { status: Status }) {
  const { t } = useI18n();
  const provider = status.config.provider;
  if (!provider) return null;
  const model = status.config.model || status.models?.[provider] || t('agent.model.default');
  const nameKey = `agent.provider.${provider}`;
  const name = t(nameKey) === nameKey ? provider : t(nameKey);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Link
          to="/configuracoes?s=copilot"
          className="inline-flex min-w-0 items-center gap-1 rounded-sm px-1 font-mono text-[0.6875rem] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          <span className="truncate">{name}</span>
          <span className="text-subtle-foreground">·</span>
          <span className="truncate">{model}</span>
        </Link>
      </TooltipTrigger>
      <TooltipContent>{t('agent.model.hint', { provider: name, model })}</TooltipContent>
    </Tooltip>
  );
}

/** The message box: Ctrl+Enter sends, Esc stops a running answer; provider, model and effort under it. */
export function Composer({
  ref,
  status,
  draft,
  setDraft,
  streaming,
  disabled,
  onSend,
  onStop,
}: {
  ref?: Ref<HTMLTextAreaElement>;
  status: Status | undefined;
  draft: string;
  setDraft(text: string): void;
  streaming: boolean;
  disabled: boolean;
  onSend(): void;
  onStop(): void;
}) {
  const { t } = useI18n();
  const canSend = !disabled && !streaming && draft.trim().length > 0;
  return (
    <div className="shrink-0 p-3 pt-2">
      <div
        className={cn(
          'rounded-lg border bg-card shadow-xs transition-colors focus-within:border-border-strong',
          disabled && 'opacity-60',
        )}
      >
        <Textarea
          ref={ref}
          value={draft}
          maxLength={MAX_CHARS}
          disabled={disabled}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
              e.preventDefault();
              if (canSend) onSend();
            } else if (e.key === 'Escape' && streaming) {
              e.preventDefault();
              onStop();
            }
          }}
          placeholder={t('ui.agent.placeholder')}
          aria-label={t('agent.composer.label')}
          className="max-h-48 min-h-16 resize-none border-0 bg-transparent text-sm shadow-none focus-visible:ring-0 dark:bg-transparent"
        />
        <div className="flex min-w-0 items-center gap-1 px-2 pb-2">
          {status && <ProviderBadge status={status} />}
          {status?.config.provider && <EffortPicker status={status} disabled={streaming || disabled} />}
          <span className="ml-auto hidden shrink-0 items-center gap-1 text-[0.6875rem] text-subtle-foreground sm:flex">
            {!streaming && (
              <>
                <Kbd>Ctrl</Kbd>
                <Kbd>Enter</Kbd>
              </>
            )}
          </span>
          {streaming ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button size="icon-sm" variant="outline" onClick={onStop} aria-label={t('agent.stop')} className="ml-1">
                  <SquareIcon className="size-3 fill-current" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                {t('agent.stop')} <Kbd>Esc</Kbd>
              </TooltipContent>
            </Tooltip>
          ) : (
            <Button size="icon-sm" onClick={onSend} disabled={!canSend} aria-label={t('cp.send')} className="ml-1">
              <ArrowUpIcon />
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
