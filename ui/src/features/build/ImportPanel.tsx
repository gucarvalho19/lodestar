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
import { formatNumber } from '@/lib/format';
import { useSelectedBuild } from '@/lib/selection';
import { cn } from '@/lib/utils';
import { useElapsed } from './hooks';
import { setImportReport } from './import-report';
import { ToolErrorState } from './shared';
import type { ImportResult } from './types';

// The limits of the backend (engine/planner-file.cjs, tools/build-tools.cjs) and of the bridge, which takes up to
// 2,000,000 characters of arguments in one call (copilot-ipc.cjs): refused here, with a sentence, before anything is
// sent. The text of the files goes inside JSON, where quotes and line breaks take two characters.
const MAX_TEXT_FILE = 1_500_000;
const MAX_ZIP = 1024 * 1024;
const MAX_PLANNER_TOTAL = 900_000;
const MAX_PLANNER_FILES = 40;
const isLink = (s: string) => /^https?:\/\//i.test(s.trim());

/** Files picked for the import: a .zip (sent as bytes, never shown as text) or Build Planner files (.build). */
type Picked = { kind: 'zip'; name: string; bytes: number; base64: string } | { kind: 'planner'; files: { name: string; text: string }[]; bytes: number };
type ImportArgs = { input?: string; name?: string; files?: { name: string; text: string }[]; zip_base64?: string; file_name?: string };

function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let out = '';
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(out);
}

const startsLikeZip = (buf: ArrayBuffer) => {
  const b = new Uint8Array(buf.slice(0, 4));
  return b[0] === 0x50 && b[1] === 0x4b && (b[2] === 0x03 || b[2] === 0x05) && (b[3] === 0x04 || b[3] === 0x06);
};

/** Control characters at the start of a file read as text: it is not text. */
function looksBinary(text: string): boolean {
  for (let i = 0; i < Math.min(text.length, 4000); i++) {
    const c = text.charCodeAt(i);
    if (c < 9 || (c > 13 && c < 32)) return true;
  }
  return false;
}

/**
 * Import a build (`import_build`): a PoB2 code, PoB2 XML (pasted or from a .xml file), a build link, or the game's own
 * Build Planner file (.build, pasted or picked; several of them, or a .zip of them, become one build with a revision
 * per stage: D39). An archive is read as bytes and sent to the backend, which opens it in memory; its content never
 * goes into the text box. The backend has no progress events: while it works the panel says what it is doing and for
 * how long. A failure shows the backend's code and reason as a sentence of the screen (engine-text.ts).
 */
export function ImportPanel({ onClose, className }: { onClose?: () => void; className?: string }) {
  const { t, locale } = useI18n();
  const ids = useId();
  const [input, setInput] = useState('');
  const [name, setName] = useState('');
  const [picked, setPicked] = useState<Picked | null>(null);
  const [fileError, setFileError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const client = useQueryClient();
  const { select } = useSelectedBuild();
  const run = useMutation({
    mutationFn: (args: ImportArgs) => callTool<ImportResult>('import_build', args),
    onSuccess: async (res) => {
      // The active build changed: every cached number may be another build's now.
      await client.invalidateQueries({ queryKey: ['tool'] });
      select(res.build.id);
      // A Build Planner import says what went in and what did not: the report stays on the overview.
      setImportReport(res);
      const key = res.planner ? (res.planner.stages.length > 1 ? 'build.import.donePlannerStages' : 'build.import.donePlanner') : res.import_outcome === 'updated' ? 'cp.importedUpdated' : res.import_outcome === 'unchanged' ? 'cp.importedSame' : 'cp.importedNew';
      toast.success(res.build.name, { description: t(key, { n: res.planner?.stages.length ?? 0 }) });
      setInput('');
      setName('');
      setPicked(null);
    },
  });
  const elapsed = useElapsed(run.isPending);

  useEffect(() => {
    textRef.current?.focus();
  }, []);

  const pick = async (list: FileList | null) => {
    setFileError('');
    const files = Array.from(list ?? []);
    if (fileRef.current) fileRef.current.value = '';
    const first = files[0];
    if (!first) return;
    run.reset();
    try {
      const zipByName = files.find((f) => /\.zip$/i.test(f.name));
      if (zipByName || (files.length === 1 && first.size >= 4 && startsLikeZip(await first.slice(0, 4).arrayBuffer()))) {
        const zip = zipByName ?? first;
        if (files.length > 1) return setFileError(t('build.import.fileOneZip'));
        if (zip.size > MAX_ZIP) return setFileError(t('build.import.fileTooBig', { file: zip.name, max: formatNumber(locale, MAX_ZIP / 1024 / 1024) }));
        setPicked({ kind: 'zip', name: zip.name, bytes: zip.size, base64: toBase64(await zip.arrayBuffer()) });
        return;
      }
      const planner = files.filter((f) => /\.(build|json)$/i.test(f.name));
      if (planner.length) {
        if (planner.length !== files.length) return setFileError(t('build.import.fileMixed'));
        if (planner.length > MAX_PLANNER_FILES) return setFileError(t('build.import.fileTooMany', { max: MAX_PLANNER_FILES }));
        const bytes = planner.reduce((sum, f) => sum + f.size, 0);
        if (bytes > MAX_PLANNER_TOTAL) return setFileError(t('build.import.filesTooBig', { max: formatNumber(locale, MAX_PLANNER_TOTAL / 1000) }));
        const read = await Promise.all(planner.map(async (f) => ({ name: f.name, text: await f.text() })));
        setPicked({ kind: 'planner', files: read, bytes });
        return;
      }
      // A PoB2 code or XML in a text file goes to the text box, as pasted.
      if (files.length > 1) return setFileError(t('build.import.fileOneText'));
      if (first.size > MAX_TEXT_FILE) return setFileError(t('build.import.fileTooBig', { file: first.name, max: formatNumber(locale, MAX_TEXT_FILE / 1024 / 1024, 1) }));
      const text = await first.text();
      // Bytes that are not text (an archive or an image under another name) never go into the text box.
      if (looksBinary(text)) return setFileError(t('build.import.fileNotText', { file: first.name }));
      setPicked(null);
      setInput(text);
    } catch {
      setFileError(t('build.import.fileUnreadable'));
    }
  };

  const trimmed = input.trim();
  const ready = !!picked || !!trimmed;
  const submit = () => {
    if (!ready || run.isPending) return;
    run.reset();
    const named = name.trim() ? { name: name.trim() } : {};
    if (picked?.kind === 'zip') run.mutate({ zip_base64: picked.base64, file_name: picked.name, ...named });
    else if (picked) run.mutate({ files: picked.files, ...named });
    else run.mutate({ input: trimmed, ...named });
  };

  const progress = picked ? 'build.import.progressPlanner' : isLink(trimmed) ? 'build.import.progressLink' : 'build.import.progressCode';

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

      {picked ? (
        <div className="flex items-start gap-3 rounded-lg border border-primary/30 bg-signal-soft px-3 py-2 text-[0.8125rem]">
          <FileUpIcon className="mt-0.5 size-4 shrink-0 text-primary" />
          <div className="min-w-0 flex-1">
            <p className="font-medium">
              {picked.kind === 'zip' ? t('build.import.pickedZip', { file: picked.name }) : picked.files.length > 1 ? t('build.import.pickedFiles', { n: picked.files.length }) : t('build.import.pickedFile', { file: picked.files[0]?.name ?? '' })}
            </p>
            {picked.kind === 'planner' && picked.files.length > 1 && <p className="truncate text-xs text-muted-foreground">{picked.files.map((f) => f.name).join(' · ')}</p>}
            <p className="text-xs text-muted-foreground">
              {t(picked.kind === 'zip' || picked.files.length > 1 ? 'build.import.pickedStagesHint' : 'build.import.pickedHint')} · {formatNumber(locale, Math.max(1, Math.round(picked.bytes / 1024)))} kB
            </p>
          </div>
          <Button size="icon-sm" variant="ghost" aria-label={t('build.import.pickedRemove')} disabled={run.isPending} onClick={() => setPicked(null)}>
            <XIcon />
          </Button>
        </div>
      ) : (
        <>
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
        </>
      )}

      <div className="flex flex-wrap items-end gap-2">
        <div className="flex min-w-48 flex-1 flex-col gap-1">
          <Label htmlFor={`${ids}-name`} className="text-xs text-muted-foreground">
            {t('build.import.name')}
          </Label>
          <Input
            id={`${ids}-name`}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) submit();
            }}
            maxLength={120}
            disabled={run.isPending}
            className="h-8"
          />
        </div>
        <input ref={fileRef} type="file" multiple accept=".build,.zip,.xml,.txt,.json" className="sr-only" tabIndex={-1} aria-hidden onChange={(e) => void pick(e.target.files)} />
        <Button variant="outline" disabled={run.isPending} onClick={() => fileRef.current?.click()}>
          <FileUpIcon /> {t('build.import.file')}
        </Button>
        <Button disabled={!ready || run.isPending} onClick={submit}>
          {run.isPending ? <LoaderCircleIcon className="animate-spin motion-reduce:animate-none" /> : !picked && isLink(trimmed) ? <LinkIcon /> : null}
          {t('cp.import')}
        </Button>
      </div>

      {fileError && (
        <p role="alert" className="text-xs text-loss">
          {fileError}
        </p>
      )}

      {run.isPending && (
        <output className="flex items-center gap-2 rounded-lg border border-primary/30 bg-signal-soft px-3 py-2 text-[0.8125rem]">
          <span className="flex-1">{t(progress)}</span>
          <span className="text-xs text-muted-foreground tabular-nums">{t('build.import.elapsed', { s: elapsed })}</span>
        </output>
      )}
      {run.isError && <ToolErrorState error={run.error} />}
    </section>
  );
}
