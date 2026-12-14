'use strict';
/**
 * Link between the copilot's build store and an outside build register (the "build source"; in the app, the
 * Upgrader: main/src/copilot/upgrader-source.cjs). With a source, the list of builds and the active build are the
 * source's; the copilot keeps only what is its own, under the same id:
 *
 *   builds/<id>/meta.json   as in store/build-store.cjs, plus upstream { source, build_id, path, mtime_ms, size, sha256 }
 *   builds/<id>/r<N>.xml    working copies. r1 is the source file as first seen; a later change of the source file
 *                           becomes a new revision (reason 'upgrader') and the current one. Older revisions stay.
 *
 * The source file is only read here, never written. A build that leaves the source keeps its folder on disk, but it is no
 * longer listed or resolved (an orphan).
 *
 * A build source is an object with:
 *   name              short label ('upgrader')
 *   ready()           false while the register cannot be read yet (optional; default true)
 *   list()            [{ id, name, xmlPath, sourceKind?, sourceUrl?, managed? }] (managed: the register wrote the file)
 *   activeId()        id of the active build, or ''
 *   setActive(id)     async; makes it the active build of the register
 *   importBuild(b)    async; adds a build the way the register's own import does: { xml, name, kind, url, info } -> { id }
 *   updateBuild(b)    async, optional; the link of a build imported again: { id, xml, info } written over the file of
 *                     that build (managed ones only). The engine then sees a changed source file, as below
 *   addBuild(b)       sync; same input, used once by the migration of the copilot's old own builds -> { id, xmlPath }
 *
 * Pure Node.js (no Electron).
 */
const fs = require('node:fs');
const { CopilotError, CODES } = require('../errors.cjs');
const { sha256 } = require('../store/build-store.cjs');
const { isPobXml } = require('../../pob/pob-build-data.cjs');

const ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const MAX_XML_BYTES = 16 * 1024 * 1024; // same cap as the Upgrader (pob-ipc.cjs MAX_BUILD_BYTES)
const MIGRATION_FILE = 'upgrader-migration.json';

/** The copilot id of a source build: its own id when it fits the store's id format, else a stable hash of it. */
function copilotIdOf(sourceId) {
  const id = String(sourceId || '');
  return ID_RE.test(id) ? id : `u-${sha256(id).slice(0, 16)}`;
}

// The same build saved by two importers differs only in line ends and outer blanks.
const contentHash = (xml) => sha256(String(xml).replace(/\r\n/g, '\n').trim());

/** Ids of the old own builds already taken to a build source (they must not show up a second time). */
function migratedIds(store) {
  const state = store.readJson(MIGRATION_FILE, null);
  return new Set(Object.keys(state?.items || {}));
}

function createSourceLink({ store, builds, source, infoFromXml, log = () => {}, now = () => new Date() }) {
  if (!source || typeof source.list !== 'function' || typeof source.activeId !== 'function') {
    throw new CopilotError(CODES.INVALID_ARGS, 'A build source needs list() and activeId().');
  }
  const label = String(source.name || 'source');
  const iso = () => now().toISOString();
  const ready = () => (typeof source.ready === 'function' ? source.ready() === true : true);
  let migrationChecked = false;

  function entries() {
    try {
      return (source.list() || []).filter((e) => e && typeof e.id === 'string' && e.id && typeof e.xmlPath === 'string' && e.xmlPath);
    } catch (err) {
      log('copilot builds: source list failed', { source: label, error: String(err?.message || err) });
      return [];
    }
  }

  /** { xml, mtimeMs, size } of a source file; null when it is missing, too big, half written or not a PoB build. */
  function readSourceFile(file) {
    try {
      const st = fs.statSync(file);
      if (!st.isFile() || st.size > MAX_XML_BYTES) return null;
      const xml = fs.readFileSync(file, 'utf8');
      if (!isPobXml(xml) || !/<\/PathOfBuilding2?>\s*$/.test(xml)) return null;
      return { xml, mtimeMs: st.mtimeMs, size: st.size };
    } catch {
      return null;
    }
  }

  const upstreamOf = (entry, file) => ({ source: label, build_id: entry.id, path: entry.xmlPath, mtime_ms: file.mtimeMs, size: file.size, sha256: sha256(file.xml) });

  /** The copilot meta of one source build, created or refreshed from its file; null when there is nothing to show. */
  function syncOne(entry) {
    const id = copilotIdOf(entry.id);
    let meta = builds.peek(id);
    if (!meta) {
      const file = readSourceFile(entry.xmlPath);
      if (!file) return null;
      return builds.create({
        id,
        xml: file.xml,
        name: entry.name || id,
        info: infoFromXml(file.xml),
        source: { kind: entry.sourceKind || label, url: entry.sourceUrl },
        upstream: upstreamOf(entry, file),
      });
    }
    const up = meta.upstream || {};
    let stat = null;
    try {
      stat = fs.statSync(entry.xmlPath);
    } catch {
      /* the file is gone for now: the revisions already kept still work */
    }
    if (stat && (stat.mtimeMs !== up.mtime_ms || stat.size !== up.size || entry.xmlPath !== up.path || entry.id !== up.build_id)) {
      const file = readSourceFile(entry.xmlPath);
      if (file) {
        const next = upstreamOf(entry, file);
        // Compared with the file as last seen, not with the current revision: the copilot's own edits are not "changes".
        const known = up.sha256 || meta.revisions.find((r) => r.id === meta.current_revision)?.sha256;
        if (next.sha256 !== known) {
          meta = builds.addRevision(id, file.xml, { label: `updated in ${label}`, reason: 'upgrader', info: infoFromXml(file.xml) }).meta;
          log('copilot builds: source file changed, new revision', { build: id, revision: meta.current_revision });
        }
        meta = builds.patch(id, { upstream: next });
      }
    }
    if (entry.name && entry.name !== meta.name) meta = builds.patch(id, { name: entry.name });
    return meta;
  }

  /** Every build of the source as copilot metas (newest first). Runs the one-time migration before the first list. */
  function sync() {
    if (!ready()) return [];
    migrate();
    const out = [];
    const seen = new Set();
    for (const entry of entries()) {
      const id = copilotIdOf(entry.id);
      if (seen.has(id)) continue;
      seen.add(id);
      try {
        const meta = syncOne(entry);
        if (meta) out.push(meta);
      } catch (err) {
        log('copilot builds: source build skipped', { build: id, error: String(err?.message || err) });
      }
    }
    out.sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
    return out;
  }

  function activeId() {
    if (!ready()) return null;
    try {
      const id = String(source.activeId() || '');
      return id ? copilotIdOf(id) : null;
    } catch {
      return null;
    }
  }

  /** The source's id of a copilot build (they differ only when the source id does not fit the store's format). */
  const sourceIdOf = (meta) => String(meta?.upstream?.build_id || meta?.id || '');

  // ---- one-time migration of the copilot's old own builds ----------------------------------------------------------
  function copyBuild(legacy, id, entry, file) {
    for (const rev of legacy.revisions) {
      const xml = store.readText(`builds/${legacy.id}/${rev.id}.xml`, null);
      if (xml === null) throw new CopilotError(CODES.NOT_FOUND, `Revision file missing for ${legacy.id}/${rev.id}.`);
      store.writeText(`builds/${id}/${rev.id}.xml`, xml);
    }
    return builds.writeMeta({ ...legacy, id, name: entry.name || legacy.name, upstream: upstreamOf(entry, file), migrated_from: legacy.id });
  }

  function movePlans(fromId, toId) {
    let moved = 0;
    for (const f of store.list('plans')) {
      if (!f.endsWith('.json')) continue;
      const plan = store.readJson(`plans/${f}`, null);
      if (!plan || plan.build?.id !== fromId) continue;
      store.writeJson(`plans/${f}`, { ...plan, build: { ...plan.build, id: toId, migrated_from: fromId } });
      moved++;
    }
    return moved;
  }

  /**
   * Takes each old own build (a builds/<id> folder with no upstream) to the source, once. A source build with the same
   * content is reused instead of adding a second one. The old folder is left as it was; the linked copy has every
   * revision. Each build is recorded as soon as it is done, so a run cut short picks up where it stopped.
   */
  function migrate() {
    if (migrationChecked || !ready()) return null;
    migrationChecked = true;
    const state = store.readJson(MIGRATION_FILE, null) || { v: 1, items: {} };
    if (state.done_at) return state;
    state.items = state.items || {};
    const current = entries();
    const linked = new Set(current.map((e) => copilotIdOf(e.id)));
    const legacy = builds.list().filter((m) => !m.upstream && !linked.has(m.id) && !state.items[m.id]);
    const taken = new Set(Object.values(state.items).map((i) => i.build_id));
    const fileHashes = new Map();
    const hashOfEntry = (e) => {
      if (!fileHashes.has(e.id)) {
        const f = readSourceFile(e.xmlPath);
        fileHashes.set(e.id, f ? contentHash(f.xml) : null);
      }
      return fileHashes.get(e.id);
    };
    for (const meta of legacy.reverse()) {
      try {
        const revs = meta.revisions.slice().sort((a, b) => (a.n || 0) - (b.n || 0));
        if (!revs.length) throw new CopilotError(CODES.NOT_FOUND, 'Build has no revision.');
        const xmlOf = (rev) => store.readText(`builds/${meta.id}/${rev.id}.xml`, null);
        const hashes = new Set(revs.map((r) => xmlOf(r)).filter((x) => x !== null).map(contentHash));
        const same = current.filter((e) => hashOfEntry(e) && hashes.has(hashOfEntry(e)));
        let entry = same.find((e) => !taken.has(copilotIdOf(e.id)) && !builds.peek(copilotIdOf(e.id)));
        let created = false;
        if (!entry && same.length && revs.length === 1) {
          // A second copy of a build already linked, with nothing of its own: nothing to take.
          state.items[meta.id] = { duplicate_of: copilotIdOf(same[0].id), at: iso() };
          store.writeJson(MIGRATION_FILE, state);
          continue;
        }
        if (!entry) {
          if (typeof source.addBuild !== 'function') throw new CopilotError(CODES.UNAVAILABLE, 'The build source cannot add builds.');
          // The build the player imported (r1) is what goes to the register; later revisions stay copilot working copies.
          const xml = xmlOf(revs[0]);
          if (xml === null) throw new CopilotError(CODES.NOT_FOUND, `Revision file missing for ${meta.id}/${revs[0].id}.`);
          const added = source.addBuild({ xml, name: meta.name, kind: meta.source?.kind, url: meta.source?.url, info: { class: meta.class, ascendancy: meta.ascendancy, level: meta.level } });
          entry = { id: added.id, xmlPath: added.xmlPath, name: added.name || meta.name };
          current.push(entry);
          created = true;
        }
        const file = readSourceFile(entry.xmlPath);
        if (!file) throw new CopilotError(CODES.NOT_FOUND, 'The build file in the register could not be read.');
        const id = copilotIdOf(entry.id);
        copyBuild(meta, id, entry, file);
        taken.add(id);
        const plans = movePlans(meta.id, id);
        state.items[meta.id] = { build_id: id, source_id: entry.id, created, plans, at: iso() };
        store.writeJson(MIGRATION_FILE, state);
        log('copilot builds: old build taken to the source', { from: meta.id, to: id, created });
      } catch (err) {
        // Not recorded: the next start tries this one again.
        state.failed = true;
        log('copilot builds: migration of one build failed', { build: meta.id, error: String(err?.message || err) });
      }
    }
    if (state.failed) delete state.failed;
    else state.done_at = iso();
    state.source = label;
    store.writeJson(MIGRATION_FILE, state);
    return state;
  }

  return { name: label, ready, sync, activeId, sourceIdOf, migrate };
}

module.exports = { createSourceLink, copilotIdOf, contentHash, migratedIds, MIGRATION_FILE, MAX_XML_BYTES };
