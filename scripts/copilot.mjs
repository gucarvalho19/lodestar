// Lodestar copilot CLI: calls the same toolbox the app and the MCP server use. For debugging and for external agents.
//
//   node scripts/copilot.mjs tools [--json]
//   node scripts/copilot.mjs call <tool> --json '{"arg": 1}'      (or --args '{...}', or --args-file args.json)
//   node scripts/copilot.mjs import <code|xml|link> | --file build.xml [--name "My build"]
//   node scripts/copilot.mjs builds | status | stats | defenses | summary | skills | items | validate [--build id] [--revision r2]
//   node scripts/copilot.mjs simulate-item --file item.txt [--slot "Ring 1"] [--build id]
//   node scripts/copilot.mjs compare <buildA[@rev]> <buildB[@rev]>
//   node scripts/copilot.mjs set-pob <PoB2 folder>
//   node scripts/copilot.mjs mcp                                   (stdio MCP server, same as npm run copilot:mcp)
//
// Global: --data-dir <dir> (else LODESTAR_COPILOT_DATA, GDE_USER_DATA, %APPDATA%/lodestar), --pob <PoB2 folder>
// (else saved config, LODESTAR_POB_PATH, discovery), --json (JSON output), --verbose (logs to stderr), --timeout <ms>.
// Exit code: 0 ok, 1 the tool failed, 2 bad usage.
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createCopilot, defaultDataDir } = require('../main/src/copilot/index.cjs');
const { createCurrencyExchange } = require('../main/src/economy/currency-exchange.cjs');

const HELP = fs
  .readFileSync(new URL(import.meta.url), 'utf8')
  .split('\n')
  .filter((l) => l.startsWith('//'))
  .map((l) => l.replace(/^\/\/ ?/, ''))
  .join('\n');

function parse(argv) {
  const opts = { _: [] };
  const valued = new Set(['--data-dir', '--pob', '--build', '--revision', '--file', '--slot', '--name', '--args', '--args-file', '--timeout', '--format', '--label']);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') {
      // `call <tool> --json '{...}'`: the next token is the arguments when it looks like a JSON object.
      if (argv[i + 1] !== undefined && /^\s*\{/.test(argv[i + 1])) opts.args = argv[++i];
      opts.json = true;
    } else if (a === '--verbose') opts.verbose = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else if (valued.has(a)) {
      if (argv[i + 1] === undefined) throw usage(`${a} needs a value`);
      opts[a.slice(2).replace(/-([a-z])/g, (_m, c) => c.toUpperCase())] = argv[++i];
    } else if (a.startsWith('--')) throw usage(`unknown option ${a}`);
    else opts._.push(a);
  }
  return opts;
}

function usage(msg) {
  const err = new Error(msg);
  err.usage = true;
  return err;
}

const fmt = (v, d = 1) => (v === null || v === undefined ? '—' : typeof v === 'number' ? v.toLocaleString('en-US', { maximumFractionDigits: d }) : String(v));
const sign = (v) => (v === null || v === undefined ? '—' : `${v > 0 ? '+' : ''}${fmt(v)}`);

function printHuman(cmd, data) {
  const out = [];
  const head = (d) => out.push(`${d.build ? `${d.build.name} [${d.build.id} ${d.build.revision || ''}]` : ''}  · ${d.source || ''} · ${d.as_of || ''}`);
  if (cmd === 'stats') {
    head(data);
    const s = data.stats;
    out.push(`main skill: ${data.main_skill || '—'}   level ${fmt(s.character_level, 0)}`);
    out.push(`primary DPS (${s.offense.primary.field}): ${fmt(s.offense.primary.value)}   combined ${fmt(s.offense.combined_dps)}   hit ${fmt(s.offense.total_hit_dps)}   dot ${fmt(s.offense.total_dot_dps)}`);
    if (s.offense.minion) out.push(`minion combined DPS: ${fmt(s.offense.minion.combined_dps)}`);
    out.push(`life ${fmt(s.defense.life, 0)}  ES ${fmt(s.defense.energy_shield, 0)}  EHP ${fmt(s.defense.ehp, 0)}  armour ${fmt(s.defense.armour, 0)}  evasion ${fmt(s.defense.evasion, 0)}`);
    out.push(`resists F/C/L/Ch: ${['fire', 'cold', 'lightning', 'chaos'].map((k) => fmt(s.defense.resists[k], 0)).join(' / ')}   worst max hit: ${s.defense.worst_max_hit ? `${fmt(s.defense.worst_max_hit.value, 0)} (${s.defense.worst_max_hit.type})` : '—'}`);
    out.push(`mana ${fmt(s.resources.mana, 0)} (unreserved ${fmt(s.resources.mana_unreserved, 0)})  spirit ${fmt(s.resources.spirit, 0)} (unreserved ${fmt(s.resources.spirit_unreserved, 0)})  move speed ${sign(s.movement_speed_pct)}%`);
    const at = s.attributes || {};
    const rq = s.requirements || {};
    out.push(`attributes str/dex/int: ${fmt(at.str, 0)}/${fmt(at.dex, 0)}/${fmt(at.int, 0)}  required: ${fmt(rq.str, 0)}/${fmt(rq.dex, 0)}/${fmt(rq.int, 0)}`);
  } else if (cmd === 'simulate-item') {
    head(data);
    out.push(`item: ${[data.item.name, data.item.base].filter(Boolean).join(' / ')} (${data.item.rarity || '?'})   compatible: ${data.compatible_slots.join(', ')}   recommended: ${data.recommended_slot || '—'}`);
    for (const r of data.results) {
      out.push(`\n[${r.slot}] replaces ${r.replaces ? [r.replaces.name, r.replaces.base].filter(Boolean).join(' / ') : '(empty)'} → ${r.verdict_label}${r.score !== undefined ? ` (score ${r.score})` : ''}`);
      if (r.error) out.push(`  error: ${r.error}`);
      if (r.primary) out.push(`  ${r.primary.field}: ${fmt(r.primary.before)} → ${fmt(r.primary.after)} (${sign(r.primary.abs)}, ${sign(r.primary.pct)}%)`);
      for (const d of (r.deltas || []).filter((x) => x.field !== r.primary?.field).slice(0, 14)) out.push(`  ${d.label}: ${fmt(d.before)} → ${fmt(d.after)} (${sign(d.abs)}${d.pct !== null ? `, ${sign(d.pct)}%` : ''})`);
      for (const w of r.warnings || []) out.push(`  ! ${w}`);
    }
  } else if (cmd === 'compare') {
    out.push(`a: ${data.a.build.name} ${data.a.build.revision}   b: ${data.b.build.name} ${data.b.build.revision}   · ${data.source}`);
    out.push(`${data.primary.field}: ${fmt(data.primary.before)} → ${fmt(data.primary.after)} (${sign(data.primary.abs)}, ${sign(data.primary.pct)}%)`);
    for (const d of data.deltas.filter((x) => x.field !== data.primary.field)) out.push(`  ${d.label}: ${fmt(d.before)} → ${fmt(d.after)} (${sign(d.abs)})`);
  } else if (cmd === 'builds') {
    for (const b of data.builds) out.push(`${b.active ? '*' : ' '} ${b.id.padEnd(36)} ${b.name}  (${b.class}${b.ascendancy ? ' / ' + b.ascendancy : ''}, lv ${b.level ?? '?'}, ${b.revision_count} rev, current ${b.current_revision})`);
    if (!data.builds.length) out.push('(no builds; use: import <code|link|xml>)');
  } else if (cmd === 'import') {
    if (data.summary) {
      head(data);
      const s = data.summary;
      out.push(`imported: ${data.imported.name} [${data.imported.id}]  ${s.class}/${s.ascendancy || '—'} lv ${fmt(s.level, 0)}  main: ${s.main_skill || '—'}`);
      out.push(`${s.primary_dps.field}: ${fmt(s.primary_dps.value)}  life ${fmt(s.life, 0)}  ES ${fmt(s.energy_shield, 0)}  EHP ${fmt(s.ehp, 0)}`);
    } else out.push(JSON.stringify(data, null, 2));
  } else {
    out.push(JSON.stringify(data, null, 2));
  }
  for (const w of data.warnings || []) out.push(`! ${w}`);
  process.stdout.write(out.join('\n') + '\n');
}

function splitRef(s) {
  if (!s) return {};
  const at = s.lastIndexOf('@');
  return at > 0 && /^r\d+$/.test(s.slice(at + 1)) ? { build: s.slice(0, at), revision: s.slice(at + 1) } : { build: s };
}

function readArg(value, file) {
  if (file) return fs.readFileSync(file, 'utf8');
  return value;
}

async function main() {
  const opts = parse(process.argv.slice(2));
  const [cmd, ...rest] = opts._;
  if (opts.help || !cmd || cmd === 'help') {
    process.stdout.write(HELP + '\n');
    return 0;
  }
  if (cmd === 'mcp') {
    const { startStdioServer } = require('../main/src/copilot/mcp/server.cjs');
    const { close } = await startStdioServer({ dataDir: opts.dataDir, pobPath: opts.pob, verbose: !!opts.verbose });
    await new Promise((resolve) => {
      process.stdin.on('end', resolve);
      process.on('SIGINT', resolve);
      process.on('SIGTERM', resolve);
    });
    await close();
    return 0;
  }

  const log = opts.verbose ? (msg, meta) => process.stderr.write(`[copilot] ${msg} ${meta ? JSON.stringify(meta) : ''}\n`) : () => {};
  const dataDir = opts.dataDir || defaultDataDir();
  let cxClient = null;
  // GGG's official exchange as a second market source, like the app and the chat (fetched only when a market tool asks).
  const cx = () => (cxClient ??= createCurrencyExchange({ userDataDir: dataDir, ...(opts.verbose ? { log } : {}) }));
  const copilot = createCopilot({ dataDir, pobPath: opts.pob || undefined, log, cx });
  const ref = { ...(opts.build ? { build: opts.build } : {}), ...(opts.revision ? { revision: opts.revision } : {}) };
  const callOpts = opts.timeout ? { timeoutMs: Number(opts.timeout) } : {};
  let tool;
  let args;
  try {
    switch (cmd) {
      case 'tools': {
        const list = copilot.toolbox.list();
        if (opts.json) process.stdout.write(JSON.stringify({ tools: list, groups: copilot.toolbox.groups() }, null, 2) + '\n');
        else {
          for (const t of list) process.stdout.write(`${t.name.padEnd(24)} ${t.description.split('. ')[0].replace(/\.$/, '')}.\n`);
          for (const g of copilot.toolbox.groups()) process.stdout.write(`# group ${g.name}: ${g.status}${g.tools ? ` (${g.tools} tools)` : ''}${g.error ? ` — ${g.error}` : ''}\n`);
        }
        return 0;
      }
      case 'set-pob': {
        const out = await copilot.engine.setPobPath(rest[0] || '');
        process.stdout.write(JSON.stringify(out, null, 2) + '\n');
        return 0;
      }
      case 'call': {
        tool = rest[0];
        if (!tool) throw usage('call needs a tool name');
        const text = readArg(opts.args, opts.argsFile) || '{}';
        try {
          args = JSON.parse(text);
        } catch (err) {
          throw usage(`arguments are not valid JSON: ${err.message}`);
        }
        opts.json = true;
        break;
      }
      case 'import':
        tool = 'import_build';
        args = { input: readArg(rest.join(' '), opts.file), ...(opts.name ? { name: opts.name } : {}) };
        if (!args.input) throw usage('import needs a code, XML, link or --file');
        break;
      case 'builds':
        tool = 'list_builds';
        args = {};
        break;
      case 'status':
        tool = 'get_engine_status';
        args = {};
        break;
      case 'load':
        tool = 'load_build';
        args = { build: rest[0] || opts.build, ...(opts.revision ? { revision: opts.revision } : {}) };
        break;
      case 'stats':
        tool = 'calc_stats';
        args = ref;
        break;
      case 'defenses':
        tool = 'get_defenses';
        args = ref;
        break;
      case 'summary':
        tool = 'get_build_summary';
        args = ref;
        break;
      case 'skills':
        tool = 'list_skills';
        args = ref;
        break;
      case 'items':
        tool = 'list_items';
        args = ref;
        break;
      case 'validate':
        tool = 'validate_build';
        args = ref;
        break;
      case 'revisions':
        tool = 'list_revisions';
        args = opts.build ? { build: opts.build } : {};
        break;
      case 'export':
        tool = 'export_build';
        args = { ...ref, format: opts.format || 'code' };
        break;
      case 'simulate-item':
        tool = 'simulate_item';
        args = { item_text: readArg(rest.join(' '), opts.file), ...ref, ...(opts.slot ? { slot: opts.slot } : {}) };
        if (!args.item_text) throw usage('simulate-item needs --file item.txt');
        break;
      case 'compare': {
        tool = 'compare_builds';
        const [a, b] = rest;
        if (!a || !b) throw usage('compare needs two refs: <buildA[@rev]> <buildB[@rev]>');
        args = { a: splitRef(a), b: splitRef(b) };
        break;
      }
      default:
        throw usage(`unknown command '${cmd}'`);
    }
    const res = await copilot.toolbox.call(tool, args, callOpts);
    if (opts.json || cmd === 'call') process.stdout.write(JSON.stringify(res, null, 2) + '\n');
    else if (res.ok) printHuman(cmd, res.data);
    else process.stderr.write(`error ${res.code}: ${res.error}\n${res.details ? JSON.stringify(res.details, null, 2) + '\n' : ''}`);
    return res.ok ? 0 : 1;
  } finally {
    await copilot.shutdown();
  }
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    process.stderr.write(`${err.usage ? 'usage: ' : ''}${err.message}\n${err.usage ? '\n' + HELP + '\n' : ''}`);
    process.exit(err.usage ? 2 : 1);
  });
