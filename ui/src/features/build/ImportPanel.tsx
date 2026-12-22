import { useEffect, useId, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { FileUpIcon, InfoIcon, LinkIcon, LoaderCircleIcon, XIcon } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { useI18n } from '@/i18n/i18n';
import { callTool } from '@/lib/bridge';
import { formatNumber } from '@/lib/format';
import { useSelectedBuild } from '@/lib/selection';
import type { BuildRole } from '@/lib/tool-types';
import { cn } from '@/lib/utils';
import { useElapsed, useRoles } from './hooks';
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
type ImportArgs = { input?: string; name?: string; files?: { name: string; text: string }[]; zip_base64?: string; file_name?: string; role?: BuildRole; update?: string };
/** What the player says the build is, before importing it: the guide they follow, their own character, or neither. */
export type ImportAs = BuildRole | 'other';
const ON = 'px-2.5 text-xs data-[state=on]:border-primary/40 data-[state=on]:bg-signal-soft data-[state=on]:text-foreground';
const POB_STEPS = ['build.import.pob.1', 'build.import.pob.2', 'build.import.pob.3', 'build.import.pob.4', 'build.import.pob.5'];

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
 *
 * The player says first what the build is (D40): the reference (the guide: the planner .zip brings every stage), their
 * own character (the steps to get the code out of Path of Building 2; the app does not read the GGG account), or
 * another build. A character that is already in the list is updated by default: the import becomes a new revision of
 * the same build (`update`), never over an existing one.
 */
export function ImportPanel({
  onClose,
  onImported,
  as,
  lockAs = false,
  className,
}: {
  onClose?: () => void;
  /** Called when the import is done, in place of selecting the build: the caller shows it and closes the panel. */
  onImported?: (result: ImportResult) => void;
  /** What the build is, when the caller already knows; else the first role still missing. */
  as?: ImportAs;
  /** The caller's step is about one role: the choice is not offered. */
  lockAs?: boolean;
  className?: string;
}) {
  const { t, locale } = useI18n();
  const ids = useId();
  const { reference, character } = useRoles();
  const [chosen, setChosen] = useState<ImportAs | null>(as ?? null);
  const kind: ImportAs = chosen ?? (!reference ? 'reference' : !character ? 'character' : 'other');
  // A character already in the list: the code updates it unless the player asks for a separate build.
  const [separate, setSeparate] = useState(false);
  const updating = kind === 'character' && !!character && !separate;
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
      // A Build Planner import says what went in and what did not: the report stays on the overview.
      setImportReport(res);
      const stages = res.planner?.stages.length ?? 0;
      const key = res.updated
        ? res.import_outcome === 'unchanged'
          ? 'build.import.done.unchanged'
          : 'build.import.done.updated'
        : res.planner
          ? stages > 1
            ? 'build.import.donePlannerStages'
            : 'build.import.donePlanner'
          : res.role
            ? `build.import.done.${res.role}`
            : res.import_outcome === 'updated'
              ? 'cp.importedUpdated'
              : res.import_outcome === 'unchanged'
                ? 'cp.importedSame'
                : 'cp.importedNew';
      const lines = [t(key, { n: stages, rev: res.updated?.revision ?? '' })];
      if (res.updated?.left_branch) lines.push(t('build.import.done.leftBranch', { branch: res.updated.left_branch }));
      if (res.role_taken_from) lines.push(t('build.role.taken', { name: res.role_taken_from.name }));
      toast.success(res.build.name, { description: lines.join(' ') });
      setInput('');
      setName('');
      setPicked(null);
      // One thing at a time: the caller shows the build and closes the panel (in one change of the address); alone, the
      // panel only selects the build it brought.
      if (onImported) onImported(res);
      else select(res.build.id);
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
  // An update takes a code, an XML or a link: the game planner file is a guide and always comes in as its own build.
  const blocked = updating && !!picked;
  const ready = (!!picked || !!trimmed) && !blocked;
  const submit = () => {
    if (!ready || run.isPending) return;
    run.reset();
    if (updating && character) return run.mutate({ input: trimmed, update: character.id });
    const extra = { ...(name.trim() ? { name: name.trim() } : {}), ...(kind === 'other' ? {} : { role: kind }) };
    if (picked?.kind === 'zip') run.mutate({ zip_base64: picked.base64, file_name: picked.name, ...extra });
    else if (picked) run.mutate({ files: picked.files, ...extra });
    else run.mutate({ input: trimmed, ...extra });
  };
  const placeholder = kind === 'reference' ? t('build.import.placeholder.reference') : kind === 'character' ? t('build.import.placeholder.character') : t('cp.code');
  const oneStage = kind === 'reference' && picked?.kind === 'planner' && picked.files.length === 1;

  const progress = picked ? 'build.import.progressPlanner' : isLink(trimmed) ? 'build.import.progressLink' : 'build.import.progressCode';

  return (
    <section aria-labelledby={`${ids}-title`} className={cn('flex flex-col gap-3 rounded-xl border bg-card p-4', className)}>
      <div className="flex items-start justify-between gap-3">
        <h2 id={`${ids}-title`} className="font-medium">
          {t(`build.import.title.${kind}`)}
        </h2>
        {onClose && (
          <Button size="icon-sm" variant="ghost" aria-label={t('build.import.close')} onClick={onClose}>
            <XIcon />
          </Button>
        )}
      </div>

      {!lockAs && (
        <ToggleGroup
          type="single"
          size="sm"
          variant="outline"
          value={kind}
          disabled={run.isPending}
          onValueChange={(v) => {
            if (!v) return;
            setChosen(v as ImportAs);
            run.reset();
          }}
          aria-label={t('build.import.as')}
          className="self-start"
        >
          {(['reference', 'character', 'other'] as const).map((k) => (
            <ToggleGroupItem key={k} value={k} className={ON}>
              {t(`build.import.as.${k}`)}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      )}

      {/* Why this import exists and what to bring, by role. */}
      {kind === 'reference' && (
        <>
          <p className="max-w-prose text-[0.8125rem] text-muted-foreground">{t('build.import.why.reference')}</p>
          {reference && <Hint>{t('build.import.replaces', { name: reference.name })}</Hint>}
        </>
      )}
      {kind === 'character' && (
        <>
          <p className="max-w-prose text-[0.8125rem] text-muted-foreground">{t('build.import.why.character')}</p>
          <div className="flex flex-col gap-1.5 rounded-lg border px-3 py-2.5">
            <h3 className="text-xs font-medium text-muted-foreground">{t('build.import.pob.title')}</h3>
            <ol className="flex flex-col gap-1 text-[0.8125rem]">
              {POB_STEPS.map((key, i) => (
                <li key={key} className="flex gap-2">
                  <span className="w-4 shrink-0 text-right text-subtle-foreground tabular-nums">{i + 1}.</span>
                  <span>{t(key)}</span>
                </li>
              ))}
            </ol>
            <p className="text-[0.6875rem] text-subtle-foreground">{t('build.import.pob.note')}</p>
          </div>
          {character && (
            <fieldset className="flex flex-col gap-1.5" disabled={run.isPending}>
              <legend className="mb-1.5 text-xs text-muted-foreground">{t('build.import.mode')}</legend>
              {[false, true].map((sep) => {
                const id = `${ids}-mode-${sep ? 'new' : 'update'}`;
                return (
                  <div key={id} className={cn('flex items-start gap-2 rounded-lg border px-3 py-2 text-[0.8125rem]', separate === sep && 'border-primary/50 bg-signal-soft')}>
                    <input type="radio" id={id} name={`${ids}-mode`} aria-describedby={`${id}-d`} className="mt-0.5 accent-primary" checked={separate === sep} onChange={() => setSeparate(sep)} />
                    <div>
                      <Label htmlFor={id} className="cursor-pointer text-[0.8125rem] font-medium">
                        {sep ? t('build.import.mode.new') : t('build.import.mode.update', { name: character.name })}
                      </Label>
                      <p id={`${id}-d`} className="text-xs text-muted-foreground">
                        {sep ? t('build.import.mode.new.d', { name: character.name }) : t('build.import.mode.update.d')}
                      </p>
                    </div>
                  </div>
                );
              })}
            </fieldset>
          )}
        </>
      )}
      {kind === 'other' && <p className="max-w-prose text-xs text-muted-foreground">{t('build.import.hint')}</p>}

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
            {placeholder}
          </Label>
          <Textarea
            id={`${ids}-input`}
            ref={textRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) submit();
            }}
            placeholder={placeholder}
            disabled={run.isPending}
            spellCheck={false}
            // A PoB2 code is one very long line: a field that sizes itself by its content would push the whole screen
            // (and the import button) past the right edge. Fixed size; the text wraps and scrolls inside.
            className="field-sizing-fixed h-28 font-mono text-xs break-all"
          />
        </>
      )}

      {oneStage && <Hint>{t('build.import.oneStage')}</Hint>}
      {blocked && <Hint>{t('build.import.updateNeedsCode')}</Hint>}

      <div className="flex flex-wrap items-end gap-2">
        {/* An update keeps the name the character already has. */}
        {updating ? (
          <span className="flex-1" />
        ) : (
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
        )}
        <input ref={fileRef} type="file" multiple accept=".build,.zip,.xml,.txt,.json" className="sr-only" tabIndex={-1} aria-hidden onChange={(e) => void pick(e.target.files)} />
        <Button variant="outline" disabled={run.isPending} onClick={() => fileRef.current?.click()}>
          <FileUpIcon /> {t('build.import.file')}
        </Button>
        <Button disabled={!ready || run.isPending} onClick={submit}>
          {run.isPending ? <LoaderCircleIcon className="animate-spin motion-reduce:animate-none" /> : !picked && isLink(trimmed) ? <LinkIcon /> : null}
          {updating ? t('build.import.submit.update') : t('cp.import')}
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

/** One line the player should read before importing: what the choice does to the builds already in the list. */
function Hint({ children }: { children: string }) {
  return (
    <p className="flex items-start gap-2 rounded-lg border px-3 py-2 text-[0.8125rem] text-muted-foreground">
      <InfoIcon className="mt-0.5 size-3.5 shrink-0 text-primary" />
      <span>{children}</span>
    </p>
  );
}
