'use strict';
/**
 * Imported builds and their revisions, as PoB2 XML files:
 *   builds/<id>/meta.json   { id, name, class, ascendancy, level, source, created_at, updated_at, current_revision, revisions[] }
 *   builds/<id>/r<N>.xml    one file per revision, never rewritten
 * A revision is immutable; "restore" adds a new revision with the old content, so history stays linear.
 * Pure Node.js (no Electron).
 */
const crypto = require('node:crypto');
const { CopilotError, CODES } = require('../errors.cjs');

const ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const REV_RE = /^r[1-9]\d{0,5}$/;

function sha256(text) {
  return crypto.createHash('sha256').update(String(text), 'utf8').digest('hex');
}

function slugify(name) {
  const base = String(name || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return base || 'build';
}

function createBuildStore({ store, now = () => new Date() } = {}) {
  if (!store) throw new CopilotError(CODES.INVALID_ARGS, 'createBuildStore needs a json store.');
  const iso = () => now().toISOString();

  const metaPath = (id) => `builds/${id}/meta.json`;
  const xmlRel = (id, rev) => `builds/${id}/${rev}.xml`;

  function checkId(id) {
    if (!ID_RE.test(String(id || ''))) throw new CopilotError(CODES.INVALID_ARGS, `Invalid build id '${id}'.`);
    return String(id);
  }

  function readMeta(id) {
    const meta = store.readJson(metaPath(checkId(id)), null);
    if (!meta || meta.id !== id) throw new CopilotError(CODES.NOT_FOUND, `Build '${id}' not found.`, { build_id: id });
    return meta;
  }

  function writeMeta(meta) {
    store.writeJson(metaPath(meta.id), meta);
    return meta;
  }

  function list() {
    const out = [];
    for (const id of store.list('builds')) {
      if (!ID_RE.test(id)) continue;
      const meta = store.readJson(metaPath(id), null);
      if (meta && meta.id === id) out.push(meta);
    }
    out.sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
    return out;
  }

  /** The meta of a build, or null when there is none (no error). */
  function peek(id) {
    if (!ID_RE.test(String(id || ''))) return null;
    const meta = store.readJson(metaPath(id), null);
    return meta && meta.id === id ? meta : null;
  }

  /** id, exact name (case-insensitive) or a unique id/name prefix, among `all` (default: every saved build). */
  function resolveRef(ref, all = list()) {
    const wanted = String(ref || '').trim();
    if (!wanted) throw new CopilotError(CODES.INVALID_ARGS, 'A build id or name is required.');
    const lower = wanted.toLowerCase();
    const exact = all.find((m) => m.id === wanted) || all.find((m) => String(m.name).toLowerCase() === lower);
    if (exact) return exact;
    const prefix = all.filter((m) => m.id.startsWith(lower) || String(m.name).toLowerCase().startsWith(lower));
    if (prefix.length === 1) return prefix[0];
    if (prefix.length > 1) {
      throw new CopilotError(CODES.CONFLICT, `'${wanted}' matches more than one build.`, { matches: prefix.map((m) => ({ id: m.id, name: m.name })) });
    }
    throw new CopilotError(CODES.NOT_FOUND, `Build '${wanted}' not found.`, { available: all.map((m) => ({ id: m.id, name: m.name })) });
  }

  function newId(name) {
    const base = slugify(name);
    for (let i = 0; i < 20; i++) {
      const id = `${base}-${crypto.randomBytes(3).toString('hex')}`;
      if (!store.exists(metaPath(id))) return id;
    }
    throw new CopilotError(CODES.INTERNAL, 'Could not allocate a build id.');
  }

  function revisionEntry(meta, xml, { label = '', reason = 'import', parent = null } = {}) {
    const n = (meta.revisions.reduce((max, r) => Math.max(max, r.n || 0), 0) || 0) + 1;
    const rev = { id: `r${n}`, n, created_at: iso(), label: String(label || ''), reason: String(reason || ''), parent, sha256: sha256(xml), bytes: Buffer.byteLength(xml, 'utf8') };
    store.writeText(xmlRel(meta.id, rev.id), xml);
    meta.revisions.push(rev);
    meta.current_revision = rev.id;
    meta.updated_at = rev.created_at;
    return rev;
  }

  /** `id` and `upstream` are given for a build that lives in an outside register (engine/build-source.cjs). */
  function create({ xml, name, info = {}, source = {}, id: wantedId, upstream }) {
    const text = String(xml || '');
    if (!text.trim()) throw new CopilotError(CODES.INVALID_ARGS, 'Build XML is empty.');
    const id = wantedId ? checkId(wantedId) : newId(name);
    if (wantedId && store.exists(metaPath(id))) throw new CopilotError(CODES.CONFLICT, `Build '${id}' already exists.`);
    const at = iso();
    const meta = {
      id,
      name: String(name || id),
      class: info.class || '',
      ascendancy: info.ascendancy || '',
      level: Number(info.level) || null,
      target_version: info.target_version || '',
      source: { kind: source.kind || 'unknown', ...(source.url ? { url: source.url } : {}), imported_at: at },
      created_at: at,
      updated_at: at,
      current_revision: null,
      revisions: [],
      ...(upstream ? { upstream } : {}),
    };
    revisionEntry(meta, text, { label: 'import', reason: 'import' });
    return writeMeta(meta);
  }

  function addRevision(id, xml, opts = {}) {
    const meta = readMeta(id);
    const text = String(xml || '');
    if (!text.trim()) throw new CopilotError(CODES.INVALID_ARGS, 'Revision XML is empty.');
    const rev = revisionEntry(meta, text, { parent: meta.current_revision, ...opts });
    if (opts.info) {
      if (opts.info.class) meta.class = opts.info.class;
      if (opts.info.ascendancy) meta.ascendancy = opts.info.ascendancy;
      if (Number(opts.info.level)) meta.level = Number(opts.info.level);
    }
    writeMeta(meta);
    return { meta, revision: rev };
  }

  function getRevision(meta, revId) {
    const wanted = revId ? String(revId) : meta.current_revision;
    if (!REV_RE.test(String(wanted || ''))) throw new CopilotError(CODES.INVALID_ARGS, `Invalid revision id '${revId}'.`);
    const rev = meta.revisions.find((r) => r.id === wanted);
    if (!rev) throw new CopilotError(CODES.NOT_FOUND, `Revision '${wanted}' not found in build '${meta.id}'.`, { revisions: meta.revisions.map((r) => r.id) });
    return rev;
  }

  function xmlPath(id, revId) {
    const meta = readMeta(id);
    const rev = getRevision(meta, revId);
    return store.resolve(xmlRel(meta.id, rev.id));
  }

  function readXml(id, revId) {
    const meta = readMeta(id);
    const rev = getRevision(meta, revId);
    const xml = store.readText(xmlRel(meta.id, rev.id), null);
    if (xml === null) throw new CopilotError(CODES.NOT_FOUND, `Revision file missing for ${meta.id}/${rev.id}.`);
    return { meta, revision: rev, xml };
  }

  function rename(id, name) {
    const meta = readMeta(id);
    meta.name = String(name || meta.name);
    meta.updated_at = iso();
    return writeMeta(meta);
  }

  /** Changes meta fields that are not part of the history (name, upstream link) without touching updated_at. */
  function patch(id, fields) {
    return writeMeta({ ...readMeta(id), ...fields, id });
  }

  function remove(id) {
    readMeta(id);
    store.remove(`builds/${checkId(id)}`);
    return true;
  }

  return { list, get: readMeta, peek, patch, writeMeta, resolveRef, create, addRevision, getRevision, xmlPath, readXml, rename, remove };
}

module.exports = { createBuildStore, sha256, slugify };
