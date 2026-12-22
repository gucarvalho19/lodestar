import { useEffect, useId, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { FileUpIcon, LinkIcon, LoaderCircleIcon, XIcon } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useI18n } from '@/i18n/i18n';
import { callTool } from '@/lib/bridge';
import { useSelectedBuild } from '@/lib/selection';
import { cn } from '@/lib/utils';
import { useElapsed } from './hooks';
import { ToolErrorState } from './shared';
import type { ImportResult } from './types';

const MAX_FILE = 1_500_000;
const isLink = (s: string) => /^https?:\/\//i.test(s.trim());

/**
 * Import a build (`import_build`): a PoB2 code, PoB2 XML (pasted or from a .xml file) or a build link. The backend
 * has no progress events: while it works the panel says what it is doing (download, PoB2 calculation) and for how
 * long. Failures show the backend's code in words and its own message (the site importer's message is already in
 * the player's language).
 */
export function ImportPanel({ onClose, className }: { onClose?: () => void; className?: string }) {
  const { t } = useI18n();
  const ids = useId();
  const [input, setInput] = useState('');
  const [name, setName] = useState('');
  const [fileError, setFileError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const client = useQueryClient();
  const { select } = useSelectedBuild();
  const run = useMutation({
    mutationFn: (args: { input: string; name?: string }) => callTool<ImportResult>('import_build', args),
    onSuccess: async (res) => {
      // The active build changed: every cached number may be another build's now.
      await client.invalidateQueries({ queryKey: ['tool'] });
      select(res.build.id);
      const key = res.import_outcome === 'updated' ? 'cp.importedUpdated' : res.import_outcome === 'unchanged' ? 'cp.importedSame' : 'cp.importedNew';
      toast.success(res.build.name, { description: t(key) });
      setInput('');
      setName('');
    },
  });
  const elapsed = useElapsed(run.isPending);

  useEffect(() => {
    textRef.current?.focus();
  }, []);

  const pick = async (files: FileList | null) => {
    setFileError('');
    const f = files?.[0];
    if (!f) return;
    if (f.size > MAX_FILE) {
      setFileError(t('cp.INVALID'));
      return;
    }
    setInput(await f.text());
    if (fileRef.current) fileRef.current.value = '';
  };

  const trimmed = input.trim();
  const submit = () => {
    if (!trimmed || run.isPending) return;
    run.reset();
    run.mutate({ input: trimmed, ...(name.trim() ? { name: name.trim() } : {}) });
  };

  return (
    <section aria-labelledby={`${ids}-title`} className={cn('flex flex-col gap-3 rounded-xl border bg-card p-4', className)}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 id={`${ids}-title`} className="font-medium">
            {t('build.import.title')}
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">{t('build.import.hint')}</p>
        </div>
        {onClose && (
          <Button size="icon-sm" variant="ghost" aria-label={t('build.import.close')} onClick={onClose}>
            <XIcon />
          </Button>
        )}
      </div>

      <Label htmlFor={`${ids}-input`} className="sr-only">
        {t('cp.code')}
      </Label>
      <Textarea
        id={`${ids}-input`}
        ref={textRef}
        value={input}
        onChange={(e) => setInput(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) submit();
        }}
        placeholder={t('cp.code')}
        disabled={run.isPending}
        spellCheck={false}
        className="max-h-48 min-h-24 font-mono text-xs"
      />

      <div className="flex flex-wrap items-end gap-2">
        <div className="flex min-w-48 flex-1 flex-col gap-1">
          <Label htmlFor={`${ids}-name`} className="text-xs text-muted-foreground">
            {t('build.import.name')}
          </Label>
          <Input id={`${ids}-name`} value={name} onChange={(e) => setName(e.target.value)} maxLength={120} disabled={run.isPending} className="h-8" />
        </div>
        <input ref={fileRef} type="file" accept=".xml,.txt" className="sr-only" tabIndex={-1} aria-hidden onChange={(e) => void pick(e.target.files)} />
        <Button variant="outline" disabled={run.isPending} onClick={() => fileRef.current?.click()}>
          <FileUpIcon /> {t('build.import.file')}
        </Button>
        <Button disabled={!trimmed || run.isPending} onClick={submit}>
          {run.isPending ? <LoaderCircleIcon className="animate-spin motion-reduce:animate-none" /> : isLink(trimmed) ? <LinkIcon /> : null}
          {t('cp.import')}
        </Button>
      </div>

      {fileError && <p className="text-xs text-loss">{fileError}</p>}

      {run.isPending && (
        <output className="flex items-center gap-2 rounded-lg border border-primary/30 bg-signal-soft px-3 py-2 text-[0.8125rem]">
          <span className="flex-1">{t(isLink(trimmed) ? 'build.import.progressLink' : 'build.import.progressCode')}</span>
          <span className="text-xs text-muted-foreground tabular-nums">{t('build.import.elapsed', { s: elapsed })}</span>
        </output>
      )}
      {run.isError && <ToolErrorState error={run.error} />}
    </section>
  );
}
