import type { ReactNode } from 'react';
import { AlertCircleIcon, RotateCwIcon } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { useI18n } from '@/i18n/i18n';
import { ToolError } from '@/lib/bridge';
import { cn } from '@/lib/utils';

/** The canvas of every area: a header with title, one line of context and actions, then the content. */
export function Page({
  title,
  sub,
  actions,
  children,
  className,
}: {
  title: ReactNode;
  sub?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className="flex h-full min-h-0 flex-col bg-canvas">
      <header className="flex shrink-0 items-end justify-between gap-4 border-b px-6 pt-5 pb-4">
        <div className="min-w-0">
          <h1 className="truncate text-lg font-semibold tracking-tight">{title}</h1>
          {sub && <p className="mt-0.5 max-w-prose text-[0.8125rem] text-muted-foreground">{sub}</p>}
        </div>
        {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
      </header>
      <ScrollArea className="min-h-0 flex-1">
        <div className={cn('px-6 py-5', className)}>{children}</div>
      </ScrollArea>
    </div>
  );
}

/** A section inside a page: small heading, optional aside, content. */
export function Section({ title, aside, children, className }: { title: ReactNode; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn('flex flex-col gap-3', className)}>
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-[0.8125rem] font-medium text-muted-foreground">{title}</h2>
        {aside && <div className="text-xs text-subtle-foreground">{aside}</div>}
      </div>
      {children}
    </section>
  );
}

/** A failed bridge call: the backend's code, and a way to try again. */
export function ErrorState({ error, onRetry, className }: { error: unknown; onRetry?: () => void; className?: string }) {
  const { t } = useI18n();
  const code = error instanceof ToolError ? error.code : null;
  const message = error instanceof Error ? error.message : String(error);
  return (
    <div role="alert" className={cn('flex items-start gap-3 rounded-lg border border-loss/30 bg-loss-soft p-3 text-sm', className)}>
      <AlertCircleIcon className="mt-0.5 size-4 shrink-0 text-loss" />
      <div className="min-w-0 flex-1">
        <p className="font-medium">{t('ui.error.title')}</p>
        <p className="mt-0.5 text-muted-foreground">
          {code && <code className="mr-1.5 font-mono text-xs">{code}</code>}
          {message}
        </p>
      </div>
      {onRetry && (
        <Button size="sm" variant="outline" onClick={onRetry}>
          <RotateCwIcon /> {t('ui.error.retry')}
        </Button>
      )}
    </div>
  );
}
