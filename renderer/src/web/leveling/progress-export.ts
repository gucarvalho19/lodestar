// Pure helpers (no Angular) so the test script can load them straight from Node.
export type Translate = (key: string, params?: Record<string, string | number>) => string;

export interface ExportAct {
  act: number;
  label: string;
  done: number;
  total: number;
  secs: number;
  rec: number;
  time: string;
  recTime: string;
  diff: string;
}

export interface ExportBonus {
  act: number;
  title: string;
  where: string;
  done: boolean;
}

export interface CampaignExport {
  exportedAt: string;
  character: string;
  className: string;
  level: number | null;
  area: string;
  finished: boolean;
  totalSecs: number;
  totalTime: string;
  deaths: number;
  stepsDone: number;
  stepsTotal: number;
  acts: ExportAct[];
  bonuses: ExportBonus[];
}

const cell = (v: string | number): string => String(v).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim() || '—';
const pct = (done: number, total: number): string => (total > 0 ? `${Math.round((done / total) * 100)}%` : '0%');
const progress = (done: number, total: number): string => `${done}/${total} (${pct(done, total)})`;
const row = (...cols: (string | number)[]): string => `| ${cols.map(cell).join(' | ')} |`;

export function campaignMarkdown(d: CampaignExport, t: Translate): string {
  const info = [
    row(t('timer.md.character'), d.className ? `${d.character || '—'} (${d.className})` : d.character),
    ...(d.level != null ? [row(t('timer.md.level'), d.level)] : []),
    row(t('timer.md.area'), d.area),
    row(t('camp.col.progress'), progress(d.stepsDone, d.stepsTotal)),
    row(t('camp.totalTime'), d.totalTime),
    row(t('timer.md.deaths'), d.deaths),
    row(t('timer.md.status'), t(d.finished ? 'timer.finished' : 'timer.md.ongoing')),
  ];
  const acts = d.acts.map((a) => row(a.label, progress(a.done, a.total), a.time, a.recTime, a.diff));
  const done = d.bonuses.filter((b) => b.done).length;
  const bonuses = d.bonuses.map((b) => `- [${b.done ? 'x' : ' '}] ${b.title}${b.where ? ` (${b.where})` : ''}`);
  return [
    `# ${t('timer.md.title')}`,
    '',
    row(t('timer.md.field'), t('timer.md.value')),
    '| --- | --- |',
    ...info,
    '',
    `## ${t('timer.md.acts')}`,
    '',
    row(t('camp.col.act'), t('camp.col.progress'), t('camp.col.current'), t('camp.col.record'), t('camp.col.diff')),
    '| --- | --- | --- | --- | --- |',
    ...acts,
    '',
    `## ${t('timer.md.bonuses', { done, total: d.bonuses.length })}`,
    '',
    ...(bonuses.length ? bonuses : [`_${t('timer.md.noBonuses')}_`]),
    '',
  ].join('\n');
}

// Machine-readable copy: numbers in seconds, no translated text besides names.
export function campaignJson(d: CampaignExport): string {
  return JSON.stringify(
    {
      version: 1,
      exportedAt: d.exportedAt,
      character: { name: d.character, className: d.className, level: d.level, area: d.area },
      run: { finished: d.finished, totalSeconds: d.totalSecs, deaths: d.deaths, stepsDone: d.stepsDone, stepsTotal: d.stepsTotal },
      acts: d.acts.map((a) => ({ act: a.act, done: a.done, total: a.total, seconds: a.secs, recordSeconds: a.rec || null })),
      bonuses: d.bonuses.map((b) => ({ act: b.act, title: b.title, where: b.where, done: b.done })),
    },
    null,
    2,
  );
}

export function campaignJsonName(character: string, iso: string): string {
  const who = character.replace(/[^\p{L}\p{N}_-]+/gu, '').slice(0, 40) || 'run';
  return `campanha-${who}-${iso.slice(0, 10)}.json`;
}
