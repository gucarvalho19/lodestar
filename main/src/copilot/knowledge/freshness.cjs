'use strict';
/**
 * How up to date the knowledge base is: one state that puts side by side the game patches known (knowledge/patches.cjs),
 * the player's Path of Building 2 against the newest published one (knowledge/pob-release.cjs) and the game data
 * export (knowledge/repoe.cjs), and says which game patches came out AFTER the player's PoB2 (changes the
 * calculation engine may not reflect yet).
 *
 * - It checks when the app opens with the Build Lab on, again every few hours while it stays open, and when the
 *   player clicks "check now". The "keep the base up to date" switch turns the background checks off: then no request
 *   leaves this service unless the player clicks.
 * - Every request is a fixed address or a fixed listing with the app's own User-Agent; nothing about the build or the
 *   player goes out. Each source keeps its own limits; a source that is turned off is not asked. The official forum
 *   (knowledge/forum.cjs, D37) is the exception in who asks: Firecrawl reads it, with the player's key, and each page
 *   costs the player a credit; without the key nothing is asked.
 * - A failure never breaks anything: the source stays "not checked", with the reason, and what was saved still counts.
 * - It only reports. It downloads patch notes to the player's cache; it never downloads or updates PoB2.
 * Pure Node.js (no Electron); every service is injected.
 */
const path = require('node:path');
const { readJson, writeJsonAtomic } = require('./json-store.cjs');
const { compareGameVersions } = require('./patches.cjs');
const { compareVersions, parseVersion } = require('../../pob/pob-versions.cjs');

const FORMAT = 1;
/** With the app open, the sources are checked again after this long. */
const INTERVAL_MS = 6 * 3600_000;
/** When the app opens, a check runs only if the last one is older than this (opening the app often asks nothing). */
const OPEN_INTERVAL_MS = 3600_000;
/** How often the timer looks whether a check is due. */
const TICK_MS = 30 * 60_000;
/** A source whose last good check is older than this is shown as old. */
const STALE_MS = 26 * 3600_000;
const REPOE_FORCE_GAP_MS = 5 * 60_000;

const iso = (ms) => (Number.isFinite(ms) ? new Date(ms).toISOString() : null);
const day = (isoText) => (typeof isoText === 'string' ? isoText.slice(0, 10) : null);

/**
 * @param {object} o
 * @param {string} [o.dataDir] data folder (userData in the app); the state goes to <dataDir>/copilot/freshness.json
 * @param {object} [o.patches] knowledge/patches.cjs
 * @param {object} [o.pobRelease] knowledge/pob-release.cjs
 * @param {object} [o.repoe] knowledge/repoe.cjs
 * @param {() => ({ version: string|null, date: string|null }|null)} [o.pobInfo] the player's PoB2 (version and release date)
 * @param {boolean|(() => boolean)} [o.enabled] the "keep the base up to date" switch (background checks)
 * @param {() => boolean} [o.active] background checks run only while this answers true (the Build Lab is on)
 */
function createFreshness({
  dataDir,
  patches = null,
  pobRelease = null,
  repoe = null,
  pobInfo = () => null,
  enabled = true,
  active = () => true,
  log = () => {},
  now = () => Date.now(),
  intervalMs = INTERVAL_MS,
  openIntervalMs = OPEN_INTERVAL_MS,
  tickMs = TICK_MS,
  timers = { setInterval, clearInterval },
} = {}) {
  const file = dataDir ? path.join(dataDir, 'copilot', 'freshness.json') : null;
  let saved = null;
  let running = null;
  let timer = null;
  let ticked = false;
  let repoeForcedAt = 0;
  const listeners = new Set();

  const flag = (v, fallback) => {
    try {
      return (typeof v === 'function' ? v() : v) !== false;
    } catch {
      return fallback;
    }
  };
  const isOn = () => flag(enabled, true);
  const isActive = () => flag(active, false);

  function read() {
    if (saved) return saved;
    const disk = file ? readJson(file) : null;
    saved = disk && disk.v === FORMAT ? disk : { v: FORMAT, checked_at: 0, attempted_at: 0, ack: { game: null, pob: null } };
    saved.ack = saved.ack && typeof saved.ack === 'object' ? saved.ack : { game: null, pob: null };
    return saved;
  }

  function save() {
    if (!file) return;
    try {
      writeJsonAtomic(file, saved);
    } catch (err) {
      log('frescor: estado não gravado', { msg: err.message });
    }
  }

  const localPob = () => {
    try {
      const p = pobInfo();
      return p && parseVersion(p.version) ? { version: String(p.version), date: /^\d{4}-\d{2}-\d{2}$/.test(String(p.date || '')) ? p.date : null } : null;
    } catch {
      return null;
    }
  };

  const isStale = (checkedAt) => {
    const t = Date.parse(checkedAt || '');
    return Number.isFinite(t) && now() - t > STALE_MS;
  };

  /** 'after' | 'same_day' | 'before' | 'unknown': a patch release date against the release date of the player's PoB2. */
  function relationOf(releaseDate, pob = localPob()) {
    if (!pob?.date || !/^\d{4}-\d{2}-\d{2}$/.test(String(releaseDate || ''))) return 'unknown';
    return releaseDate > pob.date ? 'after' : releaseDate === pob.date ? 'same_day' : 'before';
  }

  /** A patch as the lists of this state name it: with the source its date and text come from ('forum' or 'wiki'). */
  const patchRef = (v) => ({ version: v.version, ...(v.kind === 'hotfix' ? { kind: 'hotfix' } : {}), release_date: v.release_date, url: v.url, ...(v.source ? { source: v.source } : {}) });

  /**
   * The patches that are not older than the player's PoB2, newest first. Dates are calendar days, so a patch of the
   * same day is listed apart (`same_day`): it may or may not be in that PoB2. A patch without a known date that is
   * newer than every patch known to be older counts too (`date_unknown`).
   */
  function patchesAfter(versions, pob) {
    if (!pob?.date || !versions.length) return null;
    const out = [];
    for (const v of versions) {
      const rel = relationOf(v.release_date, pob);
      if (rel === 'before') break;
      out.push({ ...patchRef(v), relation: rel === 'unknown' ? 'date_unknown' : rel });
    }
    return { basis: { pob_version: pob.version, pob_date: pob.date }, patches: out };
  }

  /** The whole state, from what is saved: asks nothing. `changeLines` is how much of the PoB2 changelog goes along. */
  function state({ changeLines = 8 } = {}) {
    const st = read();
    const pob = localPob();

    // --- game: the patch list ---
    const snap = patches?.snapshot?.() || null;
    const versions = snap?.versions || [];
    // The game has no local copy to compare: "current" means the list of patches was read and is not old. What was
    // saved keeps answering with the source turned off (`latest` stays), but nothing new is asked.
    let game;
    if (!snap) game = { status: 'off', reason: 'UNAVAILABLE' };
    else if (!snap.enabled) game = { status: 'off', reason: 'SOURCE_OFF' };
    else if (!versions.length) game = { status: 'unknown', reason: snap.last_error?.code || 'NEVER_CHECKED' };
    else game = { status: 'current', reason: snap.last_error?.code || null };
    game = {
      ...game,
      latest: versions.length ? patchRef(versions[0]) : null,
      stale: versions.length > 0 && isStale(snap.checked_at),
      patches_known: versions.length,
      notes_saved: snap?.notes_saved || 0,
      checked_at: snap?.checked_at || null,
      error: snap?.last_error || null,
      source: snap?.source || null,
      license: snap?.license || null,
      // The official forum (D37), when the service has it: switch, key, what it cost and whether it is paused.
      forum: snap?.forum
        ? {
            enabled: !!snap.forum.enabled,
            switch: !!snap.forum.switch,
            key: !!snap.forum.key,
            reason: snap.forum.reason || null,
            posts: snap.forum.posts || 0,
            notes_saved: snap.forum.notes_saved || 0,
            checked_at: snap.forum.checked_at || null,
            error: snap.forum.last_error || null,
            blocked_until: snap.forum.blocked_until || null,
            blocked_reason: snap.forum.blocked_reason || null,
            usage: snap.forum.usage || null,
            list_interval_hours: snap.forum.list_interval_hours || null,
            url: snap.forum.url || null,
            source: snap.forum.source || null,
          }
        : null,
    };

    // --- PoB2: the player's folder against the newest published ---
    const pub = pobRelease?.latest?.() || null;
    let pobStatus = 'unknown';
    let pobReason = null;
    if (!pob) pobReason = 'NO_POB';
    else if (!pub?.version) pobReason = pub?.last_error?.code || (pobRelease ? 'NEVER_CHECKED' : 'UNAVAILABLE');
    else pobStatus = compareVersions(pub.version, pob.version) > 0 ? 'behind' : 'current';
    const pobOut = {
      status: pobStatus,
      reason: pobReason || (pobStatus !== 'unknown' ? pub?.last_error?.code || null : null),
      stale: !!pub?.version && isStale(pub.checked_at),
      local: pob,
      latest: pub?.version ? { version: pub.version, date: pub.date, url: pub.url } : null,
      checked_at: pub?.checked_at || null,
      error: pub?.last_error || null,
      changes: pob && pobStatus === 'behind' ? pobRelease.changesSince(pob.version, { maxLines: changeLines }) : [],
      source: pub?.source || null,
    };

    // --- game data export (RePoE): the tables saved here against the export published ---
    let repoeOut;
    const rs = repoe?.status?.() || null;
    if (!rs || rs.enabled === false) repoeOut = { status: 'off', reason: rs ? 'SOURCE_OFF' : 'UNAVAILABLE', stale: false, local: null, latest: null, checked_at: null, error: null };
    else {
      const tables = Object.values(rs.tables || {});
      const localVersions = [...new Set(tables.map((t) => t.game_version).filter(Boolean))];
      const status = !rs.game_version ? 'unknown' : localVersions.some((v) => v !== rs.game_version) ? 'behind' : 'current';
      repoeOut = {
        status,
        reason: status === 'unknown' ? rs.last_error?.code || 'NEVER_CHECKED' : rs.last_error?.code || null,
        stale: !!rs.game_version && isStale(rs.version_checked_at),
        // Tables are downloaded when a tool asks: none saved yet is not "behind".
        local: { versions: localVersions, tables: tables.length },
        latest: rs.game_version ? { version: rs.game_version } : null,
        checked_at: rs.version_checked_at || null,
        error: rs.last_error ? { code: rs.last_error.code, at: rs.last_error.at } : null,
      };
    }

    // --- what is new since the player last looked ---
    const newPatches = st.ack.game && versions.length ? versions.filter((v) => compareGameVersions(v.version, st.ack.game) > 0).map((v) => patchRef(v)) : [];
    const newPob = pobStatus === 'behind' && pub.version !== st.ack.pob ? { local: pob.version, latest: pub.version, date: pub.date, url: pub.url } : null;

    const on = isOn();
    const last = Math.max(st.attempted_at || 0, 0);
    return {
      enabled: on,
      active: isActive(),
      checking: !!running,
      checked_at: iso(st.checked_at || NaN),
      next_check_at: on && isActive() ? iso((last || now()) + (last ? intervalMs : 0)) : null,
      interval_hours: Math.round((intervalMs / 3600_000) * 10) / 10,
      game,
      pob: pobOut,
      repoe: repoeOut,
      patches_after_pob: patchesAfter(versions, pob),
      recent_patches: versions.slice(0, 5).map((v) => ({ ...patchRef(v), relation: relationOf(v.release_date, pob) })),
      announcements: snap
        ? { enabled: snap.announcements.enabled, items: snap.announcements.items.slice(0, 5), fetched_at: snap.announcements.fetched_at, error: snap.announcements.last_error, source: snap.announcements.source }
        : { enabled: false, items: [], fetched_at: null, error: null, source: null },
      notice: newPatches.length || newPob ? { patches: newPatches.slice(0, 8), pob: newPob } : null,
    };
  }

  /**
   * Asks every source that is on. `manual` (the player clicked) asks again even when the last answer is recent, within
   * each source's own minimum pause. One run at a time; resolves to the new state, never rejects.
   */
  function check({ manual = false, signal } = {}) {
    running ||= (async () => {
      const st = read();
      st.attempted_at = now();
      save();
      try {
        if (patches?.refresh) {
          const r = await patches.refresh({ force: manual, signal });
          if (r.added?.length || r.downloaded?.length) log('frescor: notas de patch', { added: (r.added || []).join(','), downloaded: (r.downloaded || []).join(',') });
          if (r.forum && !r.forum.ok) log('frescor: fórum oficial não lido', { code: r.forum.error?.code, reason: r.forum.error?.reason });
        }
        if (pobRelease?.check) await pobRelease.check({ force: manual, signal });
        if (repoe?.refreshVersion && repoe.isEnabled?.() !== false) {
          const force = manual && now() - repoeForcedAt >= REPOE_FORCE_GAP_MS;
          if (force) repoeForcedAt = now();
          await repoe.refreshVersion({ force, signal }).catch(() => {});
        }
      } catch (err) {
        log('frescor: conferência falhou', { msg: String(err?.message || err).slice(0, 160) });
      }
      st.checked_at = now();
      // The first list ever seen is the starting point, not news.
      if (!st.ack.game) st.ack.game = patches?.snapshot?.().versions?.[0]?.version || null;
      save();
    })().finally(() => {
      running = null;
      const s = state();
      for (const fn of listeners) {
        try {
          fn(s);
        } catch {
          /* a listener never breaks the check */
        }
      }
    });
    return running.then(() => state());
  }

  /** Runs a check when one is due. Does nothing with the switch off or while the Build Lab is off. */
  function tick() {
    if (!isOn() || !isActive() || running) return false;
    const since = now() - (read().attempted_at || 0);
    const due = since >= (ticked ? intervalMs : openIntervalMs);
    ticked = true;
    if (due) void check();
    return due;
  }

  /** Starts the background checks (safe to call often): one look now, then one every tick. */
  function start() {
    if (!timer) {
      timer = timers.setInterval(tick, tickMs);
      timer?.unref?.();
    }
    return tick();
  }

  function stop() {
    if (timer) timers.clearInterval(timer);
    timer = null;
  }

  /** The player saw the notice: what is newest now stops being news. */
  function dismissNotice() {
    const st = read();
    const s = state();
    if (s.game.latest) st.ack.game = s.game.latest.version;
    if (s.pob.latest) st.ack.pob = s.pob.latest.version;
    save();
    return state();
  }

  /**
   * One short paragraph for the model, written into <app_context> of the message being sent (never stored): the
   * newest game patch known, the player's PoB2, and the patches that came out after it. From what is saved: asks
   * nothing. null when nothing is known yet.
   */
  function contextNote() {
    let s;
    try {
      s = state({ changeLines: 0 });
    } catch {
      return null;
    }
    const parts = [];
    if (s.game.latest) {
      parts.push(
        `Newest game patch known: ${s.game.latest.version} (${s.game.latest.release_date ? `released ${s.game.latest.release_date}` : 'release date unknown'}; patch list checked ${day(s.game.checked_at) || 'at an unknown date'}).` +
          (s.game.stale ? ' That list is old: a newer patch may exist.' : ''),
      );
    }
    if (s.pob.local) {
      parts.push(
        `The player's Path of Building 2 is ${s.pob.local.version}${s.pob.local.date ? ` (released ${s.pob.local.date})` : ''}.` +
          (s.pob.status === 'behind' ? ` PoB2 ${s.pob.latest.version}${s.pob.latest.date ? ` (${s.pob.latest.date})` : ''} is published and not installed here.` : ''),
      );
    }
    const rel = s.patches_after_pob;
    if (rel) {
      const name = (p) => `${p.version}${p.release_date ? ` (${p.release_date})` : ''}`;
      const after = rel.patches.filter((p) => p.relation !== 'same_day');
      const same = rel.patches.filter((p) => p.relation === 'same_day');
      const listed = (list) => list.slice(0, 8).map(name).join(', ') + (list.length > 8 ? ` and ${list.length - 8} more` : '');
      if (after.length || same.length) {
        parts.push(
          (after.length ? `Game patches released after this PoB2: ${listed(after)}.` : '') +
            (same.length ? `${after.length ? ' ' : ''}Released on the same day as this PoB2 (it may or may not include them): ${listed(same)}.` : '') +
            ' PoB2 may not model what these patches changed: when one of them touches a skill, item or mechanic that enters a simulation, say that the number may be out of date and why' +
            (patches?.isEnabled?.() ? ' (search_patch_notes shows what each patch says about a term).' : '.'),
        );
      } else parts.push('No game patch is known to be newer than this PoB2.');
    }
    return parts.length ? parts.join(' ') : null;
  }

  /** For get_game_version_info: the state the model reads, with more of the PoB2 changelog than the screen shows. */
  function toolInfo() {
    const { active: _a, checking: _c, next_check_at: _n, interval_hours: _i, notice: _x, announcements, ...rest } = state({ changeLines: 25 });
    return {
      ...rest,
      announcements: { items: announcements.items.map(({ title, url, date }) => ({ title, url, date })), fetched_at: announcements.fetched_at, source: announcements.source },
      reading:
        'status: current (matches the newest known), behind (a newer one is published), unknown (not checked; reason says why), off (the source is turned off). stale: the last good check is more than a day old. patches_after_pob lists the game patches that are not older than the player\'s PoB2: PoB2 may not reflect what they changed. source on a patch: forum (the official forum of the game, read through Firecrawl) or wiki (the community wiki); kind hotfix is a small fix between two versions, known from the forum. game.forum is the state of the official forum as a source: reason OFF (turned off) or NO_KEY (no Firecrawl key saved), blocked_until when it is paused.',
    };
  }

  return {
    state,
    check,
    start,
    stop,
    tick,
    dismissNotice,
    contextNote,
    toolInfo,
    relationOf,
    isEnabled: isOn,
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

module.exports = { createFreshness, INTERVAL_MS, OPEN_INTERVAL_MS, STALE_MS };
