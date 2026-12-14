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
    slot: str(d['slot']),
    slots: list(d['results']).map((r) => str(r['slot'])),
    rawComparison: d['results'] ? d : null,
    primary: str(d['primary']),
    active: str(d['active']),
    id: str(d['id']),
    code: str(d['code']),
    revision: d['revision'],
    metrics: Object.entries(stats).map(([key, n]) => ({
      key,
      n,
      cap: caps[key] ?? null,
      extra: numbers(d['surplus'])[key] ?? n - caps[key],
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
function obj(x: unknown): Args {
  return x && typeof x === 'object' && !Array.isArray(x) ? (x as Args) : {};
}
function list(x: unknown): Args[] {
  return Array.isArray(x) ? x.map(obj) : [];
}
async function raw(api: CopilotApi, name: string, args: Args) {
  const r = await api.call(name, args);
  if (!r.ok && name === 'simulate_item' && ['INVALID_ARGS', 'ITEM_PARSE_FAILED'].includes(r.code))
    throw Error('badItem');
  if (!r.ok) throw Error(r.code === 'NO_BUILD_LOADED' ? 'NO_BUILD' : r.error);
  return object(r.data);
}
export function overview(summary: Args, calc: Args, defenses: Args, validation: Args) {
  const stat = obj(calc['stats']),
    def = obj(defenses['defenses']),
    pool = obj(def['pools']),
    primary = obj(obj(stat['offense'])['primary']);
  const caps: Args = {},
    surplus: Args = {},
    res: Args = {};
  for (const [key, value] of Object.entries(obj(def['resistances']))) {
    const r = obj(value);
    caps[key] = r['cap'];
    res[key] = r['value'];
    if (typeof r['cap'] === 'number' && typeof r['total_uncapped'] === 'number')
      surplus[key] = r['total_uncapped'] - r['cap'];
  }
  const stats = {
    dps: primary['value'],
    ehp: def['ehp'],
    life: pool['life'],
    es: pool['energy_shield'],
    mana: pool['mana'],
    spirit: pool['spirit'],
    ...res,
    maxHit: obj(obj(def['max_hit'])['worst'])['value'],
    ...obj(stat['attributes']),
  };
  const skills = list(summary['skill_groups'])
    .filter((g) => g['enabled'])
    .map((g) =>
      [strings(g['skills']).join(' + '), strings(g['supports']).join(' / ')]
        .filter(Boolean)
        .join(' · '),
    )
    .filter(Boolean);
  const items = Object.entries(obj(summary['items']))
    .filter(([k]) => !/^Weapon .* (Swap|Set [0-9]+)$/.test(k))
    .map(([k, v]) => k + ' · ' + (obj(v)['name'] || obj(v)['base']));
  const warnings = [
    ...new Set([
      ...strings(summary['warnings']),
      ...strings(calc['warnings']),
      ...strings(defenses['warnings']),
      ...strings(validation['warnings']),
      ...list(validation['issues']).map((i) => str(i['message'])),
    ]),
  ];
  return adapt({
    ...summary,
    stats,
    caps,
    surplus,
    requirements: stat['requirements'],
    skills,
    items,
    warnings,
    primary: [summary['main_skill'], primary['field'], obj(calc['assumptions'])['context']]
      .filter(Boolean)
      .join(' · '),
  });
}
export function comparison(d: Args, selected?: string) {
  const slots = list(d['results']);
  const r = slots.find((v) => v['slot'] === (selected || d['recommended_slot'])) || slots[0] || d;
  const before: Args = {},
    after: Args = {};
  const aliases: Record<string, string> = {
    TotalEHP: 'ehp',
    Life: 'life',
    EnergyShield: 'es',
    Mana: 'mana',
    Spirit: 'spirit',
    FireResist: 'fire',
    ColdResist: 'cold',
    LightningResist: 'lightning',
    ChaosResist: 'chaos',
  };
  for (const x of [obj(r['primary']), ...list(r['deltas'])]) {
    const field = str(x['field']);
    if (!field) continue;
    const k =
      field === obj(r['primary'])['field'] ? 'dps' : aliases[field] || str(x['label']) || field;
    before[k] = x['before'];
    after[k] = x['after'];
  }
  for (const x of list(r['resists'])) {
    const key = str(x['key']).toLowerCase().replace('_res', '');
    if (key) {
      before[key] = x['cur'];
      after[key] = x['cand'];
    }
  }
  return adapt({
    ...d,
    before,
    after,
    slot: r['slot'],
    verdict: r['verdict'],
    warnings: [
      ...new Set(
        [...strings(d['warnings']), ...strings(r['warnings']), str(r['error'])].filter(Boolean),
      ),
    ],
  });
}
export async function tool(api: CopilotApi, name: string, args: Args = {}, mock = false) {
  if (mock) return adapt(await raw(api, name, args));
  const { buildId, item, a, b, id, budget, ...rest } = args;
  const ref = buildId ? { build: buildId } : {};
  if (name === 'get_build_summary') {
    const summary = await raw(api, name, ref);
    const revision = obj(summary['build'])['revision'];
    const snapshot = { ...ref, revision };
    const [stats, def, validation] = await Promise.all(
      ['calc_stats', 'get_defenses', 'validate_build'].map((n) => raw(api, n, snapshot)),
    );
    return overview(summary, stats, def, validation);
  }
  if (name === 'compare_builds')
    return comparison(
      await raw(api, name, { a: { ...ref, revision: a }, b: { ...ref, revision: b } }),
    );
  if (name === 'simulate_item')
    return comparison(await raw(api, name, { ...ref, item_text: item }));
  if (name === 'get_market_prices') {
    const d = await raw(api, 'convert_currency', {
      amount: budget,
      from: 'Exalted Orb',
      to: 'Divine Orb',
    });
    return adapt({
      ...d,
      lines: [
        d['league'] + ' · ' + d['confidence'],
        budget + ' Exalted Orb ≈ ' + d['result'] + ' Divine Orb',
        str(d['note']),
      ].filter(Boolean),
    });
  }
  const d = await raw(
    api,
    name,
    name === 'list_builds' || name === 'import_build'
      ? rest
      : { ...ref, ...rest, ...(id ? { revision: id } : {}) },
  );
  if (name === 'list_builds') return adapt({ ...d, rows: d['builds'] });
  if (name === 'list_revisions')
    return adapt({
      ...d,
      rows: list(d['revisions']).map((r) => ({
        id: r['id'],
        name: [r['id'], r['label'] || r['reason']].join(' · '),
      })),
    });
  if (name === 'diagnose_build')
    return adapt({
      ...d,
      verdict: name,
      lines: list(d['problems']).map((p) =>
        [p['severity'], p['basis'], p['title'], p['suggestion']].join(' · '),
      ),
    });
  if (name === 'export_build_planner')
    return adapt({
      ...d,
      verdict: name,
      code: d['content'],
      lines: [d['file_name'], ...strings(d['limitations'])],
    });
  if (['optimize_supports', 'suggest_passives', 'rank_upgrade_candidates'].includes(name)) {
    const entries = list(d['ranking'] || d['steps']);
    const lines = entries.map((e) =>
      [
        e['name'] || obj(e['target'])['name'] || obj(e['item'])['name'] || e['label'],
        e['best_slot'],
        e['replaces'],
        ...['damage', 'defense']
          .map((k) => obj(e[k]))
          .filter((x) => typeof x['pct'] === 'number')
          .map((x) => x['field'] + ' ' + x['pct'] + '%'),
        ...strings(e['warnings']),
      ]
        .filter((x) => typeof x === 'string' && x)
        .join(' · '),
    );
    return adapt({
      ...d,
      verdict: name,
      lines: [...lines, ...list(d['failed']).map((f) => str(f['error']))],
      warnings: ['limited', ...strings(d['warnings'])],
    });
  }
  if (name === 'create_progression_plan' || name === 'get_progression_plan') {
    const plan = obj(d['plan']);
    return adapt({
      ...plan,
      lines: [
        'heuristic',
        str(plan['title']),
        ...list(plan['checkpoints']).map(
          (c) =>
            c['level_from'] +
            ' → ' +
            c['level_to'] +
            ' · ' +
            list(obj(c['passives'])['new'])
              .map((p) => p['name'])
              .filter(Boolean)
              .join(', '),
        ),
        ...list(plan['target_diagnosis']).map((x) => str(x['title'])),
      ],
      warnings: d['warnings'],
    });
  }
  return adapt(d);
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
