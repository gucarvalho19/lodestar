'use strict';
/**
 * Recording mode commands (docs/decisoes.md D9): the fixed list of what the coordinator may ask from the terminal
 * (scripts/rec.mjs) and the parser. Display only: show, hide or pin the app's own overlays and pages. No command sends
 * anything to the game, copies an item, pastes a search or sends a chat macro; there is no free text or code.
 * Pure module (no Electron): the server and the tests use it; rec-actions.cjs does what each parsed command means.
 */

/** What each target accepts. "go" is main <route>. */
const TARGETS = {
  hud: ['show', 'hide', 'toggle', 'prev', 'next'],
  layouts: ['show', 'hide', 'toggle', 'pin', 'unpin'],
  tree: ['show', 'hide', 'toggle', 'pin', 'unpin', 'prev', 'next'],
  stash: ['show', 'hide', 'toggle'],
  runes: ['show', 'hide', 'toggle', 'pin', 'unpin'],
  gems: ['hide', 'pin', 'unpin', 'prev', 'next'],
  price: ['hide'],
  main: ['show', 'hide', 'toggle', 'go'],
};

/** Why an action that looks possible is not offered (so the coordinator knows it is on purpose). */
const NOT_OFFERED = {
  'gems:show': 'as gemas só abrem pela omnikey numa gema (o jogador copia o item); o modo de gravação não copia item',
  'price:show': 'a janela de preço só abre pelo atalho do jogador (Ctrl+D), que copia o item',
  'hud:pin': 'o HUD não tem pino',
  'stash:pin': 'os preços do baú não têm pino (aparecem enquanto a tecla está apertada)',
};
NOT_OFFERED['gems:toggle'] = NOT_OFFERED['gems:show'];
NOT_OFFERED['price:toggle'] = NOT_OFFERED['price:show'];
NOT_OFFERED['hud:unpin'] = NOT_OFFERED['hud:pin'];
NOT_OFFERED['stash:unpin'] = NOT_OFFERED['stash:pin'];

/** Main window pages (the interface's hash routes, renderer/src/web/app.routes.ts). */
const ROUTES = {
  campaign: 'campanha',
  guides: 'guias',
  builds: 'builds',
  regex: 'regex',
  craft: 'ferramentas?tab=craft',
  economy: 'economia',
  tools: 'ferramentas',
  settings: 'configuracoes',
  about: 'configuracoes?s=about',
  filter: 'filtro',
  upgrader: 'upgrader',
};

const VERB_ALIASES = { show: 'show', mostrar: 'show', abrir: 'show', open: 'show', hide: 'hide', esconder: 'hide', fechar: 'hide', close: 'hide', toggle: 'toggle', alternar: 'toggle', pin: 'pin', fixar: 'pin', unpin: 'unpin', soltar: 'unpin', prev: 'prev', anterior: 'prev', next: 'next', proximo: 'next' };
const TARGET_ALIASES = { hud: 'hud', layouts: 'layouts', layout: 'layouts', zonas: 'layouts', tree: 'tree', arvore: 'tree', stash: 'stash', bau: 'stash', runes: 'runes', runas: 'runes', gems: 'gems', gemas: 'gems', price: 'price', preco: 'price', main: 'main', principal: 'main', app: 'main' };
const ROUTE_ALIASES = { campaign: 'campaign', campanha: 'campaign', guides: 'guides', guias: 'guides', builds: 'builds', regex: 'regex', craft: 'craft', economy: 'economy', economia: 'economy', tools: 'tools', ferramentas: 'tools', settings: 'settings', configuracoes: 'settings', config: 'settings', about: 'about', sobre: 'about', filter: 'filter', filtro: 'filter', upgrader: 'upgrader' };
const STATUS_WORDS = new Set(['list', 'status', 'ls']);
const HELP_WORDS = new Set(['help', 'ajuda', '?']);

const MAX_ARGS = 4;
const MAX_ARG_LEN = 32;

const HELP = [
  'Modo de gravação: comandos (só exibição; nada é enviado ao jogo)',
  '  list | status                  o que está aberto',
  '  show|hide|toggle <overlay>     hud, layouts, tree, stash, runes (hide também: gems, price)',
  '  pin|unpin <overlay>            layouts, tree, runes, gems',
  '  tree prev|next                 conjunto anterior/próximo da árvore passiva',
  '  gems prev|next                 conjunto de gemas anterior/próximo',
  '  hud prev|next                  passo anterior/próximo da campanha',
  '  main show|hide|toggle          janela principal',
  `  main <página>                  ${Object.keys(ROUTES).join(', ')}`,
  'Os overlays seguem as condições de sempre (função ligada, PoE2 em primeiro plano).',
].join('\n');

/** Lowercase, no accents ("árvore" = "arvore"). */
function norm(word) {
  return String(word)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();
}

/** Shape check of what came over the wire: a short list of short words. */
function validArgs(args) {
  return Array.isArray(args) && args.length <= MAX_ARGS && args.every((a) => typeof a === 'string' && a.length > 0 && a.length <= MAX_ARG_LEN && !/[\u0000-\u001f\u007f]/.test(a));
}

function fail(error) {
  return { ok: false, error };
}

/**
 * Parses one command. Accepts "<verb> <target>" and "<target> <verb>" (also "main <page>").
 * @param {string[]} args
 * @returns {{ ok: true, cmd: { action: string, target?: string, route?: string, page?: string } } | { ok: false, error: string }}
 */
function parseCommand(args) {
  if (!validArgs(args)) return fail('comando inválido (esperado: até 4 palavras curtas)');
  const words = args.map(norm).filter(Boolean);
  if (!words.length || (words.length === 1 && HELP_WORDS.has(words[0]))) return { ok: true, cmd: { action: 'help' } };
  if (words.length === 1 && STATUS_WORDS.has(words[0])) return { ok: true, cmd: { action: 'status' } };
  if (words.length !== 2) return fail(`comando desconhecido: "${args.join(' ')}" (veja: help)`);
  let target = TARGET_ALIASES[words[0]];
  let other = words[1];
  if (!target) {
    target = TARGET_ALIASES[words[1]];
    other = words[0];
  }
  if (!target) return fail(`comando desconhecido: "${args.join(' ')}" (veja: help)`);
  if (target === 'main' && ROUTE_ALIASES[other]) {
    const page = ROUTE_ALIASES[other];
    return { ok: true, cmd: { action: 'go', target, page, route: ROUTES[page] } };
  }
  const action = VERB_ALIASES[other];
  if (!action) return fail(target === 'main' ? `página desconhecida: "${other}" (páginas: ${Object.keys(ROUTES).join(', ')})` : `ação desconhecida para ${target}: "${other}" (veja: help)`);
  if (!TARGETS[target].includes(action)) {
    const why = NOT_OFFERED[`${target}:${action}`];
    return fail(why ? `${action} ${target}: ${why}` : `${target} não aceita "${action}" (aceita: ${TARGETS[target].filter((a) => a !== 'go').join(', ')})`);
  }
  return { ok: true, cmd: { action, target } };
}

module.exports = { parseCommand, validArgs, HELP };
