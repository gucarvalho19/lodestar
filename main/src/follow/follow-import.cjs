'use strict';
// Pasted text → followed build, picking the reader for each site. deps are swapped in tests (no network there).
const { classifyInput } = require('./import-input.cjs');
const { fail } = require('./follow-errors.cjs');
const paste = require('./import-paste.cjs');
const ninja = require('./import-ninja.cjs');
const maxroll = require('./import-maxroll.cjs');
const mobalytics = require('./import-mobalytics.cjs');
const poevault = require('./import-poevault.cjs');

function defaultDeps() {
  const net = require('./import-net.cjs');
  const page = require('./page-window.cjs');
  const store = require('./follow-store.cjs');
  return {
    fetchText: net.fetchText,
    fetchJson: net.fetchJson,
    pageFetch: page.pageFetch,
    pageCapture: page.pageCapture,
    newId: store.newId,
    now: Date.now,
  };
}

// Same sources without ever showing a site window (the check-on-start runs on its own).
function silentDeps() {
  const base = defaultDeps();
  return {
    ...base,
    pageFetch: (site, url, path) => base.pageFetch(site, url, path, { silent: true }),
    pageCapture: (site, url, opts) => base.pageCapture(site, url, { ...opts, silent: true }),
  };
}

async function importBuild(input, deps = defaultDeps()) {
  const target = classifyInput(input);
  if (target.error) fail(target.error);
  const opts = { id: deps.newId(), importedAt: deps.now() };
  let build;
  switch (target.kind) {
    case 'pob-code':
      build = paste.buildFromPobText(target.code, { ...opts, sourceKind: 'pob' });
      break;
    case 'pob-xml':
      build = paste.buildFromPobText(target.xml, { ...opts, sourceKind: 'pob' });
      break;
    case 'paste':
      build = await paste.importPaste(target, opts, deps);
      break;
    case 'ninja':
      build = await ninja.importNinja(target, opts, deps);
      break;
    case 'maxroll-planner':
    case 'maxroll-guide':
      build = await maxroll.importMaxroll(target, opts, deps);
      break;
    case 'mobalytics-build':
    case 'mobalytics-profile':
      build = await mobalytics.importMobalytics(target, opts, deps);
      break;
    case 'poevault-guide':
      build = await poevault.importPoeVault(target, opts, deps);
      break;
    case 'poevault-planner':
      build = await poevault.importPoeVaultPlanner(target, opts, deps);
      break;
    default:
      fail('unsupported');
  }
  // A build with nothing to show (no gems, tree, items or notes) is not worth following.
  if (!build?.stages?.length) fail('invalid');
  return build;
}

Object.assign(exports, { importBuild, silentDeps });
