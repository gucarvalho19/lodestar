import { useEffect } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Config, NotesChange, NotesResult, NoteTarget, Provider, Status } from '@ipc/copilot';
import type { T } from '@/i18n/i18n';
import { copilot, ToolError } from '@/lib/bridge';

export const PROVIDERS: Exclude<Provider, ''>[] = ['claude-code', 'anthropic', 'openai-compatible'];

export const STATUS_KEY = ['copilot', 'status'] as const;

/**
 * `copilot.status(true)`: the same cache entry the shell reads (lib/status.ts), asked with the provider probe so the
 * settings show which provider is ready. Refetched each time the settings open.
 */
export function useSettingsStatus() {
  return useQuery({ queryKey: STATUS_KEY, queryFn: () => copilot().status(true), refetchOnMount: 'always' });
}

/** Runs a bridge call that answers a new Status and puts it in the cache, so every screen sees the change. */
export function useStatusAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (run: () => Promise<Status>) => run(),
    onSuccess: (s) => qc.setQueryData(STATUS_KEY, s),
  });
}

/** A check of the knowledge base ended in the main process (also the background ones): read the status again. */
export function useFreshnessSync() {
  const qc = useQueryClient();
  useEffect(() => copilot().freshness?.listen(() => void qc.invalidateQueries({ queryKey: STATUS_KEY })), [qc]);
}

/** Saves the config with only `patch` changed; the rest is what the backend has now. */
export async function saveConfig(qc: ReturnType<typeof useQueryClient>, patch: Partial<Config>, key?: string | null) {
  const current = qc.getQueryData<Status>(STATUS_KEY) ?? (await copilot().status());
  return copilot().save({ ...current.config, ...patch }, key);
}

/** The text of `key` when the dictionary has it, else null (for codes the screen may not know). */
export function known(t: T, key: string, params?: Record<string, string | number>): string | null {
  const text = t(key, params);
  return text === key ? null : text;
}

/** A provider or backend failure code in the player's language (`cp.err.<code>`), else the code itself. */
export function providerReason(t: T, code: string | undefined, fallback?: string): string {
  if (!code) return fallback ?? '';
  return known(t, `cp.err.${code}`, { limit: '', seconds: '', provider: '' }) ?? fallback ?? code;
}

export function normalize(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}


/** Characters of a note as the backend counts them: whitespace runs and control characters become one space. */
export function noteLength(text: string): number {
  return [...text.replace(/[\s\p{Cc}]+/gu, ' ').trim()].length;
}

/** A notes answer, or a ToolError with the backend's code (NOTE_TOO_LONG, NOTES_FULL, NOT_FOUND, …). */
export function unwrapNotes<R>(tool: string, result: NotesResult<R>): { ok: true } & R {
  if (!result.ok) throw new ToolError(tool, result.code, result.error);
  return result;
}

/** The call that undoes one change: an add is removed; an update or remove is put back as it was. */
export function undoChange(change: NotesChange) {
  const api = copilot().notes;
  const target: NoteTarget = change.build_id ? { scope: 'build', build: change.build_id } : { scope: 'player' };
  if (change.action === 'add' && change.note) return api.remove({ ...target, id: change.note.id });
  if (change.previous) return api.restore({ ...target, note: change.previous });
  return Promise.resolve({ ok: false as const, code: 'NOT_FOUND', error: 'Nothing to undo.' });
}

export const NOTES_KEY = ['copilot', 'notes'] as const;

/** Settings sections; `?s=` picks one. `copilot` and `interface`/`version` are the ids the app already links to. */
export const SECTIONS = ['copilot', 'pob', 'sources', 'jev', 'interface', 'version'] as const;
export type SectionId = (typeof SECTIONS)[number];

/** First use: no provider and no PoB2 folder. The settings then point at the first-steps guide (features/onboarding). */
export function isFirstRun(s: Status | undefined): boolean {
  return !!s && !s.config.provider && !s.pob?.path && !s.config.pobPath;
}

export const UPDATE_KEY = ['update', 'status'] as const;

/** The screen's sentence for why the official forum is paused or failed (D37); a Firecrawl code falls back to its own text. */
export const forumReason = (t: T, code: string | null | undefined) =>
  code ? (known(t, `settings.forum.reason.${code}`) ?? known(t, `cp.fc.err.${code}`) ?? t('cp.fc.err.other', { code })) : '';
