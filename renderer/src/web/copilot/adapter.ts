import type { Args, CopilotApi, Turn } from '../../../../ipc/copilot';
type Stats = Record<string, number>;
type Row = { id: string; name: string };
function object(value: unknown): Args {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('INVALID');
  return value as Args;
}
function numbers(value: unknown): Stats {
  return Object.fromEntries(
    Object.entries(object(value ?? {})).filter(([, n]) => Number.isFinite(n)),
  ) as Stats;
}
function strings(value: unknown) {
  return Array.isArray(value) ? value.filter((s): s is string => typeof s === 'string') : [];
}
function str(s: unknown) {
  return typeof s === 'string' ? s : '';
}
export function adapt(value: unknown) {
  const d = object(value),
    stats = numbers(d['stats']),
    before = numbers(d['before']),
    after = numbers(d['after']),
    caps = numbers(d['caps']),
    req = numbers(d['requirements']);
  const rows: Row[] = Array.isArray(d['rows'])
    ? d['rows'].filter((r) => r && str(r.id) && str(r.name))
    : [];
  const stamp = str(d['as_of']);
  return {
    source: str(d['source']) || '—',
    at: Number.isFinite(Date.parse(stamp)) ? stamp : '',
    rows,
    active: str(d['active']),
    id: str(d['id']),
    code: str(d['code']),
    revision: d['revision'],
    metrics: Object.entries(stats).map(([key, n]) => ({
      key,
      n,
      cap: caps[key] ?? null,
      extra: n - caps[key],
      required: req[key] ?? null,
    })),
    changes: Object.keys(before)
      .filter((k) => Object.hasOwn(after, k))
      .map((key) => ({
        key,
        before: before[key],
        after: after[key],
        delta: after[key] - before[key],
      })),
    warnings: strings(d['warnings']),
    skills: strings(d['skills']),
    items: strings(d['items']),
    lines: strings(d['lines']),
    verdict: str(d['verdict']),
  };
}
export type Block = ReturnType<typeof adapt>;
export async function tool(api: CopilotApi, name: string, args: Args = {}) {
  const reply = await api.call(name, args);
  if (!reply.ok) throw Error(reply.error);
  return adapt(reply.data);
}
export function answer(turn: Turn) {
  let text = '';
  for (const e of turn.events) {
    if (e.type === 'text_delta') text += e.text;
    if (e.type === 'done' && typeof e.message === 'string' && e.message) text = e.message;
    if (e.type === 'error') text += ' ' + e.message;
  }
  return text;
}
