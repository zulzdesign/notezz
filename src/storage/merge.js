// Combine this device's notes with the copy in Google Drive.
//
// Every note and sketch carries a timestamp (updatedAt). Deletions leave a
// "tombstone" (id -> time deleted) so a note deleted on one device isn't
// brought back by another device that still has it.

const stamp = (item) => item?.updatedAt || item?.createdAt || 0;

// Tombstones older than this are dropped to keep the file small.
const TOMBSTONE_DAYS = 90;

// Decide which copy of one note (or sketch) to keep when both devices have it.
// `local` or `remote` may be undefined when only one side has the item.
//
// Current rule: the most recently edited copy wins; a tie keeps this device's copy.
// Trade-off: simple and predictable, but if the same note is edited on two devices
// between syncs, the older edit is dropped. Alternatives: keep both (save the losing
// copy as "<title> (conflict)"), or merge paragraph by paragraph.
export function pickWinner(local, remote) {
  if (!remote) return local;
  if (!local) return remote;
  return stamp(remote) > stamp(local) ? remote : local;
}

function mergeKind(local, remote, deleted) {
  const items = {};
  let remoteBehind = false; // Drive is missing something this device has
  for (const id of new Set([...Object.keys(local), ...Object.keys(remote)])) {
    const l = local[id];
    const r = remote[id];
    const winner = pickWinner(l, r);
    if (deleted[id] && deleted[id] >= stamp(winner)) {
      if (r) remoteBehind = true;
      continue;
    }
    items[id] = winner;
    if (winner === l && stamp(l) !== stamp(r)) remoteBehind = true;
  }
  return { items, remoteBehind };
}

function mergeTombstones(a = {}, b = {}) {
  const cutoff = Date.now() - TOMBSTONE_DAYS * 864e5;
  const out = {};
  for (const [id, t] of [...Object.entries(a), ...Object.entries(b)]) {
    if (t > cutoff && t > (out[id] || 0)) out[id] = t;
  }
  return out;
}

// local / remote: { notes, sketches, deleted }
// Returns the merged data, and whether Drive needs the merged copy uploaded.
export function mergeData(local, remote) {
  const deleted = mergeTombstones(local.deleted, remote.deleted);
  const notes = mergeKind(local.notes || {}, remote.notes || {}, deleted);
  const sketches = mergeKind(local.sketches || {}, remote.sketches || {}, deleted);
  const tombstonesNew = Object.keys(deleted).some((id) => deleted[id] !== remote.deleted?.[id]);
  return {
    data: { notes: notes.items, sketches: sketches.items, deleted },
    remoteBehind: notes.remoteBehind || sketches.remoteBehind || tombstonesNew,
  };
}

// What changed for the app, comparing merged data with what's on screen.
// Items with unsaved edits (isDirty) are left alone: they are uploaded on the next save.
export function changesFor(merged, state, isDirty) {
  const changes = { notes: {}, removedNotes: [], sketches: {}, removedSketches: [] };
  for (const [id, n] of Object.entries(merged.notes)) {
    if (stamp(n) > stamp(state.notes[id]) && !isDirty('note', id)) {
      changes.notes[id] = { ...n, rev: (state.notes[id]?.rev || 0) + 1 };
    }
  }
  for (const id of Object.keys(state.notes)) {
    if (!merged.notes[id] && merged.deleted[id] && !isDirty('note', id)) changes.removedNotes.push(id);
  }
  for (const [id, k] of Object.entries(merged.sketches)) {
    if (stamp(k) > stamp(state.sketches[id]) && !isDirty('sketch', id)) changes.sketches[id] = k;
  }
  for (const id of Object.keys(state.sketches)) {
    if (!merged.sketches[id] && merged.deleted[id] && !isDirty('sketch', id)) changes.removedSketches.push(id);
  }
  const empty =
    !Object.keys(changes.notes).length && !changes.removedNotes.length && !Object.keys(changes.sketches).length && !changes.removedSketches.length;
  return empty ? null : changes;
}
