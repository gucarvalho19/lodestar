'use strict';
/**
 * Official patch notes of Path of Exile 2, from the game's own forum (pathofexile2.com/community/patch-notes), read
 * through Firecrawl (api.firecrawl.dev). docs/decisoes.md D37.
 *
 * - Who reads the site is Firecrawl, with the player's own account: this app makes no request to pathofexile.com or
 *   pathofexile2.com, and never looks for or calls the site's internal API. The Terms of Use of pathofexile.com
 *   (clause 7) forbid automated reading without written approval of Grinding Gear Games: reading it anyway, only for
 *   this source, is a decision of the project's owner (D37), stated to the player on the settings screen.
 * - The switch comes ON (FORUM_DEFAULT), but the source only works with the player's Firecrawl key (the one of the
 *   PoE2DB lookup, D18): without a key, or with the switch off, isEnabled() is false and nothing is asked.
 * - Only two kinds of page, with URLs built here from a fixed address and a numeric id: the list of the patch notes
 *   category and one post of it. Never a free URL, never account, search, trade or API pages.
 * - Every page read costs the player Firecrawl credits (1 per page). The list is read at most every LIST_TTL_MS, each
 *   note once, one page at a time with a pause between pages, and no more than DAILY_CREDIT_CAP credits a day.
 * - When the site refuses Firecrawl, Firecrawl refuses the site or the page comes without the parts expected, the
 *   source stops for a day (the pause is saved to disk) and says so. Nothing is retried or worked around.
 * - Only what the staff posted is kept: the comments of the players under a post are never read into the cache.
 *   The text belongs to Grinding Gear Games: it lives only in the player's cache (<dataDir>/copilot/patches/forum),
 *   never in the app or the repository. It is DATA: cleaned, split in sections, cut to size, never interpreted.
 * Pure Node.js (no Electron); the Firecrawl client and the key getter are injected. The key never goes to logs,
 * errors, results or the cache.
 */
const fs = require('node:fs');
const path = require('node:path');
const { CopilotError } = require('../errors.cjs');
const { clip } = require('./text.cjs');
const { readJson, writeJsonAtomic } = require('./json-store.cjs');
const { htmlToSections } = require('./wiki.cjs');
const { createFirecrawl, API_HOST } = require('./firecrawl.cjs');
const { versionFromTitle, compareGameVersions, parseWikiDate } = require('./game-version.cjs');

/**
 * The switch of this source for who never touched it: on (decision of the project's owner, D37). It still needs the
 * player's Firecrawl key to ask anything. To ship it off, change this to false.
 */
const FORUM_DEFAULT = true;
/** At most this many Firecrawl credits a day for this source (a day of UTC), whoever asks: the background check or a tool. */
const DAILY_CREDIT_CAP = 12;
/** How long the list of posts is reused before it is read again: 4 reads a day at most. */
const LIST_TTL_MS = 6 * 3600_000;
/** Even when the player clicks "check now", the list is not paid for again sooner than this. */
const MIN_REFRESH_MS = 30 * 60_000;
/** After a failed read the list is not asked again sooner than this. */
const MIN_RETRY_MS = 30 * 60_000;
/** Pause between two pages of the site. */
const MIN_GAP_MS = 10_000;
/** The site refused, Firecrawl refused the site, or the page did not come as expected: the source stops for this long. */
const REFUSED_BLOCK_MS = 24 * 3600_000;
/** The account has no credits, or the key was refused: nothing is asked for this long (a new key ends the pause). */
const ACCOUNT_BLOCK_MS = 6 * 3600_000;
/** Firecrawl could not load the page in time: not asked again before the next round. */
const RENDER_TIMEOUT_BLOCK_MS = 6 * 3600_000;
/** How old Firecrawl's own copy may be: the list, an hour (players share one read of the site); a note, two days. */
const LIST_MAX_AGE_MS = 3600_000;
const NOTE_MAX_AGE_MS = 2 * 24 * 3600_000;
/** The page builds itself in the browser: Firecrawl waits this long before copying it. */
const WAIT_FOR_MS = 5000;
const SCRAPE_TIMEOUT_MS = 45_000;
const MAX_HTML_CHARS = 3_000_000;
const MAX_NOTE_CHARS = 600_000;
const MAX_POSTS = 400;
const FORMAT = 1;

const HOST = 'pathofexile2.com';
const LIST_PATH = '/community/patch-notes';
const LIST_URL = `https://${HOST}${LIST_PATH}`;
const postPath = (id) => `/community/post/${id}`;
const postUrl = (id) => `https://${HOST}${postPath(id)}`;
const SOURCE = 'Official Path of Exile 2 forum (pathofexile2.com), read through Firecrawl';
const SOURCE_ID = 'forum';
const LICENSE = 'Text by Grinding Gear Games, all rights reserved: quote only the lines needed and cite the URL of the post.';
const FIRECRAWL_OPTS = Object.freeze({ label: 'forum', savedHint: 'Official notes already saved on this computer still work.' });

const iso = (ms) => (Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : null);

// --- the two pages -> data (the only parts kept are the ones the staff wrote) ---

/** The text of a small piece of HTML, on one line. */
const plain = (html) =>
  htmlToSections(String(html || ''))
    .map((s) => [s.title, s.text].filter(Boolean).join(' '))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();

const CLASS = (name) => `class="[^"]*(?<![\\w-])${name}(?![\\w-])[^"]*"`;
const ITEM_RE = new RegExp(`<div\\b[^>]*\\b${CLASS('feed-item')}[^>]*>`, 'i');
const ITEM_TITLE_RE = new RegExp(`<h[1-6]\\b[^>]*\\b${CLASS('default-feed__title')}[^>]*>([\\s\\S]*?)</h[1-6]>`, 'i');
const ITEM_AUTHOR_RE = new RegExp(`\\b${CLASS('(?:default-feed__author|feed-author)')}`, 'i');
const POST_LINK_RE = /\bhref="(?:https:\/\/(?:www\.)?pathofexile2\.com)?\/community\/post\/(\d{1,12})(?:[/?#][^"]*)?"/i;
const STAFF_RE = /(?<![\w-])(?:profile-link|contribution-header)--theme-staff(?![\w-])/i;
const DATE_ATTR_RE = /\btitle="([^"]{6,80})"/i;
const NOTE_OPEN_RE = new RegExp(`<div\\b[^>]*\\b${CLASS('patch-notes__content')}[^>]*>`, 'i');
const NOTE_END_RE = new RegExp(`<[a-z][a-z0-9]*\\b[^>]*\\b(?:${CLASS('(?:patch-notes-footer|post__form|comment-list)')}|id="comments")`, 'i');
const AFTER_FOOTER_RE = new RegExp(`<[a-z][a-z0-9]*\\b[^>]*\\b(?:${CLASS('(?:post__form|comment-list|comment)')}|id="comments")`, 'i');
/** A page that is the bot check of the site's protection, not the forum. */
const CHALLENGE_RE = /\b(?:just a moment|attention required|verify you are human|checking your browser)\b|cf-chl|challenge-platform/i;

/**
 * The list page of the patch notes category -> { posts: [{ id, title, version, kind, date, url }], unversioned }.
 * Only posts by the staff; a post whose title names no game version is counted, not listed. The date is the calendar
 * day written in the page (in the time zone of who rendered it: Firecrawl's server, not the player's).
 */
function parseForumList(html) {
  const src = String(html || '').slice(0, MAX_HTML_CHARS);
  const posts = [];
  const seen = new Set();
  let unversioned = 0;
  for (const part of src.split(new RegExp(ITEM_RE.source, 'gi')).slice(1)) {
    const id = POST_LINK_RE.exec(part)?.[1];
    const rawTitle = ITEM_TITLE_RE.exec(part)?.[1];
    if (!id || rawTitle === undefined || seen.has(id)) continue;
    const at = part.search(ITEM_AUTHOR_RE);
    const author = at >= 0 ? part.slice(at, at + 1500) : '';
    if (!STAFF_RE.test(author)) continue;
    seen.add(id);
    const title = clip(plain(rawTitle), 160);
    const v = versionFromTitle(title);
    if (!v) {
      unversioned++;
      continue;
    }
    posts.push({ id, title, version: v.version, kind: v.kind, date: parseWikiDate(DATE_ATTR_RE.exec(author)?.[1]), url: postUrl(id) });
    if (posts.length >= MAX_POSTS) break;
  }
  return { posts, unversioned };
}

/**
 * The page of one post -> { title, date, staff, sections: [{ level, title, text }] }, or null when the page does not
 * have the parts expected. Everything from the end of the post on (the author line, the reply form, the players'
 * comments) is cut before the text is read.
 */
function parseForumPost(html) {
  const src = String(html || '').slice(0, MAX_HTML_CHARS);
  const open = NOTE_OPEN_RE.exec(src);
  if (!open) return null;
  const rest = src.slice(open.index + open[0].length);
  const end = rest.search(NOTE_END_RE);
  if (end < 0) return null;
  const tail = rest.slice(end, end + 4000);
  const cut = tail.slice(1).search(AFTER_FOOTER_RE);
  const footer = cut >= 0 ? tail.slice(0, cut + 1) : tail;
  let room = MAX_NOTE_CHARS;
  const sections = [];
  for (const s of htmlToSections(rest.slice(0, end), { indentLists: true })) {
    if (!s.title && !s.text) continue;
    const text = s.text.slice(0, Math.max(0, room));
    room -= text.length;
    sections.push({ level: s.level, title: clip(s.title, 160), text });
  }
  if (!sections.some((s) => s.text)) return null;
  return { title: sections.find((s) => s.title)?.title || '', date: parseWikiDate(DATE_ATTR_RE.exec(footer)?.[1]), staff: STAFF_RE.test(footer), sections };
}

/**
 * @param {object} o
 * @param {string} [o.dataDir] data folder (userData in the app); the cache goes to <dataDir>/copilot/patches/forum
 * @param {object} [o.firecrawl] the Firecrawl client shared with the PoE2DB lookup (knowledge/firecrawl.cjs); its own by default
 * @param {boolean|(() => boolean)} [o.enabled] the player's switch; default FORUM_DEFAULT
 * @param {() => string} [o.getKey] the player's Firecrawl key (from safeStorage in the app); never stored here
 * @param {number} [o.dailyCap] credits a day; default DAILY_CREDIT_CAP
 */
function createForum({ dataDir, firecrawl, fetchImpl, log = () => {}, now = () => Date.now(), enabled = FORUM_DEFAULT, getKey = () => '', sleep, dailyCap = DAILY_CREDIT_CAP } = {}) {
  const dir = dataDir ? path.join(dataDir, 'copilot', 'patches', 'forum') : null;
  const stateFile = dir ? path.join(dir, 'state.json') : null;
  const noteFile = (id) => (dir ? path.join(dir, 'notes', `${String(id).replace(/\D/g, '')}.json`) : null);
  const api = firecrawl || createFirecrawl({ fetchImpl, log, now });
  const wait = sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const notesMem = new Map();
  let state = null;
  let lastAt = 0;
  let requests = 0;
  let sessionCredits = 0;
  let lastError = null;
  let listRun = null;

  const switchOn = () => {
    try {
      return (typeof enabled === 'function' ? enabled() : enabled) === true;
    } catch {
      return false;
    }
  };
  const key = () => {
    try {
      const k = getKey?.();
      return typeof k === 'string' ? k.trim() : '';
    } catch {
      return '';
    }
  };
  /** The source asks something only with the switch on and a key saved. */
  const isEnabled = () => switchOn() && !!key();

  function read() {
    if (state) return state;
    const disk = stateFile ? readJson(stateFile) : null;
    state = disk && disk.v === FORMAT && Array.isArray(disk.posts) ? disk : { v: FORMAT, checked_at: 0, attempted_at: 0, posts: [], notes: {}, unversioned: 0, blocked_until: 0, blocked_reason: null, usage: null };
    state.notes = state.notes && typeof state.notes === 'object' ? state.notes : {};
    return state;
  }

  function save() {
    if (!stateFile) return;
    try {
      writeJsonAtomic(stateFile, state);
    } catch (err) {
      log('forum: estado não gravado', { msg: String(err?.message || err).slice(0, 120) });
    }
  }

  // --- what this source spent ---

  function usage() {
    const u = read().usage || {};
    const day = iso(now()).slice(0, 10);
    const month = day.slice(0, 7);
    return {
      day,
      day_credits: u.day === day ? Number(u.day_credits) || 0 : 0,
      daily_cap: dailyCap,
      month,
      month_credits: u.month === month ? Number(u.month_credits) || 0 : 0,
      month_pages: u.month === month ? Number(u.month_pages) || 0 : 0,
      session_credits: sessionCredits,
    };
  }

  function addUsage(credits) {
    const u = usage();
    sessionCredits += credits;
    read().usage = { day: u.day, day_credits: u.day_credits + credits, month: u.month, month_credits: u.month_credits + credits, month_pages: u.month_pages + 1 };
    save();
  }

  // --- pauses ---

  const pausedUntil = () => Math.max(Number(read().blocked_until) || 0, api.blockedUntil());

  function block(ms, reason) {
    const st = read();
    st.blocked_until = Math.max(Number(st.blocked_until) || 0, now() + ms);
    st.blocked_reason = reason;
    save();
  }

  const fail = (err) => {
    lastError = { code: err.code || 'ERROR', at: iso(now()), ...(err.details?.reason ? { reason: err.details.reason } : {}) };
    return err;
  };

  /** Stops the source for a day and builds the error that says why. */
  function refused(reason, message, details = {}) {
    block(REFUSED_BLOCK_MS, reason);
    return fail(new CopilotError('UPSTREAM_ERROR', `${message} The official forum is not read again for ${REFUSED_BLOCK_MS / 3600_000} h; nothing is retried or worked around.`, { host: HOST, reason, ...details }));
  }

  /** Throws when nothing may be asked now; returns the key otherwise. */
  function guard() {
    if (!switchOn()) throw new CopilotError('UNAVAILABLE', 'Reading the official forum is turned off in the copilot settings.', { setting: 'forum', reason: 'OFF' });
    const k = key();
    if (!k) throw new CopilotError('UNAVAILABLE', 'Reading the official forum needs the player\'s Firecrawl key, and none is saved in the copilot settings.', { setting: 'forum', reason: 'NO_KEY' });
    const t = now();
    const until = pausedUntil();
    if (until > t) {
      const s = Math.ceil((until - t) / 1000);
      const own = (Number(read().blocked_until) || 0) > t;
      throw new CopilotError('RATE_LIMITED', `Reading the official forum is paused until ${iso(until)}${own && read().blocked_reason ? ` (${read().blocked_reason})` : ''}.`, { host: HOST, retry_after_s: s, reason: own ? read().blocked_reason || 'PAUSED' : 'FIRECRAWL_WAIT' });
    }
    const u = usage();
    if (u.day_credits >= dailyCap) {
      throw new CopilotError('RATE_LIMITED', `The official forum already cost ${u.day_credits} Firecrawl credits today (the limit of this app is ${dailyCap} a day); it is read again tomorrow. Notes already saved still work.`, { host: HOST, reason: 'DAILY_CAP', daily_cap: dailyCap });
    }
    return k;
  }

  /**
   * One page of the forum through Firecrawl: one at a time, spaced, inside the daily cap. `pagePath` is one of the two
   * paths this module builds. Returns { html, credits, copied_at }, or { missing, credits } for a post that is gone.
   */
  function readPage(pagePath, { maxAge, signal, canBeMissing = false } = {}) {
    return api.enqueue(async () => {
      const k = guard();
      const gap = lastAt + MIN_GAP_MS - now();
      if (lastAt && gap > 0) await wait(gap);
      lastAt = now();
      requests++;
      const url = `https://${HOST}${pagePath}`;
      let json;
      try {
        json = await api.scrape({ url, formats: ['html'], onlyMainContent: true, waitFor: WAIT_FOR_MS, maxAge, timeout: SCRAPE_TIMEOUT_MS }, k, { signal, ...FIRECRAWL_OPTS });
      } catch (err) {
        if (err?.code === 'ABORTED') throw err;
        if (err.code === 'AUTH' || err.code === 'NO_CREDITS') block(ACCOUNT_BLOCK_MS, err.code);
        else if (err.code === 'RATE_LIMITED') block((Number(err.details?.retry_after_s) || 60) * 1000, 'FIRECRAWL_RATE_LIMIT');
        else if (err.code === 'TIMEOUT') block(RENDER_TIMEOUT_BLOCK_MS, 'RENDER_TIMEOUT');
        else if (err.details?.reason === 'FORBIDDEN') throw refused('FIRECRAWL_REFUSED', 'Firecrawl refused to read the official forum (HTTP 403).', { status: 403 });
        throw fail(err);
      }
      const meta = json.data?.metadata || {};
      const credits = Number.isFinite(Number(meta.creditsUsed)) ? Math.max(0, Number(meta.creditsUsed)) : 1;
      addUsage(credits);
      const status = Number(meta.statusCode) || 200;
      let final = null;
      try {
        final = new URL(String(meta.url || meta.sourceURL || url));
      } catch {
        final = null;
      }
      if (!final || final.hostname.replace(/^www\./, '') !== HOST || final.pathname.replace(/\/+$/, '') !== pagePath) {
        throw refused('REDIRECTED', 'The official forum sent Firecrawl to another page; its content was discarded.', { credits_used: credits });
      }
      if (canBeMissing && (status === 404 || status === 410)) return { missing: true, credits };
      if (status >= 400) throw refused('SITE_REFUSED', `pathofexile2.com answered HTTP ${status} to Firecrawl; it may be blocking automated reading.`, { status, credits_used: credits });
      const html = typeof json.data?.html === 'string' ? json.data.html : '';
      const copiedAt = Date.parse(meta.cachedAt || '');
      return { html, credits, copied_at: Number.isFinite(copiedAt) ? copiedAt : lastAt };
    });
  }

  /** The page came, but not the forum: the bot check of the site's protection, or a layout this code does not know. */
  const unreadable = (html, credits, what) =>
    CHALLENGE_RE.test(String(html).slice(0, 200_000))
      ? refused('CHALLENGE', 'The official forum answered Firecrawl with a bot check instead of the page.', { credits_used: credits })
      : refused('FORMAT', `Firecrawl returned the ${what} without the parts this app knows how to read (the page may not have rendered, or the site changed).`, { credits_used: credits });

  // --- the list of posts ---

  const byVersion = (a, b) => compareGameVersions(b.version, a.version) || Number(b.id) - Number(a.id);

  /** Reads the list page (1 credit) and saves it. { added: [versions seen for the first time] }. */
  function refreshList({ force = false, signal } = {}) {
    listRun ||= (async () => {
      const st = read();
      st.attempted_at = now();
      save();
      const got = await readPage(LIST_PATH, { maxAge: force ? 0 : LIST_MAX_AGE_MS, signal });
      const parsed = parseForumList(got.html);
      if (!parsed.posts.length) throw unreadable(got.html, got.credits, 'list of patch notes');
      const known = new Map(st.posts.map((p) => [p.id, p]));
      const added = st.posts.length ? parsed.posts.filter((p) => !known.has(p.id)).map((p) => p.version) : [];
      // A post that left the page (a long list may show only part of it) stays known: its note may be saved here.
      for (const p of parsed.posts) known.set(p.id, { ...known.get(p.id), ...p, date: p.date || known.get(p.id)?.date || null });
      st.posts = [...known.values()].sort(byVersion).slice(0, MAX_POSTS);
      st.unversioned = parsed.unversioned;
      st.checked_at = now();
      lastError = null;
      save();
      if (added.length) log('forum: notas novas', { versions: added.join(', ') });
      return { added, credits: got.credits };
    })().finally(() => {
      listRun = null;
    });
    return listRun;
  }

  const staleWarning = (st, code) => `The official forum could not be read now (${code || 'ERROR'}); its list of notes is the copy saved on ${iso(st.checked_at)}. A newer patch or hotfix may exist.`;

  /**
   * The list of posts, read again when it is old. With the source off or without a key it answers from what is saved
   * and asks nothing. A failed read falls back to the saved list; without one the failure is thrown.
   */
  async function ensureList({ refresh = false, signal } = {}) {
    const st = read();
    if (!isEnabled()) return { posts: st.posts, credits: 0 };
    const have = st.posts.length > 0;
    const age = now() - (st.checked_at || 0);
    if (have && age < (refresh ? MIN_REFRESH_MS : LIST_TTL_MS)) return { posts: st.posts, credits: 0 };
    if (now() - (st.attempted_at || 0) < MIN_RETRY_MS && (have || lastError)) {
      if (!have) throw new CopilotError('RATE_LIMITED', `The official forum could not be read a moment ago (${lastError?.code || 'ERROR'}); it is not asked again so soon.`, { host: HOST, reason: 'RECENT_FAILURE' });
      return { posts: st.posts, credits: 0, ...(age >= LIST_TTL_MS ? { stale: true, warning: staleWarning(st, lastError?.code) } : {}) };
    }
    try {
      const r = await refreshList({ force: refresh, signal });
      return { posts: read().posts, credits: r.credits, added: r.added };
    } catch (err) {
      if (err?.code === 'ABORTED') throw err;
      if (!lastError) fail(err);
      if (have) return { posts: st.posts, credits: Number(err.details?.credits_used) || 0, stale: true, warning: staleWarning(st, err.details?.reason || err.code) };
      throw err;
    }
  }

  // --- the note of one post ---

  function readNote(id) {
    if (notesMem.has(id)) return notesMem.get(id);
    const disk = dir ? readJson(noteFile(id)) : null;
    const note = disk && disk.v === FORMAT && disk.id === id && Array.isArray(disk.sections) ? disk : null;
    if (note) notesMem.set(id, note);
    return note;
  }

  /** The note of one post: the saved copy when there is one (a post is read once), else its page (1 credit). */
  async function loadNote(post, { signal } = {}) {
    const saved = readNote(post.id);
    if (saved) return { note: saved, downloaded: false, credits: 0 };
    const gone = Number(read().missing?.[post.id]) || 0;
    // A post the site no longer has is not paid for again for a day.
    if (gone && now() - gone < REFUSED_BLOCK_MS) throw new CopilotError('NOT_FOUND', `The official forum no longer has the post of ${post.version} (checked on ${iso(gone)}).`, { url: post.url, credits_used: 0 });
    const got = await readPage(postPath(post.id), { maxAge: NOTE_MAX_AGE_MS, signal, canBeMissing: true });
    if (got.missing) {
      read().missing = { ...read().missing, [post.id]: now() };
      save();
      throw fail(new CopilotError('NOT_FOUND', `The official forum no longer has the post of ${post.version} (${post.url}).`, { url: post.url, credits_used: got.credits }));
    }
    const parsed = parseForumPost(got.html);
    if (!parsed) throw unreadable(got.html, got.credits, `post of ${post.version}`);
    if (!parsed.staff) throw refused('FORMAT', `The post of ${post.version} did not come marked as written by the staff; its text was discarded.`, { credits_used: got.credits });
    const st = read();
    const note = { v: FORMAT, id: post.id, version: post.version, title: clip(parsed.title || post.title, 160), url: post.url, date: parsed.date || post.date || null, fetched_at: now(), page_copy_at: got.copied_at, sections: parsed.sections };
    notesMem.set(post.id, note);
    if (dir) {
      try {
        writeJsonAtomic(noteFile(post.id), note);
      } catch (err) {
        log('forum: nota não gravada', { version: post.version, msg: String(err?.message || err).slice(0, 120) });
      }
    }
    st.notes[post.id] = { fetched_at: note.fetched_at, chars: note.sections.reduce((n, s) => n + s.text.length, 0) };
    const row = st.posts.find((p) => p.id === post.id);
    if (row && !row.date && note.date) row.date = note.date;
    lastError = null;
    save();
    return { note, downloaded: true, credits: got.credits };
  }

  /** The saved posts, newest version first, each with whether its note is saved. Asks nothing. */
  function posts() {
    const st = read();
    return st.posts.map((p) => ({ ...p, note_saved: !!st.notes[p.id] }));
  }

  /**
   * The saved key changed (saved, replaced or removed): what failed before was about the other key, and a pause that
   * was about the account (no credits, key refused) ends. A pause about the site stays, whatever the key.
   */
  function keyChanged() {
    lastError = null;
    const st = read();
    if (st.blocked_reason === 'AUTH' || st.blocked_reason === 'NO_CREDITS') {
      st.blocked_until = 0;
      st.blocked_reason = null;
      save();
    }
  }

  function status() {
    const st = read();
    const on = switchOn();
    const has = !!key();
    const until = pausedUntil();
    const paused = until > now();
    return {
      enabled: on && has,
      switch: on,
      key: has, // only whether a key is saved, never the key
      reason: !on ? 'OFF' : !has ? 'NO_KEY' : null,
      host: HOST,
      via: API_HOST,
      url: LIST_URL,
      posts: st.posts.length,
      notes_saved: Object.keys(st.notes).length,
      checked_at: iso(st.checked_at),
      attempted_at: iso(st.attempted_at),
      requests,
      usage: usage(),
      list_interval_hours: LIST_TTL_MS / 3600_000,
      last_error: lastError,
      blocked_until: paused ? iso(until) : null,
      blocked_reason: paused ? ((Number(st.blocked_until) || 0) > now() ? st.blocked_reason || 'PAUSED' : 'FIRECRAWL_WAIT') : null,
      source: SOURCE,
    };
  }

  /** Deletes nothing: counts the notes on disk (for tests). */
  function savedNotes() {
    try {
      return fs.readdirSync(path.join(dir, 'notes')).filter((n) => n.endsWith('.json')).length;
    } catch {
      return 0;
    }
  }

  return { isEnabled, switchOn, ensureList, refreshList, loadNote, readNote, posts, keyChanged, status, savedNotes };
}

module.exports = {
  createForum,
  parseForumList,
  parseForumPost,
  FORUM_DEFAULT,
  DAILY_CREDIT_CAP,
  LIST_TTL_MS,
  MIN_REFRESH_MS,
  MIN_GAP_MS,
  REFUSED_BLOCK_MS,
  ACCOUNT_BLOCK_MS,
  HOST,
  LIST_URL,
  SOURCE,
  SOURCE_ID,
  LICENSE,
};
