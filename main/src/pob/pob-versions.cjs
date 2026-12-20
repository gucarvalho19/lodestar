'use strict';

/**
 * Which Path of Building (PoE2) versions were checked with this app (docs/decisoes.md D16).
 *
 * The one place to update when a new PoB2 version is checked: run the engine tests against it
 * (docs/copiloto/build-lab.md §4.4 e §8: test:copilot-engine, -lab-engine and -plan-engine with LODESTAR_POB_PATH on
 * the new folder), then add the version to TESTED_POB_VERSIONS.
 * Nothing here blocks anything: an unchecked version still runs; the app only says so.
 *
 * No dependencies: it is loaded by the PoB2 host process, by the copilot engine and by the simulated backend.
 */

/** PoB2 versions whose numbers and exports were checked, in any order. */
const TESTED_POB_VERSIONS = Object.freeze(['0.25.0', '0.26.0', '0.27.0']);

/** First PoB2 version that ships the Build Planner exporter (Modules/BuildExportPoE2.lua). */
const BUILD_PLANNER_EXPORT_SINCE = '0.24.0';

/** '0.26.0', 'v0.26', ' 0.26.0-beta ' -> [0, 26, 0]; null when there is no leading version number. */
function parseVersion(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const m = /^\s*v?(\d{1,6}(?:\.\d{1,6}){0,3})/i.exec(String(value));
  if (!m) return null;
  const parts = m[1].split('.').map((n) => Number(n));
  return parts.every((n) => Number.isSafeInteger(n)) ? parts : null;
}

/** Numeric comparison, part by part ('0.9.0' < '0.26.0', '0.26' == '0.26.0'). Both sides must be parsed arrays. */
function compareParts(a, b) {
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const d = (a[i] || 0) - (b[i] || 0);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  return 0;
}

/** -1, 0, 1, or null when either side is not a version. */
function compareVersions(a, b) {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  return pa && pb ? compareParts(pa, pb) : null;
}

/** The newest version of a list, by number. */
function newestOf(versions) {
  let best = null;
  for (const v of versions) {
    if (parseVersion(v) && (best === null || compareVersions(v, best) > 0)) best = v;
  }
  return best;
}

/**
 * How a PoB2 version stands against the checked ones:
 *   'yes'     it is one of the checked versions
 *   'newer'   it is newer than every checked version
 *   'older'   it is not a checked version and is not newer than the newest one (older, or a release in between)
 *   'unknown' the version could not be read
 */
function classifyPobVersion(version, tested = TESTED_POB_VERSIONS) {
  const parts = parseVersion(version);
  if (!parts) return 'unknown';
  const latest = newestOf(tested);
  if (tested.some((t) => compareVersions(t, version) === 0)) return 'yes';
  if (latest === null) return 'unknown';
  return compareVersions(version, latest) > 0 ? 'newer' : 'older';
}

/**
 * The fields every "which PoB2 is this" answer carries (engine status, get_engine_status, folder validation):
 *   tested                 'yes' | 'newer' | 'older' | 'unknown'
 *   tested_latest          the newest checked version, for the sentence on the screen
 *   build_planner_export   false when the version is older than the exporter, true when it has it, null when unknown
 *   build_planner_export_since  the first version with the exporter
 */
function pobVersionInfo(version, tested = TESTED_POB_VERSIONS) {
  const since = compareVersions(version, BUILD_PLANNER_EXPORT_SINCE);
  return {
    tested: classifyPobVersion(version, tested),
    tested_latest: newestOf(tested),
    build_planner_export: since === null ? null : since >= 0,
    build_planner_export_since: BUILD_PLANNER_EXPORT_SINCE,
  };
}

module.exports = {
  TESTED_POB_VERSIONS,
  BUILD_PLANNER_EXPORT_SINCE,
  parseVersion,
  compareVersions,
  classifyPobVersion,
  pobVersionInfo,
};
