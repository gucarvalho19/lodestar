'use strict';
/**
 * The engine's `importer` inside the app: build links Node alone cannot read (a poe.ninja character, Mobalytics,
 * PoE Vault) go through the readers of the Minha build tab (main/src/follow), and the PoB2 XML they found is what the
 * engine imports. Same closed list of sites, same requests, same User-Agent and same page window as that tab.
 * No require('electron') here: the page window loads it only when a link needs it.
 */
const { CopilotError, CODES, isCopilotError } = require('./errors.cjs');

// What the readers can bring a PoB from. Paste links stay with the engine, except poe.ninja's (below).
const SITE_KINDS = new Set(['ninja', 'mobalytics-build', 'mobalytics-profile', 'poevault-guide']);
// Read by Minha build from the site's own planner data: there is no PoB to import, so no request is made.
const NO_POB_KINDS = new Set(['maxroll-planner', 'maxroll-guide', 'poevault-planner']);
// The gap the Minha build tab keeps between two updates of a poe.ninja character (follow-ipc.cjs REFRESH_GAP_MS).
const SAME_LINK_GAP_MS = 30000;
const MAX_REMEMBERED = 50;

// FollowErrorCode (follow-errors.cjs) → copilot code. The follow code stays in details.reason.
const CODE_OF = {
  'not-found': CODES.NOT_FOUND,
  cancelled: CODES.CANCELLED,
  wait: CODES.RATE_LIMITED,
};

const NO_POB = ['Esse link não traz um Path of Building para o Copiloto calcular. Abra-o na aba Minha build, ou cole o código do PoB2.', 'This link has no Path of Building for the Copilot to calculate. Open it in the My build tab, or paste the PoB2 code.'];
const BUSY = ['Já tem uma build sendo importada. Espere ela terminar.', 'A build is already being imported. Wait for it to finish.'];
const WAIT = ['Esse link acabou de ser importado. Espere alguns segundos para tentar de novo.', 'This link was just imported. Wait a few seconds to try again.'];
const UNSUPPORTED = ['Esse link não é de um site que o app importa.', 'This link is not from a site the app imports.'];

/** True for the links the engine hands to the importer even though it could try them itself. */
function prefersImporter(target) {
  // poe.ninja often answers a plain request with a Cloudflare 403; the reader retries inside the page window.
  return target?.kind === 'paste' && target.sourceKind === 'ninja';
}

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

  function refuse(code, message, kind, reason) {
    log('copiloto: importação por link recusada', { kind: kind || '', reason });
    return new CopilotError(code, message, { ...(kind ? { kind } : {}), reason });
  }

  return async function siteImporter(input) {
    // Classified again here: only the app's own list of sites is ever contacted, whatever the caller passed.
    const target = classifyInput(input);
    const kind = target.kind === 'paste' ? `paste-${target.sourceKind}` : target.kind;
    if (NO_POB_KINDS.has(target.kind)) throw refuse(CODES.IMPORT_FAILED, text(NO_POB), kind, 'no-pob');
    if (target.error || !(SITE_KINDS.has(target.kind) || prefersImporter(target))) throw refuse(CODES.IMPORT_FAILED, text(UNSUPPORTED), kind, 'unsupported');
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
      if (!xml) throw refuse(CODES.IMPORT_FAILED, text(NO_POB), kind, 'no-pob');
      log('copiloto: build lida do site', { kind });
      return xml;
    } catch (err) {
      if (isCopilotError(err)) throw err;
      // FollowError: its message is the one the Minha build tab shows, already in the app's language.
      const reason = typeof err?.code === 'string' && err.code ? err.code : 'error';
      const known = reason !== 'error' && typeof err?.message === 'string' && err.message;
      throw refuse(CODE_OF[reason] || CODES.IMPORT_FAILED, known ? err.message : `The site importer failed: ${err?.message || err}`, kind, reason);
    } finally {
      busy = false;
    }
  };
}

module.exports = { createSiteImporter, prefersImporter, SITE_KINDS, NO_POB_KINDS };
