import { useId, useState, type ReactNode } from 'react';
import { ArrowUpRightIcon, ShieldCheckIcon } from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useI18n } from '@/i18n/i18n';
import { bridge } from '@/lib/bridge';
import { cn } from '@/lib/utils';

/** One settings block: title, state, what it does, the controls, and what leaves the computer when it is on. */
export function Block({
  id,
  title,
  state,
  desc,
  egress,
  children,
  footer,
}: {
  id: string;
  title: ReactNode;
  state?: ReactNode;
  desc?: ReactNode;
  /** One sentence; null = nothing leaves the computer. */
  egress: ReactNode | null;
  children?: ReactNode;
  footer?: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <section id={`set-${id}`} aria-labelledby={`set-${id}-title`} className="scroll-mt-4 overflow-hidden rounded-xl border bg-card">
      <div className="flex flex-col gap-4 p-4">
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between gap-3">
            <h3 id={`set-${id}-title`} className="font-semibold">
              {title}
            </h3>
            {state}
          </div>
          {desc && <div className="max-w-prose text-[0.8125rem] text-muted-foreground">{desc}</div>}
        </div>
        {children}
      </div>
      {footer}
      <p className="flex items-start gap-2 border-t bg-muted/40 px-4 py-2.5 text-xs text-muted-foreground">
        {egress === null ? (
          <>
            <ShieldCheckIcon className="mt-px size-3.5 shrink-0 text-gain" />
            <span>{t('settings.egress.none')}</span>
          </>
        ) : (
          <>
            <ArrowUpRightIcon className="mt-px size-3.5 shrink-0 text-warn" />
            <span>
              <span className="font-medium text-foreground/80">{t('settings.egress.label')}</span> {egress}
            </span>
          </>
        )}
      </p>
    </section>
  );
}

export type Tone = 'on' | 'off' | 'warn' | 'pending';

/** On / off / key missing, as a small badge next to the block title. */
export function StateBadge({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <Badge
      variant="outline"
      className={cn(
        'gap-1.5 font-normal',
        tone === 'on' && 'border-gain/40 bg-gain-soft text-gain',
        tone === 'warn' && 'border-warn/40 bg-warn-soft text-warn',
        tone === 'pending' && 'border-primary/40 bg-signal-soft text-primary',
        tone === 'off' && 'text-muted-foreground',
      )}
    >
      <span aria-hidden className={cn('size-1.5 rounded-full bg-current', tone === 'off' && 'opacity-50')} />
      {children}
    </Badge>
  );
}

/** A one-line result after an action: good news in green, a problem in amber. Announced to screen readers. */
export function Note({ good, children, className }: { good: boolean; children: ReactNode; className?: string }) {
  if (!children) return null;
  return (
    <output className={cn('block text-[0.8125rem]', good ? 'text-gain' : 'text-warn', className)}>
      {children}
    </output>
  );
}

/** A labelled row: label and hint on the left, control on the right. */
export function Row({ label, hint, htmlFor, children }: { label: ReactNode; hint?: ReactNode; htmlFor?: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
      <div className="min-w-0 flex-1 basis-60">
        <Label htmlFor={htmlFor} className="text-[0.8125rem]">
          {label}
        </Label>
        {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
      </div>
      <div className="flex shrink-0 items-center gap-2">{children}</div>
    </div>
  );
}

/**
 * A secret field: typed, saved through `onSave`, then cleared. The saved secret never comes back; the field only
 * says whether one exists. `onTest` tests the typed key, or the saved one when the field is empty.
 */
export function SecretField({
  id,
  label,
  saved,
  savedText,
  noneText,
  newPlaceholder,
  otherPlaceholder,
  saveText,
  replaceText,
  removeText,
  testText,
  busy,
  maxLength = 512,
  onSave,
  onRemove,
  onTest,
  onTyping,
}: {
  id: string;
  label: string;
  saved: boolean;
  savedText: string;
  noneText: string;
  newPlaceholder: string;
  otherPlaceholder: string;
  saveText: string;
  replaceText: string;
  removeText: string;
  testText?: string;
  busy: boolean;
  maxLength?: number;
  onSave(key: string): Promise<boolean> | boolean | void;
  onRemove(): void;
  onTest?(key: string): void;
  onTyping?(): void;
}) {
  const [value, setValue] = useState('');
  const hintId = useId();
  const typed = value.trim();
  const save = async () => {
    if (!typed) return;
    if ((await onSave(typed)) !== false) setValue('');
  };
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id} className="text-[0.8125rem]">
        {label}
      </Label>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          id={id}
          type="password"
          autoComplete="new-password"
          spellCheck={false}
          maxLength={maxLength + 88}
          value={value}
          aria-describedby={hintId}
          placeholder={saved ? otherPlaceholder : newPlaceholder}
          onChange={(e) => {
            setValue(e.target.value);
            onTyping?.();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void save();
          }}
          className="max-w-sm min-w-56 flex-1 font-mono text-xs placeholder:font-sans"
        />
        <Button size="sm" disabled={busy || !typed} onClick={() => void save()}>
          {saved ? replaceText : saveText}
        </Button>
        {onTest && testText && (
          <Button size="sm" variant="outline" disabled={busy || (!saved && !typed)} onClick={() => onTest(typed)}>
            {testText}
          </Button>
        )}
        {saved && (
          <Button size="sm" variant="ghost" className="text-muted-foreground hover:text-loss" disabled={busy} onClick={onRemove}>
            {removeText}
          </Button>
        )}
      </div>
      <p id={hintId} className={cn('text-xs', saved ? 'text-gain' : 'text-muted-foreground')}>
        {saved ? savedText : noneText}
      </p>
    </div>
  );
}

/** A link that leaves the app: opened in the browser through the bridge, only on click. */
export function ExternalLink({ url, children, className }: { url: string; children: ReactNode; className?: string }) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      title={`${url} · ${t('settings.help.opensBrowser')}`}
      onClick={() => void bridge.files.openExternal(url)}
      className={cn('inline-flex items-center gap-1 rounded-sm text-primary underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none', className)}
    >
      {children}
      <ArrowUpRightIcon className="size-3" />
    </button>
  );
}
