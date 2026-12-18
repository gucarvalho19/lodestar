import type { Args, CopilotApi, ErrorDetails, ToolResultInfo, Turn } from '../../../../ipc/copilot';
type Data = Record<string, unknown>;
export interface Translator {
  locale: () => string;
  t: (key: string, params?: Record<string, string | number>) => string;
}
export function engineText(i: Translator, key: string, fallback = key) {
  const ring = /^Ring (\d+)$/.exec(key);
  if (ring) return i.t('cp.ring', { n: ring[1] });
  const t = i.t('cp.' + key);
  return t === 'cp.' + key ? fallback : t;
}
export function versionLabel(v?: string | null) {
  return v && v !== 'unknown' ? ' ' + v : '';
}
export function issueText(i: Translator | undefined, issue: Data, version?: string | null) {
  const original = String(
    issue['message'] || [issue['title'], issue['suggestion']].filter(Boolean).join(' · '),
  );
  if (!i) return original;
  const data = (issue['data'] || issue['evidence'] || {}) as Data;
  const key = String(issue['code']);
  if (key === 'UNRECOGNIZED_GEM' && data['name'])
    return i.t('cp.UNRECOGNIZED_GEM', {
      version: versionLabel(version),
      name: String(data['name']),
      group: String(data['group']),
      index: String(data['gem_index']),
    });
  const n = (x: unknown) => Number(x).toLocaleString(i.locale(), { maximumFractionDigits: 1 });
  const label = (x: unknown) => engineText(i, String(x).replace('Unreserved', '').toLowerCase());
  const params = {
    resource: label(data['field']),
    attribute: label(data['attribute']),
    element: label(data['element'] || data['type']),
    slot: engineText(i, String(data['slot'])),
    have: n(data['have']),
    need: n(data['need']),
    value: n(key === 'OVER_RESERVED' ? -Number(data['value']) : (data['value'] ?? data['max_hit'])),
    cap: n(data['cap']),
    cost: n(data['cost'] ?? data['cost_per_second']),
    regen: n(data['regen'] ?? data['regen_per_second']),
    leech: n(data['leech_per_second']),
  };
  const id = 'cp.' + (key === 'MANA_NOT_SUSTAINED' && issue['evidence'] ? 'manaDiagnosis' : key);
  const translated = i.t(id, params);
  return translated === id || translated.includes('NaN') || translated.includes('undefined')
    ? original
    : translated;
}
export function warningText(i: Translator, value: string): string {
  const [code, ...parts] = value.split(': ');
  const detail = parts.join(': ');
  const n = (s: string) => Number(s).toLocaleString(i.locale(), { maximumFractionDigits: 1 });
  const label = (s: string = '') => engineText(i, s.replace(/_res$/, ''));
  const nums = detail.match(/-?\d+(?:\.\d+)?/g) || [];
  const [a, b, c] = nums.map(n);
  const word = detail.split(' ')[0];
  switch (code) {
    case 'RES_CAP_LOST':
    case 'RES_DEFICIT_WORSENED':
      if (c)
        return i.t('cp.' + code, {
          element: label(word).toLocaleLowerCase(i.locale()),
          before: a,
          after: b,
          cap: c,
        });
      break;
    case 'RESIST_BELOW_CAP':
      if (detail.includes('->') && c)
        return i.t('cp.RES_CAP_LOST', { element: label(word), before: a, after: b, cap: c });
      if (b) return i.t('cp.RESIST_BELOW_CAP', { element: label(word), value: a, cap: b });
      break;
    case 'ATTRIBUTE_REQUIREMENT_UNMET':
    case 'EQUIP_REQUIREMENT_NOT_MET':
      if (b)
        return i.t('cp.ATTRIBUTE_REQUIREMENT_UNMET', {
          attribute: label(code === 'EQUIP_REQUIREMENT_NOT_MET' ? detail.split(' ')[2] : word),
          have: code === 'EQUIP_REQUIREMENT_NOT_MET' ? b : a,
          need: code === 'EQUIP_REQUIREMENT_NOT_MET' ? a : b,
        });
      break;
    case 'RESOURCE_FAILURE':
      if (b) return i.t('cp.RESOURCE_FAILURE', { resource: label(word), cost: a, regen: b });
      break;
    case 'SPIRIT_OVER_RESERVED':
      if (a)
        return i.t('cp.OVER_RESERVED', { resource: label('spirit'), value: a.replace(/^-/, '') });
      break;
    case 'DEFENSE_NOT_RANKED':
    case 'NO_IMPROVEMENT_FOUND':
    case 'NOT_MAIN_SKILL':
    case 'NOT_VIABLE_ITEMS':
    case 'MARKET_UNAVAILABLE':
      return i.t('cp.' + code);
    case 'POINTS_LEFT':
      if (a && b) return i.t('cp.POINTS_LEFT', { left: a, total: b });
      break;
    case 'STRONG_TRADEOFFS':
      if (a && b) return i.t('cp.STRONG_TRADEOFFS', { n: a, limit: b });
      break;
    case 'FULL_GROUP': {
      const name = detail.match(/weakest one \((.+)\)/)?.[1];
      if (name) return i.t('cp.FULL_GROUP', { name });
      break;
    }
    case 'ALSO_USED_IN':
      return i.t('cp.ALSO_USED_IN', { name: detail.split(' (Path of Exile')[0] });
    case 'LINEAGE_SUPPORT':
      return i.t('cp.lineage');
    case 'MAIN_SKILL_CHANGED':
    case 'MAIN_SKILL_INVALID':
      return i.t('cp.' + code);
  }
  return engineText(i, value);
}

export function displayNumber(n: number, locale: string, signed = false, percent = false) {
  const digits = percent ? 1 : Math.abs(n) >= 1000 ? 0 : 1;
  return (
    n.toLocaleString(locale, {
      maximumFractionDigits: digits,
      minimumFractionDigits: percent ? 1 : 0,
      signDisplay: signed ? 'exceptZero' : 'auto',
    }) + (percent ? '%' : '')
  );
}
export function percentageField(k: string) {
  return (
    ['fire', 'cold', 'lightning', 'chaos', 'CritChance', 'BlockChance'].includes(k) ||
    k.endsWith('ResistOverCap')
  );
}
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
    rawComparison: d['comparison'] as Args | undefined,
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
        improvement:
          (after[key] - before[key]) * (['ManaCost', 'ManaPerSecondCost'].includes(key) ? -1 : 1),
        pct: before[key] === 0 ? null : (100 * (after[key] - before[key])) / Math.abs(before[key]),
      })),
    warnings: strings(d['warnings']),
    skills: strings(d['skills']),
    gemGroups: list(d['groups']).filter((g) => g['enabled']).map((g) =>
      list(g['gems']).map((gem) => ({
        name: str(gem['name']),
        unknown: gem['unrecognized'] === true,
      })),
    ),
    items: strings(d['items']),
    lines: strings(d['lines']),
    verdict: str(d['verdict']),
    outcome: str(d['import_outcome']),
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
  // poe.ninja links are refused by the backend (docs/decisoes.md D24): the screen asks for the PoB code instead.
  if (!r.ok && name === 'import_build' && r.details?.reason === 'ninja-link') throw Error('NINJA_LINK');
  if (!r.ok) throw Error(r.code === 'NO_BUILD_LOADED' ? 'NO_BUILD' : r.error);
  return object(r.data);
}
function remainingWarnings(d: Args, issues: Data[]) {
  return strings(d['warnings']).filter((w) =>
    !issues.some((v) => w.startsWith(v['code'] + ':') ||
      (v['code'] === 'UNRECOGNIZED_GEM' && w.startsWith('UNRECOGNIZED_GEMS:'))),
  );
}
export function overview(
  summary: Args,
  calc: Args,
  defenses: Args,
  validation: Args,
  i?: Translator,
  version?: string | null,
) {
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
  const issues = list(validation['issues']);
  const warnings = [
    ...new Set([summary, calc, defenses, validation].flatMap((d) => remainingWarnings(d, issues))),
    ...issues.map((v) => issueText(i, v, version)),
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
    primary: [
      summary['main_skill'],
      i ? engineText(i, str(primary['field'])) : primary['field'],
      obj(calc['assumptions'])['context'],
    ]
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
    Str: 'str',
    Dex: 'dex',
    Int: 'int',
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
    const k = field === obj(r['primary'])['field'] ? 'dps' : aliases[field] || field;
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
    comparison: d,
    slot: r['slot'],
    verdict: r['verdict'],
    warnings: [
      ...new Set(
        [...strings(d['warnings']), ...strings(r['warnings']), str(r['error'])].filter(Boolean),
      ),
    ],
  });
}
/**
 * suggest_passives as lines: the objective, then each step and each candidate set aside for a strong trade-off with its
 * measured effect on damage, EHP and max hit side by side, so a drop shows next to the gain.
 */
export function passiveSteps(d: Args, i?: Translator) {
  const locale = i?.locale() || 'en';
  const signed = (n: number) => displayNumber(n, locale, true, true);
  const field = (f: unknown) => (i ? engineText(i, str(f)) : str(f));
  const hit = (type: unknown, pct: number) => {
    const t = pct !== 0 ? str(type) : '';
    if (!t) return i ? i.t('cp.maxHit') : 'Max hit';
    return i ? i.t('cp.maxHitOf', { type: engineText(i, t).toLocaleLowerCase(locale) }) : `Max hit (${t})`;
  };
  const effects = (damage: unknown, defense: unknown, maxHit: unknown, maxHitType: unknown) =>
    [
      [field(obj(d['damage_metric'])['field']), damage],
      [field(obj(obj(d['total'])['defense'])['field'] || 'TotalEHP'), defense],
      [hit(maxHitType, Number(maxHit)), maxHit],
    ]
      .filter(([, n]) => typeof n === 'number' && Number.isFinite(n))
      .map(([label, n]) => label + ' ' + signed(n as number));
  const objective = str(d['objective']);
  const steps = list(d['steps']).map((e) =>
    [
      obj(e['target'])['name'],
      ...effects(
        obj(e['damage'])['pct'],
        obj(e['defense'])['pct'],
        obj(e['max_hit'])['pct'],
        obj(e['max_hit'])['type'],
      ),
    ]
      .filter((x) => typeof x === 'string' && x)
      .join(' · '),
  );
  const strong = list(d['strong_tradeoffs']).map((e) =>
    [
      obj(e['target'])['name'],
      ...effects(e['damage_pct'], e['defense_pct'], e['max_hit_pct'], e['max_hit_type']),
    ]
      .filter((x) => typeof x === 'string' && x)
      .join(' · '),
  );
  const limit = Number(d['tradeoff_limit_pct'] ?? 5);
  return {
    ...d,
    verdict: 'suggest_passives',
    lines: [
      ...(objective && i
        ? [i.t('cp.objectiveUsed', { objective: i.t('cp.objective.' + objective) })]
        : []),
      ...steps,
      ...(strong.length
        ? [i ? i.t('cp.strongTradeoffs', { limit }) : `Strong trade-off (> ${limit}%):`, ...strong]
        : []),
    ],
    warnings: ['limited', ...strings(d['warnings'])],
  };
}
export async function tool(
  api: CopilotApi,
  name: string,
  args: Args = {},
  mock = false,
  i?: Translator,
  version?: string | null,
) {
  if (mock && name !== 'get_build_summary' && name !== 'export_build_planner')
    return adapt(await raw(api, name, args));
  const { buildId, item, a, b, id, budget, ...rest } = args;
  const ref = buildId ? { build: buildId } : {};
  if (name === 'get_build_summary') {
    const summary = await raw(api, name, mock ? args : ref);
    const revision = obj(summary['build'])['revision'];
    const snapshot = { ...ref, revision };
    const [stats, def, validation] = await Promise.all([
      mock ? {} : raw(api, 'calc_stats', snapshot),
      mock ? {} : raw(api, 'get_defenses', snapshot),
      raw(api, 'validate_build', mock ? args : snapshot),
    ]);
    const issues = list(validation['issues']);
    const block = mock
      ? adapt({ ...summary, warnings: [
          ...remainingWarnings(summary, issues),
          ...issues.map((v) => issueText(i, v, version)),
        ] })
      : overview(summary, stats, def, validation, i, version);
    if (issues.some((v) => v['code'] === 'UNRECOGNIZED_GEM')) {
      // Keep the summary and its warning even if the detailed gem list is unavailable.
      const skills = await raw(api, 'list_skills', mock ? args : snapshot).catch(() => null);
      if (skills) block.gemGroups = adapt(skills).gemGroups;
    }
    return block;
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
    mock ? args : name === 'list_builds' || name === 'import_build'
      ? rest
      : { ...ref, ...rest, ...(id ? { revision: id } : {}) },
  );
  if (name === 'list_builds') return adapt({ ...d, rows: d['builds'] });
  if (name === 'list_revisions')
    return adapt({
      ...d,
      rows: list(d['revisions']).map((r) => ({
        id: r['id'],
        name: [
          r['id'],
          r['reason'] === 'upgrader' && i ? i.t('cp.updatedUpgrader') : r['label'] || r['reason'],
        ].join(' · '),
      })),
    });
  if (name === 'diagnose_build')
    return adapt({
      ...d,
      verdict: name,
      warnings: remainingWarnings(d, list(d['problems'])),
      lines: list(d['problems']).map((p) =>
        [
          i ? engineText(i, str(p['severity'])) : p['severity'],
          i ? engineText(i, p['basis'] === 'engine' ? 'basisEngine' : 'basisEstimate') : p['basis'],
          issueText(i, p, version),
        ].join(' · '),
      ),
    });
  if (name === 'export_build_planner') {
    const gems = list(d['unrecognized_gems']);
    let warnings = strings(d['warnings']);
    if (i && gems.length) {
      warnings = warnings.filter((w) => !/^UNRECOGNIZED_GEMS(_NOT_EXPORTED)?:/.test(w));
      warnings.push(i.t(gems.length === 1 ? 'cp.omittedGem' : 'cp.omittedGems', {
        n: gems.length,
        name: gems.map((g) => g['name']).join(', '),
        version: versionLabel(version),
      }));
    }
    return adapt({
      ...d,
      warnings,
      verdict: name,
      code: d['content'],
      lines: [d['file_name'], ...strings(d['limitations'])],
    });
  }
  if (name === 'suggest_passives') return adapt(passiveSteps(d, i));
  if (['optimize_supports', 'rank_upgrade_candidates'].includes(name)) {
    const entries = list(d['ranking']);
    const lines = entries.map((e) =>
      [
        e['name'] || obj(e['item'])['name'] || e['label'],
        e['best_slot'],
        e['replaces'],
        ...['damage', 'defense']
          .map((k) => obj(e[k]))
          .filter((x) => typeof x['pct'] === 'number')
          .map(
            (x) =>
              (i ? engineText(i, str(x['field'])) : x['field']) +
              ' ' +
              displayNumber(Number(x['pct']), i?.locale() || 'en', true, true),
          ),
        ...strings(e['warnings']).map((w) => (i ? warningText(i, w) : w)),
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
        ...list(plan['target_diagnosis']).map((x) => issueText(i, x, version)),
      ],
      warnings: remainingWarnings(d, list(plan['target_diagnosis'])),
    });
  }
  return adapt(d);
}
type ResultEvent = { ok: boolean; name?: string; summary?: string; code?: string; info?: ToolResultInfo };
function known(i: Translator, key: string, params?: Record<string, string | number>) {
  const text = i.t(key, params);
  return text === key ? '' : text;
}
/** One thing or several: `<key>One` for exactly 1, `<key>` (with {n}) for the rest, in both languages. */
export function counted(i: Translator, key: string, n: number) {
  return n === 1 ? i.t(key + 'One') : i.t(key, { n: n.toLocaleString(i.locale()) });
}
/**
 * The short result of a tool call in the chat, written here in the interface language from what the backend sends as
 * fields (`code`, `info`). A conversation saved before those fields existed only has the backend's pt-BR line: see
 * `savedSummary`.
 */
export function resultSummary(i: Translator, e: ResultEvent) {
  const info = e.info;
  if (!info) return savedSummary(i, e);
  if (!e.ok) {
    const detail = info.detail || '';
    if (e.code === 'DENIED_BY_USER') return i.t('cp.denied');
    if (e.code === 'UNKNOWN_TOOL') return i.t('cp.unknownTool', { name: detail });
    if (e.code === 'INVALID_ARGS') return i.t('cp.invalidArgs', { detail });
    // The tool's own failure: its code, and its message as the tool wrote it (English, the text the model saw).
    return known(i, 'cp.toolErr.' + e.code) || [e.code, detail].filter(Boolean).join(': ');
  }
  if (info.kind === 'text') return summarySentence(i, info) || info.text || '';
  if (info.kind === 'list') return counted(i, 'cp.sumItems', info.count ?? 0);
  const parts: string[] = [];
  if (info.keys?.length) parts.push(info.keys.join(', '));
  const source = (info.source_id && known(i, 'cp.src.' + info.source_id)) || info.source;
  if (source) parts.push(i.t('cp.sumSource', { source }));
  if (info.as_of) parts.push(i.t('cp.sumAsOf', { date: when(info.as_of, i.locale()) }));
  if (info.page_copy_at) parts.push(i.t('cp.sumPageCopy', { date: when(info.page_copy_at, i.locale()) }));
  if (info.read_by_app_at) parts.push(i.t('cp.sumAppRead', { date: when(info.read_by_app_at, i.locale()) }));
  return parts.join(' · ') || 'ok';
}
/**
 * A tool's own summary that came as an id and its values (`text_id`, `values`: the notes tools), in the interface
 * language. '' when this screen has no sentence for the id: the caller then shows the backend's pt-BR `text`.
 */
function summarySentence(i: Translator, info: ToolResultInfo) {
  if (!info.text_id) return '';
  const v = info.values || {};
  const where =
    v['scope'] === 'player' ? i.t('cp.sum.wherePlayer') : v['scope'] === 'build' ? i.t('cp.sum.whereBuild', { build: v['build'] ?? '' }).trim() : '';
  return known(i, 'cp.sum.' + info.text_id, { ...v, where });
}
/**
 * Only for conversations saved before the backend sent `info`: its pt-BR line, with the fixed parts (the refusal, the
 * count, "fonte:", "de <date>") put in the interface language. Anything else stays as it was saved.
 */
function savedSummary(i: Translator, e: ResultEvent) {
  const s = e.summary || '';
  if (!e.ok) {
    if (e.code === 'DENIED_BY_USER' || s === 'recusado pelo jogador') return i.t('cp.denied');
    const unknown = /^ferramenta desconhecida: (.*)$/s.exec(s);
    if (unknown) return i.t('cp.unknownTool', { name: unknown[1] });
    const invalid = /^argumentos inválidos: (.*)$/s.exec(s);
    return invalid ? i.t('cp.invalidArgs', { detail: invalid[1] }) : s;
  }
  const poe2db = e.name === 'get_poe2db_page' || e.name === 'search_poe2db';
  return s
    .split(' · ')
    .map((part) => {
      const items = /^(\d+) itens$/.exec(part);
      if (items) return counted(i, 'cp.sumItems', Number(items[1]));
      const source = /^fonte: (.+)$/.exec(part);
      // The saved line cut the source at 40 characters; for the PoE2DB tools the whole name is known.
      if (source) return i.t('cp.sumSource', { source: (poe2db && known(i, 'cp.src.poe2db')) || source[1] });
      const asOf = /^de (\d{4}-\d\d-\d\d\S*)$/.exec(part);
      // What get_poe2db_page called as_of then was the date of Firecrawl's copy of the page.
      if (asOf) return i.t(poe2db ? 'cp.sumPageCopy' : 'cp.sumAsOf', { date: when(asOf[1], i.locale()) });
      return part;
    })
    .join(' · ');
}
/**
 * An error of the agent (the turn ended with it, or the provider test failed), in the interface language: the screen's
 * own sentence for `code` (a finer `details.reason` first), then the provider's own words when there are any. The
 * backend's `message` is pt-BR and is used as it is only when the code has no sentence here, or when the error was
 * saved before `details` existed (the detail is inside that message then).
 */
export function errorText(i: Translator, e: { code?: string; message?: string; details?: ErrorDetails }) {
  const d = e.details;
  if (!e.code || !d) return e.message || '';
  const params = { limit: d.limit ?? '', seconds: d.seconds ?? '', provider: d.provider ?? '' };
  const text =
    (d.reason && (known(i, `cp.err.${e.code}.${d.reason}`, params) || known(i, 'cp.err.' + d.reason, params))) ||
    known(i, 'cp.err.' + e.code, params);
  if (!text) return e.message || '';
  return d.detail ? text + ' ' + i.t('cp.err.detail', { detail: d.detail }) : text;
}
/** A date and time in the interface language; a date without time stays a date; unreadable text comes back as it is. */
export function when(value: string, locale: string, options?: Intl.DateTimeFormatOptions) {
  const date = new Date(value);
  if (!value || !Number.isFinite(date.getTime())) return value || '';
  if (options) return date.toLocaleString(locale, options);
  return /^\d{4}-\d\d-\d\d$/.test(value)
    ? date.toLocaleDateString(locale, { timeZone: 'UTC' })
    : date.toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' });
}
/** The text of the answer; with a translator, an error at the end is written in the interface language. */
export function answer(turn: Turn, i?: Translator) {
  let text = '';
  for (const e of turn.events) {
    if (e.type === 'text_delta') text += e.text;
    if (e.type === 'done' && typeof e.message === 'string' && e.message) text = e.message;
    if (e.type === 'error') text += ' ' + (i ? errorText(i, e) : e.message);
  }
  return text;
}
