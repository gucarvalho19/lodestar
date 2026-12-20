'use strict';
/**
 * The test calculation a managed PoB2 version must pass before it becomes the one in use (pob-managed.cjs, D36).
 *
 * A PoB2 host process of its own (not the engine's: the version in use keeps answering) starts PoB2 headless in the
 * new folder, loads one build and reads the numbers back. It runs exactly what the engine runs afterwards: the Lua
 * files of that folder through its lua51.dll. The process is stopped before this answers, so the folder is free.
 *
 * The build: the player's active one when the app has it (buildFile), else a level 1 character written here. Both
 * are only read; nothing is saved.
 */
const fs = require('node:fs');
const path = require('node:path');

const TIMEOUT_MS = 180_000;

/** An empty character: no items, no passives, no gems. PoB2 gives it the base life of its class and level. */
const EMPTY_BUILD = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
	<Build level="1" className="Warrior" ascendClassName="None" targetVersion="0_1" mainSocketGroup="1" viewMode="TREE">
	</Build>
	<Skills activeSkillSet="1" defaultGemLevel="normalMaximum" defaultGemQuality="0" sortGemsByDPS="true">
		<SkillSet id="1"/>
	</Skills>
	<Items activeItemSet="1">
		<ItemSet id="1" useSecondWeaponSet="nil"/>
	</Items>
	<Config/>
</PathOfBuilding2>
`;

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Life out of whatever shape the host gives the numbers in (metrics by PoB2 name, or the normalized block). */
function lifeOf(build) {
  const b = build && typeof build === 'object' ? build : {};
  const m = b.metrics && typeof b.metrics === 'object' ? b.metrics : {};
  return num(m.Life) ?? num(m.life) ?? num(b.normalized?.life) ?? num(b.normalized?.defence?.life) ?? null;
}

/**
 * @param {object} o
 * @param {string} o.workDir a folder for the test host's files (and the written empty build)
 * @param {Function} [o.buildFile] () => path of a build XML to try (the player's active build), or ''
 * @param {Function} [o.createWorker] (dir, log) => a PobWorker-like object (tests)
 * @returns {(folder: string, version: string) => Promise<{ ok: boolean, error?: string, life?: number, build?: string, ms?: number }>}
 */
function createSmokeTest({ workDir, log = () => {}, buildFile = () => '', createWorker } = {}) {
  const make = createWorker || ((dir, logFn) => new (require('./pob-worker.cjs').PobWorker)(dir, logFn));
  return async function smokeTest(folder, version) {
    const t0 = Date.now();
    fs.mkdirSync(workDir, { recursive: true });
    const candidates = [];
    try {
      const own = String(buildFile() || '');
      if (own && fs.existsSync(own)) candidates.push(['active', own]);
    } catch {
      /* no active build: the empty character is enough */
    }
    const empty = path.join(workDir, 'smoke-build.xml');
    fs.writeFileSync(empty, EMPTY_BUILD, 'utf8');
    candidates.push(['empty', empty]);

    const worker = make(workDir, log);
    let last = 'no build could be loaded';
    try {
      for (const [kind, file] of candidates) {
        const reply = await worker.request('load_build', { pob_path: folder, build_path: file, context: 'MAP' }, TIMEOUT_MS);
        if (!reply?.ok) {
          last = `${reply?.code || 'ERROR'}: ${String(reply?.error || '').split('\n')[0]}`;
          // The folder itself does not start: the other build would fail the same way.
          if (['POB_BOOT_FAILED', 'POB_PATH_INVALID', 'WORKER_UNHEALTHY', 'POB_FIRST_RUN'].includes(reply?.code)) break;
          continue;
        }
        const life = lifeOf(reply.data?.build);
        if (life !== null && life > 0) {
          log('pob2 gerenciado: cálculo de teste passou', { version, build: kind, life, ms: Date.now() - t0 });
          return { ok: true, life, build: kind, ms: Date.now() - t0 };
        }
        last = 'PoB2 loaded the build but returned no life value';
      }
      log('pob2 gerenciado: cálculo de teste falhou', { version, error: last });
      return { ok: false, error: last, ms: Date.now() - t0 };
    } catch (err) {
      return { ok: false, error: String(err?.message || err), ms: Date.now() - t0 };
    } finally {
      try {
        await worker.shutdown();
      } catch {
        /* the host is gone either way */
      }
    }
  };
}

module.exports = { createSmokeTest, EMPTY_BUILD, lifeOf };
