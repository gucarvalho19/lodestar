'use strict';
/**
 * What PoB2 did with each change of a list (copilot_bridge.lua apply_changes: one row per change, status applied,
 * skipped or failed, with the reason), and whether the list can be saved.
 *
 * A change list is saved whole or not at all (docs/decisoes.md D35, "Três defeitos vistos no PR #30", 2026-12-21): a revision never holds
 * part of what was asked. A row keeps the list from being saved when the build did not end up as the change asked:
 *   - failed (an unknown gem, a group or slot that does not exist, an item that does not fit...);
 *   - skipped for a reason other than "the build already is like that" (an unknown or unreachable passive);
 *   - hypothetical modifiers PoB2 only partly read: the unread lines are not written (D35), so the change is partial.
 * Skipped because the build already is as asked (a passive already allocated, an empty slot to empty...) is fine: saving
 * without that change gives the build the change asked for.
 *
 * Pure Node.js.
 */

/** Skip reasons of copilot_bridge.lua lab_op where the build already is what the change asks. */
const ALREADY_AS_ASKED = Object.freeze(['ALREADY_ALLOCATED', 'NOT_ALLOCATED', 'SLOT_EMPTY', 'ALREADY_SELECTED', 'NO_HYPOTHETICAL_MODIFIERS', 'ALREADY_AUTOMATIC', 'NOT_CREATED_BY_LODESTAR']);
const AS_ASKED = new Set(ALREADY_AS_ASKED);

/** Hypothetical modifier lines of a custom_mods row PoB2 did not read (not written into the build). */
function unreadLines(row) {
  if (row?.op !== 'custom_mods' || row.status !== 'applied') return [];
  return (row.detail?.lines || []).filter((l) => l && l.status !== 'recognized');
}

/** 'applied', 'as_asked' (skipped, nothing to do) or 'not_applied' (keeps a save from happening). */
function outcome(row) {
  if (!row) return 'not_applied';
  if (row.status === 'applied') return unreadLines(row).length ? 'not_applied' : 'applied';
  if (row.status === 'skipped' && AS_ASKED.has(row.reason)) return 'as_asked';
  return 'not_applied';
}

/** The rows that keep a change list from being saved (empty: it can be saved, if anything changed). */
function notApplied(rows) {
  return (Array.isArray(rows) ? rows : []).filter((row) => outcome(row) === 'not_applied');
}

module.exports = { ALREADY_AS_ASKED, outcome, notApplied, unreadLines };
