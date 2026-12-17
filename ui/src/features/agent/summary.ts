// The words of the chat, written in the player's language from the codes and fields the backend sends (`info`,
// `code`, `details`; docs/copiloto/integracao-ui.md §4.1). Ported from renderer/src/web/copilot/adapter.ts
// (`resultSummary`, `savedSummary`, `errorText`, `counted`, `when`). The backend's pt-BR lines are only a fallback.
import type { ErrorDetails, EventData, ToolResultInfo } from '@ipc/copilot';
import type { T } from '@/i18n/i18n';

export type ToolResult = Extract<EventData, { type: 'tool_result' }>;
export type ToolCall = Extract<EventData, { type: 'tool_call' | 'confirm_request' }>;
export type TurnError = Extract<EventData, { type: 'error' }>;

/** `t` that answers '' for a key it does not know, so the caller can fall back. */
function known(t: T, key: string, params?: Record<string, string | number>): string {
  const text = t(key, params);
  return text === key ? '' : text;
}

/** A tool's name for people: this folder's label, then the Angular one (`cp.<name>`), then the name spaced out. */
export function toolLabel(t: T, name: string): string {
  return known(t, `agent.tool.${name}`) || known(t, `cp.${name}`) || name.replaceAll('_', ' ');
}

/** One thing or several: `<key>One` for exactly 1, `<key>` with {n} for the rest. */
export function counted(t: T, locale: string, key: string, n: number): string {
  return n === 1 ? t(`${key}One`) : t(key, { n: n.toLocaleString(locale) });
}

/** A date and time in the player's language; a date without time stays a date; unreadable text comes back as it is. */
export function when(value: string | undefined, locale: string, options?: Intl.DateTimeFormatOptions): string {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return value;
  if (options) return date.toLocaleString(locale, options);
  return /^\d{4}-\d\d-\d\d$/.test(value)
    ? date.toLocaleDateString(locale, { timeZone: 'UTC' })
    : date.toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' });
}

/** The name of a result's source: the screen's own name for a fixed id, else the backend's text. */
export function sourceName(t: T, info: ToolResultInfo | undefined): string {
  if (!info) return '';
  return (info.source_id && known(t, `cp.src.${info.source_id}`)) || info.source || '';
}

/** Only https links leave the app (the main process opens https only, in the system browser). */
export function externalUrl(value: unknown): string {
  if (typeof value !== 'string' || !/^https:\/\//i.test(value) || /[\s\\]/.test(value)) return '';
  try {
    const u = new URL(value);
    return u.username || u.password ? '' : u.href;
  } catch {
    return '';
  }
}

/**
 * The short line of a tool result. A failure: the refusal, the unknown tool, the invalid args, else `code: detail`.
 * A success: the tool's own sentence, the count, or the first field names. Source and date are shown apart.
 */
export function resultSummary(t: T, locale: string, e: ToolResult): string {
  const info = e.info;
  if (!info) return savedSummary(t, locale, e);
  if (!e.ok) {
    const detail = info.detail || '';
    if (e.code === 'DENIED_BY_USER') return t('cp.denied');
    if (e.code === 'UNKNOWN_TOOL') return t('cp.unknownTool', { name: detail });
    if (e.code === 'INVALID_ARGS') return t('cp.invalidArgs', { detail });
    return known(t, `cp.toolErr.${e.code}`) || detail || e.code || '';
  }
  if (info.kind === 'text') return summarySentence(t, info) || info.text || '';
  if (info.kind === 'list') return counted(t, locale, 'cp.sumItems', info.count ?? 0);
  if (info.kind === 'empty') return t('agent.result.empty');
  return info.keys?.length ? info.keys.join(', ') : '';
}

function summarySentence(t: T, info: ToolResultInfo): string {
  if (!info.text_id) return '';
  const v = info.values ?? {};
  const where =
    v['scope'] === 'player' ? t('cp.sum.wherePlayer') : v['scope'] === 'build' ? t('cp.sum.whereBuild', { build: v['build'] ?? '' }).trim() : '';
  return known(t, `cp.sum.${info.text_id}`, { ...v, where });
}

/** Conversations saved before `info` existed: the backend's pt-BR line with its fixed parts translated. */
function savedSummary(t: T, locale: string, e: ToolResult): string {
  const s = e.summary || '';
  if (!e.ok) {
    if (e.code === 'DENIED_BY_USER' || s === 'recusado pelo jogador') return t('cp.denied');
    const unknown = /^ferramenta desconhecida: (.*)$/s.exec(s);
    if (unknown) return t('cp.unknownTool', { name: unknown[1] ?? '' });
    const invalid = /^argumentos inválidos: (.*)$/s.exec(s);
    return invalid ? t('cp.invalidArgs', { detail: invalid[1] ?? '' }) : s;
  }
  const poe2db = e.name === 'get_poe2db_page' || e.name === 'search_poe2db';
  return s
    .split(' · ')
    .map((part) => {
      const items = /^(\d+) itens$/.exec(part);
      if (items) return counted(t, locale, 'cp.sumItems', Number(items[1]));
      const source = /^fonte: (.+)$/.exec(part);
      if (source) return t('cp.sumSource', { source: (poe2db && known(t, 'cp.src.poe2db')) || source[1] || '' });
      const asOf = /^de (\d{4}-\d\d-\d\d\S*)$/.exec(part);
      if (asOf) return t(poe2db ? 'cp.sumPageCopy' : 'cp.sumAsOf', { date: when(asOf[1], locale) });
      return part;
    })
    .join(' · ');
}

/**
 * A turn error in the player's language: `cp.err.<code>.<reason>`, `cp.err.<reason>`, `cp.err.<code>`, then
 * "Detalhe: …" with the provider's words. A code without a sentence here shows the backend's pt-BR message.
 */
export function errorText(t: T, e: { code?: string; message?: string; details?: ErrorDetails }): string {
  const d = e.details;
  if (!e.code) return e.message || '';
  // Saved before `details` existed: the pt-BR message holds the detail, so it is the better text.
  if (!d) return e.message || known(t, `cp.err.${e.code}`) || e.code;
  const params = { limit: d.limit ?? '', seconds: d.seconds ?? '', provider: d.provider ?? '' };
  const text =
    (d.reason && (known(t, `cp.err.${e.code}.${d.reason}`, params) || known(t, `cp.err.${d.reason}`, params))) ||
    known(t, `cp.err.${e.code}`, params);
  if (!text) return e.message || e.code;
  return d.detail ? `${text} ${t('cp.err.detail', { detail: d.detail })}` : text;
}

/** Provider readiness codes (`reasonCode`) share the turn error sentences. */
export function providerReason(t: T, code: string | undefined): string {
  if (!code) return t('cp.err.PROVIDER_NOT_READY');
  // The simulated backend says NO_KEY where the real one says NO_API_KEY.
  const id = code === 'NO_KEY' ? 'NO_API_KEY' : code;
  return known(t, `cp.err.${id}`) || t('cp.err.PROVIDER_NOT_READY');
}

/** Args as short lines for a confirmation: scalars as they are, objects as compact JSON. */
export function argLines(args: Record<string, unknown>): { key: string; value: string; block: boolean }[] {
  return Object.entries(args)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([key, v]) => {
      if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return { key, value: String(v), block: false };
      return { key, value: JSON.stringify(v, null, 2), block: true };
    });
}
