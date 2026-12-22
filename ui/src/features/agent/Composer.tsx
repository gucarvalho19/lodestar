import { useId, useState, type Ref } from 'react';
import { Link } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowUpIcon, BrainIcon, SquareIcon } from '@/components/icons';
import type { Effort, Status } from '@ipc/copilot';
import { Button } from '@/components/ui/button';
import { Kbd, KbdGroup } from '@/components/ui/kbd';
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

/**
 * Ctrl+Enter: a line break at the caret, replacing the selection. A textarea does nothing with Ctrl+Enter by itself.
 * `insertText` goes through the browser's editing, so Ctrl+Z undoes it and the caret lands after the break; React sees
 * the `input` event as a change. Nothing happens if the break would pass `maxLength`.
 */
function insertLineBreak(el: HTMLTextAreaElement) {
  const { value, selectionStart, selectionEnd, maxLength } = el;
  if (maxLength >= 0 && value.length - (selectionEnd - selectionStart) + 1 > maxLength) return;
  if (!document.execCommand('insertText', false, '\n')) {
    // Without execCommand: same text and caret, but outside the undo history.
    el.setRangeText('\n', selectionStart, selectionEnd, 'end');
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }
  revealCaret(el);
}

/**
 * Unlike typing, `insertText` does not scroll the box to the caret. Right after a break the caret starts a line, so a
 * hidden copy of the box holding the text up to the caret ends exactly at the caret's line: scroll just enough to
 * show that line, as the browser does when typing.
 */
function revealCaret(el: HTMLTextAreaElement) {
  if (el.scrollHeight <= el.clientHeight || !el.parentElement) return;
  const copy = el.cloneNode() as HTMLTextAreaElement;
  copy.value = el.value.slice(0, el.selectionEnd);
  // Height 0 so its scrollHeight is the text's; a forced scrollbar so lines wrap at the same width as in the box.
  Object.assign(copy.style, {
    position: 'absolute',
    visibility: 'hidden',
    width: `${el.offsetWidth}px`,
    height: '0',
    minHeight: '0',
    overflowY: 'scroll',
  });
  el.parentElement.append(copy);
  const end = copy.scrollHeight;
  copy.remove();
  const style = getComputedStyle(el);
  const top = end - parseFloat(style.paddingBottom) - parseFloat(style.lineHeight) - parseFloat(style.paddingTop);
  if (end > el.scrollTop + el.clientHeight) el.scrollTop = end - el.clientHeight;
  else if (top < el.scrollTop) el.scrollTop = top;
}

/**
 * The message box: Enter sends, Ctrl+Enter (or Shift+Enter) breaks the line, Esc stops a running answer; provider,
 * model and effort under it.
 */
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
  const hintId = useId();
  const canSend = !disabled && !streaming && draft.trim().length > 0;
  return (
    <div className="shrink-0 px-3 pt-2 pb-1.5">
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
          aria-describedby={hintId}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              // An IME uses Enter to confirm what is being composed; it is not a send.
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.ctrlKey || e.metaKey) {
                e.preventDefault();
                insertLineBreak(e.currentTarget);
              } else if (!e.shiftKey && !e.altKey) {
                // Plain Enter never breaks the line: it sends when it can, else does nothing.
                e.preventDefault();
                if (canSend) onSend();
              }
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
          {streaming ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button size="icon-sm" variant="outline" onClick={onStop} aria-label={t('agent.stop')} className="ml-auto">
                  <SquareIcon className="size-3 fill-current" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                {t('agent.stop')} <Kbd>Esc</Kbd>
              </TooltipContent>
            </Tooltip>
          ) : (
            <Button size="icon-sm" onClick={onSend} disabled={!canSend} aria-label={t('cp.send')} className="ml-auto">
              <ArrowUpIcon />
            </Button>
          )}
        </div>
      </div>
      {/* Its own line under the button: with words for both keys it does not fit beside the badge at 320-380 px. */}
      <p
        id={hintId}
        className={cn('mt-1 flex items-center justify-end gap-1 pr-2.5 text-[0.6875rem] text-subtle-foreground', disabled && 'opacity-60')}
      >
        {streaming ? (
          <>
            <Kbd>Esc</Kbd>
            {t('agent.composer.stop')}
          </>
        ) : (
          <>
            <Kbd>Enter</Kbd>
            {t('agent.composer.send')}
            <span aria-hidden className="px-0.5">
              ·
            </span>
            <KbdGroup>
              <Kbd>Ctrl</Kbd>
              <Kbd>Enter</Kbd>
            </KbdGroup>
            {t('agent.composer.newline')}
          </>
        )}
      </p>
    </div>
  );
}
