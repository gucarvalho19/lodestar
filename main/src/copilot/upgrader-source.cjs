'use strict';
/**
 * The Upgrader's builds as the copilot's build source (engine/build-source.cjs lists the methods).
 *
 * What the Upgrader keeps (inherited code, read here; changed only by adding a build or importing a link again):
 * - the list: config.pob.profiles, one entry per build of Upgrader › Minhas builds ({ id, name, sourceKind, xmlPath,
 *   sourceRef, context, meta, updatedAt }). The XML is in <userData>/pob-builds/<id>.xml for imported builds, or
 *   wherever the player's own file is (sourceKind 'xml');
 * - the active build: the followed build of the Minha build tab (config.follow.activeId -> follow/<id>.json), through
 *   its pob.profileId. The page mirrors it into config.pob.activeProfileId.
 *
 * Nothing here deletes a build. A build file that already exists is written again only by updateBuild, through the
 * Upgrader's own import, and only when the app wrote that file (never the player's own file). Everything the app owns is injected
 * (no require('electron')), so this runs in plain Node with fakes:
 *
 * @param {object} o
 * @param {() => object} o.getConfig the app settings (shared.config)
 * @param {(next: object) => void} o.setConfig stores the settings and tells every window (config:changed)
 * @param {() => boolean} [o.isReady] false until the app settings were read from disk
 * @param {string} o.buildsDir the Upgrader builds folder (<userData>/pob-builds)
 * @param {(input: string, profileId: string) => Promise<object>} o.importCode the Upgrader's import
 *   (PobWorker.importCode): writes <buildsDir>/<profileId>.xml and answers { ok, data: { xml_path, source_kind, meta } }
 * @param {() => string} o.activeProfileId profile id of the followed build ('' = none)
 * @param {(profileId: string) => any} o.followProfile what picking a build in Minhas builds does (follow-ipc.cjs)
 * @param {Function} [o.log]
 * @param {() => number} [o.now]
 */
const fs = require('node:fs');
const path = require('node:path');

const NAME_MAX = 50; // same as the Upgrader's own names (pob.service.ts)

function createUpgraderBuildSource({ getConfig, setConfig, isReady = () => true, buildsDir, importCode, activeProfileId, followProfile, log = () => {}, now = Date.now } = {}) {
  if (typeof getConfig !== 'function' || typeof setConfig !== 'function' || !buildsDir) throw new Error('createUpgraderBuildSource needs getConfig, setConfig and buildsDir.');
  const dir = path.resolve(buildsDir);

  function profiles() {
    const list = getConfig()?.pob?.profiles;
    return Array.isArray(list) ? list.filter((p) => p && typeof p.id === 'string' && p.id && typeof p.xmlPath === 'string' && p.xmlPath) : [];
  }

  function newId() {
    const taken = new Set((Array.isArray(getConfig()?.pob?.profiles) ? getConfig().pob.profiles : []).map((p) => p?.id));
    for (let t = now(); ; t++) {
      const id = `pob-${t}`;
      if (!taken.has(id) && !fs.existsSync(path.join(dir, `${id}.xml`))) return id;
    }
  }

  // Same profile the Upgrader's own import adds (PobService.addProfileFromCode).
  function addProfile({ id, name, xmlPath, kind, url, info }) {
    const cfg = getConfig() || {};
    const pob = cfg.pob || {};
    const list = Array.isArray(pob.profiles) ? pob.profiles : [];
    const profile = {
      id,
      name: String(name || 'Build PoB2').trim().slice(0, NAME_MAX) || 'Build PoB2',
      // Never 'xml': that kind means "the player's own file", which the Upgrader does not delete with the build.
      sourceKind: kind === 'pobbin' ? 'pobbin' : 'code',
      xmlPath,
      ...(url ? { sourceRef: String(url).slice(0, 2000) } : {}),
      context: 'MAP',
      meta: { className: info?.class || '', ascendClassName: info?.ascendancy || '', ...(info?.level ? { level: String(info.level) } : {}) },
      updatedAt: now(),
    };
    // The first build turns the comparison on, as in the Upgrader.
    setConfig({ ...cfg, pob: { ...pob, enabled: list.length ? pob.enabled : true, profiles: [...list, profile] } });
    return profile;
  }

  // A file the app wrote into the Upgrader builds folder; the player's own file (sourceKind 'xml') never is.
  function managed(p) {
    if (!p || p.sourceKind === 'xml' || !/\.xml$/i.test(p.xmlPath)) return false;
    return path.dirname(path.resolve(p.xmlPath)).toLowerCase() === dir.toLowerCase();
  }

  return {
    name: 'upgrader',
    ready: () => isReady() === true,

    list() {
      return profiles().map((p) => ({ id: p.id, name: String(p.name || ''), xmlPath: p.xmlPath, sourceKind: p.sourceKind || 'code', managed: managed(p), ...(p.sourceRef ? { sourceUrl: p.sourceRef } : {}) }));
    },

    activeId() {
      const id = String(activeProfileId?.() || '');
      return id && profiles().some((p) => p.id === id) ? id : '';
    },

    async setActive(id) {
      if (!profiles().some((p) => p.id === id)) throw new Error('Build not found in Upgrader › Minhas builds.');
      await followProfile(String(id));
    },

    async importBuild({ xml, name, kind, url, info } = {}) {
      if (typeof importCode !== 'function') throw new Error('The Upgrader import is not available.');
      const id = newId();
      const res = await importCode(String(xml || ''), id);
      if (!res?.ok || !res.data?.xml_path) throw new Error(String(res?.error || 'The Upgrader could not save the build.'));
      const profile = addProfile({ id, name, xmlPath: res.data.xml_path, kind, url, info });
      log('copiloto: build importada para o Upgrader', { id });
      return { id, name: profile.name, xmlPath: profile.xmlPath };
    },

    // The same link imported again: the Upgrader's import writes the new build over the file of that profile. The
    // profile keeps its id, name and link; class, level and date become the new ones.
    async updateBuild({ id, xml, info } = {}) {
      if (typeof importCode !== 'function') throw new Error('The Upgrader import is not available.');
      const profile = profiles().find((p) => p.id === id);
      if (!profile) throw new Error('Build not found in Upgrader › Minhas builds.');
      const stem = path.basename(profile.xmlPath).replace(/\.xml$/i, '');
      if (!managed(profile) || !/^[A-Za-z0-9_-]+$/.test(stem)) throw new Error('This build file is not one the app wrote.');
      const res = await importCode(String(xml || ''), stem);
      if (!res?.ok || !res.data?.xml_path) throw new Error(String(res?.error || 'The Upgrader could not save the build.'));
      if (path.resolve(res.data.xml_path).toLowerCase() !== path.resolve(profile.xmlPath).toLowerCase()) throw new Error('The Upgrader saved the build to another file.');
      const cfg = getConfig() || {};
      const pob = cfg.pob || {};
      const meta = { ...(profile.meta || {}), className: info?.class || '', ascendClassName: info?.ascendancy || '', ...(info?.level ? { level: String(info.level) } : {}) };
      setConfig({ ...cfg, pob: { ...pob, profiles: (Array.isArray(pob.profiles) ? pob.profiles : []).map((p) => (p && p.id === id ? { ...p, meta, updatedAt: now() } : p)) } });
      log('copiloto: build do Upgrader atualizada pelo link', { id });
      return { id, name: profile.name, xmlPath: profile.xmlPath };
    },

    // Only for the one-time migration: it runs before the first list, which is not async.
    addBuild({ xml, name, kind, url, info } = {}) {
      const id = newId();
      fs.mkdirSync(dir, { recursive: true });
      const dest = path.join(dir, `${id}.xml`);
      const tmp = path.join(dir, `.copilot-${process.pid}-${id}.tmp`);
      try {
        fs.writeFileSync(tmp, String(xml || ''), 'utf8');
        fs.renameSync(tmp, dest);
      } catch (err) {
        fs.rmSync(tmp, { force: true });
        throw err;
      }
      const profile = addProfile({ id, name, xmlPath: dest, kind, url, info });
      log('copiloto: build antiga levada ao Upgrader', { id });
      return { id, name: profile.name, xmlPath: dest };
    },
  };
}

module.exports = { createUpgraderBuildSource };
