'use strict';
// poe.ninja character page → the character's PoB export (one stage). Plain requests get a Cloudflare 403, so the page window asks.
const { buildFromPobText } = require('./import-paste.cjs');
const { statusError } = require('./import-net.cjs');
const { fail } = require('./follow-errors.cjs');

function modelPath(target) {
  const e = encodeURIComponent;
  return `/api/protected/characters/poe2/profile/characters/${e(target.account)}/${e(target.league)}/${e(target.character)}/model/1`;
}

// model = the JSON of the character model endpoint.
function buildFromNinjaModel(model, opts = {}) {
  const code = model?.charModel?.pathOfBuildingExport;
  if (typeof code !== 'string' || !code.trim()) fail('not-found');
  return buildFromPobText(code, { ...opts, sourceKind: 'ninja' });
}

async function importNinja(target, opts, deps) {
  const res = await deps.pageFetch('ninja', target.url, modelPath(target));
  if (res.status !== 200) fail(statusError(res.status));
  let json;
  try {
    json = JSON.parse(res.body);
  } catch {
    fail('invalid');
  }
  return buildFromNinjaModel(json, {
    ...opts,
    name: opts.name || target.character,
    sourceUrl: target.url,
  });
}

Object.assign(exports, { modelPath, buildFromNinjaModel, importNinja });
