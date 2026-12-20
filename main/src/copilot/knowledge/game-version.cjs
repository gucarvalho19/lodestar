'use strict';
/**
 * Versions and dates of the game patches, as the sources of the patch notes write them (knowledge/patches.cjs for the
 * wiki, knowledge/forum.cjs for the official forum).
 *
 * A version is "1.0.0", "1.0.0c" or, for the hotfixes the official forum posts between two versions, "1.0.0c hotfix"
 * and "1.0.0c hotfix 2". A hotfix comes after its version and before the next one:
 * 1.0.0c < 1.0.0c hotfix < 1.0.0c hotfix 2 < 1.0.0d.
 */

const VERSION_RE = /^\s*(?:version\s+|v)?(\d{1,4})\.(\d{1,4})(?:\.(\d{1,4}))?(?:\.(\d{1,4}))?([a-z])?(?:\s+(hotfix)(?:\s+(\d{1,3}))?)?\s*$/i;
const CLEAN_RE = /^\s*(?:version\s+|v)?(\d{1,4}(?:\.\d{1,4}){1,3}[a-z]?)(?:\s+(hotfix)(?:\s+(\d{1,3}))?)?\s*$/i;
/** A version inside a longer title ("Content Update 1.0.0 — ...", "1.0.0c Hotfix 5", "1.0.0b Patch Notes (restartless)"). */
const TITLE_RE = /(?:^|[\s(])v?(\d{1,4}\.\d{1,4}(?:\.\d{1,4}){0,2}[a-z]?)(?=$|[\s),:;—–-])(?:\s+(hotfix)\b(?:\s+(\d{1,3})\b)?)?/i;

const hotfixNumber = (word, n) => (word ? Math.max(1, Number(n) || 1) : 0);
const hotfixText = (word, n) => (word ? (hotfixNumber(word, n) > 1 ? ` hotfix ${hotfixNumber(word, n)}` : ' hotfix') : '');

/**
 * "1.0.0c", "Version 0.5.5h", "v1.0" -> [1, 0, 0, 0, 3, 0] (the letter counts from a = 1; the last number is the
 * hotfix: "1.0.0c hotfix 2" -> [1, 0, 0, 0, 3, 2]); null when it is not a version.
 */
function parseGameVersion(value) {
  const m = VERSION_RE.exec(String(value ?? ''));
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3] || 0), Number(m[4] || 0), m[5] ? m[5].toLowerCase().charCodeAt(0) - 96 : 0, hotfixNumber(m[6], m[7])];
}

/** The version as the sources write it ("1.0.0c", "1.0.0c hotfix 2"; the first hotfix is "1.0.0c hotfix"), or '' when the text is not one. */
function cleanVersion(value) {
  const m = CLEAN_RE.exec(String(value ?? ''));
  return m ? m[1].toLowerCase() + hotfixText(m[2], m[3]) : '';
}

/** -1, 0, 1 (1.0.0 < 1.0.0b < 1.0.0c < 1.0.0c hotfix < 1.0.1; 0.5.5h < 1.0.0), or null when either side is not a version. */
function compareGameVersions(a, b) {
  const pa = parseGameVersion(a);
  const pb = parseGameVersion(b);
  if (!pa || !pb) return null;
  for (let i = 0; i < pa.length; i++) if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
  return 0;
}

/** { version, kind: 'patch' | 'hotfix' } from the title of a post, or null when the title names no version. */
function versionFromTitle(title) {
  const m = TITLE_RE.exec(String(title ?? ''));
  if (!m) return null;
  const version = cleanVersion(m[1] + hotfixText(m[2], m[3]));
  return version ? { version, kind: m[2] ? 'hotfix' : 'patch' } : null;
}

/** 'hotfix' for "1.0.0c hotfix 2", 'patch' for any other version. */
const kindOf = (version) => (parseGameVersion(version)?.[5] ? 'hotfix' : 'patch');

const MONTHS = { january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12 };
const DATE_RE = /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),?\s+(\d{4})\b/i;

/** "December 16, 2026" (also inside a longer text) -> "2026-12-16" (a calendar day, no time zone); null when there is no such date. */
function parseWikiDate(text) {
  const m = DATE_RE.exec(String(text ?? ''));
  if (!m) return null;
  const month = MONTHS[m[1].toLowerCase()];
  const day = Number(m[2]);
  const year = Number(m[3]);
  if (!month || day < 1 || day > 31 || year < 2000 || year > 2200) return null;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

module.exports = { parseGameVersion, cleanVersion, compareGameVersions, versionFromTitle, kindOf, parseWikiDate };
