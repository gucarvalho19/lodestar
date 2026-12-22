'use strict';
/**
 * The engine's `importer` inside the app: build links Node alone cannot read (Mobalytics, PoE Vault) go through the
 * link readers in main/src/follow, and the PoB2 XML they found is what the engine imports. A closed list of sites,
 * with the requests, the User-Agent and the page window of those readers. poe.ninja links are not among them:
 * poe.ninja keeps its character and Path of Building endpoints for its own site (docs/decisoes.md D24), so the engine
 * refuses them before calling this, and this refuses them too.
 * No require('electron') here: the page window loads it only when a link needs it.
 */
const { CopilotError, CODES, isCopilotError } = require('./errors.cjs');

// What the readers can bring a PoB from. Paste links stay with the engine.
const SITE_KINDS = new Set(['mobalytics-build', 'mobalytics-profile', 'poevault-guide']);
// Pages with the site's own planner data and no PoB to import: no request is made.
const NO_POB_KINDS = new Set(['maxroll-planner', 'maxroll-guide', 'poevault-planner']);
// Minimum time between two imports of the same link.
const SAME_LINK_GAP_MS = 30000;
const MAX_REMEMBERED = 50;

// FollowErrorCode (follow-errors.cjs) → copilot code. The follow code stays in details.reason.
const CODE_OF = {
  'not-found': CODES.NOT_FOUND,
  cancelled: CODES.CANCELLED,
  wait: CODES.RATE_LIMITED,
};

// The sentences below go to the model; the screen writes its own from details.reason and details.kind (D21).
const NO_POB = ['Esse link não traz um Path of Building para o app calcular. Cole o código do PoB2, se a página oferecer um.', 'This link has no Path of Building for the app to calculate. Paste the PoB2 code, if the page offers one.'];
// A Mobalytics build page offers the game's own Build Planner file, which the app imports (docs/decisoes.md D39).
const NO_POB_PLANNER = [
  'Essa build do Mobalytics não traz um Path of Building. Na página dela dá para baixar o arquivo do planejador do jogo (.build, ou o .zip com os estágios): importe esse arquivo aqui.',
  "This Mobalytics build has no Path of Building. Its page lets you download the game's Build Planner file (.build, or the .zip with the stages): import that file here.",
];
const PLANNER_FILE_KINDS = new Set(['mobalytics-build', 'mobalytics-profile']);
const BUSY = ['Já tem uma build sendo importada. Espere ela terminar.', 'A build is already being imported. Wait for it to finish.'];
const WAIT = ['Esse link acabou de ser importado. Espere alguns segundos para tentar de novo.', 'This link was just imported. Wait a few seconds to try again.'];
const UNSUPPORTED = ['Esse link não é de um site que o app importa.', 'This link is not from a site the app imports.'];

/**
 * @param {object} [o]
 * @param {(input: string) => Promise<object>} [o.importBuild] follow-import.cjs importBuild (tests: a fake)
 * @param {(build: object) => string} [o.pobXmlOf] pob-follow.cjs pobXmlOf
 * @param {(input: string) => object} [o.classifyInput] import-input.cjs classifyInput
 * @param {(pt: string, en: string) => string} [o.tr] the app's language picker
 * @param {(msg: string, meta?: object) => void} [o.log] never receives the link (it can carry account names)
 * @param {() => number} [o.now]
 * @param {number} [o.gapMs] minimum time between two imports of the same link
 * @returns {(input: string) => Promise<string>} the build's PoB2 XML; throws CopilotError
 */
function createSiteImporter({ importBuild, pobXmlOf, classifyInput, tr, log = () => {}, now = Date.now, gapMs = SAME_LINK_GAP_MS } = {}) {
  importBuild ||= require('../follow/follow-import.cjs').importBuild;
  pobXmlOf ||= require('../follow/pob-follow.cjs').pobXmlOf;
  classifyInput ||= require('../follow/import-input.cjs').classifyInput;
  tr ||= require('../app/lang.cjs').tr;
  const text = (pair) => tr(pair[0], pair[1]);
  const lastTry = new Map();
  let busy = false;

  function refuse(code, message, kind, reason, more = {}) {
    log('build lab: importação por link recusada', { kind: kind || '', reason });
    return new CopilotError(code, message, { ...(kind ? { kind } : {}), reason, ...more });
  }
  // No PoB in the page: where the site offers the game's Build Planner file, the answer says so (planner_file).
  const noPob = (target, kind) => (PLANNER_FILE_KINDS.has(target.kind) ? refuse(CODES.IMPORT_FAILED, text(NO_POB_PLANNER), kind, 'no-pob', { planner_file: true }) : refuse(CODES.IMPORT_FAILED, text(NO_POB), kind, 'no-pob'));

  return async function siteImporter(input) {
    // Classified again here: only the app's own list of sites is ever contacted, whatever the caller passed.
    const target = classifyInput(input);
    const kind = target.kind === 'paste' ? `paste-${target.sourceKind}` : target.kind;
    if (NO_POB_KINDS.has(target.kind)) throw noPob(target, kind);
    if (target.error || !SITE_KINDS.has(target.kind)) throw refuse(CODES.IMPORT_FAILED, text(UNSUPPORTED), kind, 'unsupported');
    if (busy) throw refuse(CODES.CONFLICT, text(BUSY), kind, 'busy');
    const at = now();
    if (at - (lastTry.get(target.url) ?? -Infinity) < gapMs) throw refuse(CODES.RATE_LIMITED, text(WAIT), kind, 'wait');
    lastTry.delete(target.url);
    lastTry.set(target.url, at);
    if (lastTry.size > MAX_REMEMBERED) lastTry.delete(lastTry.keys().next().value);
    busy = true;
    try {
      const build = await importBuild(input);
      const xml = pobXmlOf(build);
      if (!xml) throw noPob(target, kind);
      log('build lab: build lida do site', { kind });
      return xml;
    } catch (err) {
      if (isCopilotError(err)) throw err;
      // FollowError: its message is already in the app's language.
      const reason = typeof err?.code === 'string' && err.code ? err.code : 'error';
      const known = reason !== 'error' && typeof err?.message === 'string' && err.message;
      throw refuse(CODE_OF[reason] || CODES.IMPORT_FAILED, known ? err.message : `The site importer failed: ${err?.message || err}`, kind, reason);
    } finally {
      busy = false;
    }
  };
}

module.exports = { createSiteImporter, SITE_KINDS, NO_POB_KINDS };
