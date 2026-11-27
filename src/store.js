// Global app state + saving.
// Components read with useStore(selector) and change things through `actions`.
// Edits mark notes/sketches as "dirty"; a debounced flush hands them to the
// storage backend (a folder of files, or this browser's storage).
import { useSyncExternalStore } from 'react';
import { uid, sketchIdsIn, textOf } from './util';
import { idbGet, idbSet, idbDel } from './storage/idb';
import { createBrowserBackend } from './storage/browserBackend';
import { createFolderBackend, folderAccessSupported } from './storage/folderBackend';

export { sketchIdsIn, textOf, uid, folderAccessSupported };

const MODE_KEY = 'margin-storage'; // 'folder' | 'browser'
const UI_KEY = 'margin-ui';
const SAVE_DELAY = 700;

const listeners = new Set();

const EMPTY_DOC = { type: 'doc', content: [{ type: 'paragraph' }] };
const p = (text) => ({ type: 'paragraph', content: [{ type: 'text', text }] });
const WELCOME_DOC = {
  type: 'doc',
  content: [
    p('Write here like any doc. Type "# " for a heading or "- " for a list.'),
    p(
      'To sketch an idea: click the paragraph it belongs to, draw on the canvas on the right, then press "Add to note". The sketch lands right under that paragraph.',
    ),
    p('Sketches stay linked — change the drawing and the note updates. Click a sketch in the note to edit it again.'),
    { type: 'paragraph' },
  ],
};

const blankNote = (title = '', doc = EMPTY_DOC) => ({ id: uid(), title, doc, updatedAt: Date.now(), rev: 0 });

function loadUi() {
  try {
    return { sideOpen: true, canvasOpen: true, sketchId: null, ...JSON.parse(localStorage.getItem(UI_KEY)) };
  } catch {
    return { sideOpen: true, canvasOpen: true, sketchId: null };
  }
}

let state = {
  status: 'loading', // loading | setup | reconnect | ready
  storage: null, // { kind: 'folder' | 'browser', label }
  saving: 'saved', // saved | pending | error
  saveError: null,
  notes: {},
  order: [],
  sketches: {},
  activeNoteId: null,
  ui: loadUi(),
};

function setState(fn) {
  const next = fn(state);
  if (next === state) return;
  const uiChanged = next.ui !== state.ui;
  state = next;
  if (uiChanged) {
    try {
      localStorage.setItem(UI_KEY, JSON.stringify(state.ui));
    } catch {
      // storage blocked: UI prefs just won't stick
    }
  }
  listeners.forEach((l) => l());
}

export const getState = () => state;

function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// Selector must return an existing reference (not a new object) to avoid re-render loops.
export function useStore(selector) {
  return useSyncExternalStore(subscribe, () => selector(state));
}

/* ---------------- saving ---------------- */

let backend = null;
let dirty = { notes: new Set(), sketches: new Set(), deletedNotes: new Set(), deletedSketches: new Set() };
let flushTimer = null;

const isDirty = (kind, id) => (kind === 'note' ? dirty.notes.has(id) : dirty.sketches.has(id));

function markDirty(kind, id) {
  if (kind === 'note') dirty.notes.add(id);
  if (kind === 'sketch') dirty.sketches.add(id);
  if (kind === 'deletedNote') {
    dirty.notes.delete(id);
    dirty.deletedNotes.add(id);
  }
  if (kind === 'deletedSketch') {
    dirty.sketches.delete(id);
    dirty.deletedSketches.add(id);
  }
  if (state.saving !== 'pending') setState((s) => ({ ...s, saving: 'pending' }));
  clearTimeout(flushTimer);
  flushTimer = setTimeout(flush, SAVE_DELAY);
}

// Saves and rescans touch the same files, so they run one at a time.
let queue = Promise.resolve();
const serial = (fn) => (queue = queue.then(fn, fn));

export function flush() {
  clearTimeout(flushTimer);
  return serial(saveDirty);
}

async function saveDirty() {
  if (!backend) return;
  const batch = {
    notes: [...dirty.notes],
    sketches: [...dirty.sketches],
    deletedNotes: [...dirty.deletedNotes],
    deletedSketches: [...dirty.deletedSketches],
  };
  if (!batch.notes.length && !batch.sketches.length && !batch.deletedNotes.length && !batch.deletedSketches.length) return;
  dirty = { notes: new Set(), sketches: new Set(), deletedNotes: new Set(), deletedSketches: new Set() };
  try {
    await backend.save(batch, state);
    const more = dirty.notes.size || dirty.sketches.size || dirty.deletedNotes.size || dirty.deletedSketches.size;
    setState((s) => ({ ...s, saving: more ? 'pending' : 'saved', saveError: null }));
  } catch (err) {
    console.error('Save failed', err);
    // put the batch back so nothing is lost, and retry later
    batch.notes.forEach((id) => dirty.notes.add(id));
    batch.sketches.forEach((id) => dirty.sketches.add(id));
    batch.deletedNotes.forEach((id) => dirty.deletedNotes.add(id));
    batch.deletedSketches.forEach((id) => dirty.deletedSketches.add(id));
    setState((s) => ({ ...s, saving: 'error', saveError: err.message || String(err) }));
    if (err.name === 'NotAllowedError') setState((s) => ({ ...s, status: 'reconnect' }));
    else flushTimer = setTimeout(flush, 5000);
  }
}

if (typeof window !== 'undefined') {
  // Last chance to save when the tab is hidden or closed.
  window.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush();
    else rescan();
  });
  window.addEventListener('focus', () => rescan());
  window.addEventListener('beforeunload', (e) => {
    if (state.saving === 'pending') {
      flush();
      e.preventDefault();
    }
  });
}

/* ---------------- loading & storage choice ---------------- */

function sortOrder(notes) {
  return Object.values(notes)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map((n) => n.id);
}

// Put loaded data into state. `carry` = notes already in memory to copy into an empty location.
function applyLoaded(data, storage, carry) {
  let { notes, sketches } = data;
  let fresh = false;
  if (!Object.keys(notes).length) {
    if (carry && Object.keys(carry.notes).length) {
      notes = carry.notes;
      sketches = carry.sketches;
    } else {
      const welcome = blankNote('Welcome to Margin', WELCOME_DOC);
      notes = { [welcome.id]: welcome };
      sketches = {};
    }
    fresh = true;
  }
  const order = data.order?.length && !fresh ? data.order.filter((id) => notes[id]) : sortOrder(notes);
  setState((s) => ({
    ...s,
    status: 'ready',
    storage,
    saving: 'saved',
    saveError: null,
    notes,
    sketches,
    order,
    activeNoteId: notes[s.activeNoteId] ? s.activeNoteId : order[0],
  }));
  if (fresh) {
    Object.keys(notes).forEach((id) => markDirty('note', id));
    Object.keys(sketches).forEach((id) => markDirty('sketch', id));
  }
}

async function useFolder(handle, carry) {
  await flush();
  backend = await createFolderBackend(handle);
  const data = await backend.load();
  applyLoaded(data, { kind: 'folder', label: handle.name }, carry);
}

async function useBrowser(carry) {
  await flush();
  backend = createBrowserBackend();
  const data = await backend.load();
  applyLoaded(data, { kind: 'browser', label: 'This browser' }, carry);
}

let started = false;
export async function init() {
  if (started) return;
  started = true;
  const mode = localStorage.getItem(MODE_KEY);
  try {
    if (mode === 'browser') return await useBrowser();
    if (mode === 'folder' && folderAccessSupported()) {
      const handle = await idbGet('folder');
      if (handle) {
        const perm = await handle.queryPermission({ mode: 'readwrite' });
        if (perm === 'granted') return await useFolder(handle);
        setState((s) => ({ ...s, status: 'reconnect', storage: { kind: 'folder', label: handle.name } }));
        return;
      }
    }
  } catch (err) {
    console.error('Could not open saved storage', err);
  }
  setState((s) => ({ ...s, status: 'setup' }));
}

let rescanQueued = false;
function rescan() {
  if (!backend || state.status !== 'ready' || rescanQueued) return;
  rescanQueued = true;
  serial(scanForOutsideChanges).finally(() => (rescanQueued = false));
}

async function scanForOutsideChanges() {
  if (!backend || state.status !== 'ready') return;
  try {
    const changes = await backend.rescan(state, isDirty);
    if (!changes) return;
    setState((s) => {
      const notes = { ...s.notes, ...changes.notes };
      changes.removedNotes.forEach((id) => delete notes[id]);
      const sketches = { ...s.sketches, ...changes.sketches };
      let order = s.order.filter((id) => notes[id]);
      const added = Object.keys(changes.notes).filter((id) => !order.includes(id));
      order = [...added, ...order];
      if (!order.length) {
        const n = blankNote();
        notes[n.id] = n;
        order = [n.id];
      }
      return { ...s, notes, sketches, order, activeNoteId: notes[s.activeNoteId] ? s.activeNoteId : order[0] };
    });
  } catch (err) {
    if (err.name === 'NotAllowedError') setState((s) => ({ ...s, status: 'reconnect' }));
    else console.warn('Rescan failed', err);
  }
}

const carryCurrent = () => (state.status === 'ready' ? { notes: state.notes, sketches: state.sketches } : null);

/* ---------------- actions ---------------- */

export const actions = {
  // Ask for a folder. Empty folder: current notes (if any) are copied into it.
  async chooseFolder() {
    let handle;
    try {
      handle = await window.showDirectoryPicker({ id: 'margin-notes', mode: 'readwrite', startIn: 'documents' });
    } catch (err) {
      if (err.name === 'AbortError') return; // user cancelled
      throw err;
    }
    await idbSet('folder', handle);
    localStorage.setItem(MODE_KEY, 'folder');
    await useFolder(handle, carryCurrent());
  },

  // Re-grant access to the remembered folder (needs a click: browsers require it).
  async reconnect() {
    const handle = await idbGet('folder');
    if (!handle) return setState((s) => ({ ...s, status: 'setup' }));
    const perm = await handle.requestPermission({ mode: 'readwrite' });
    if (perm === 'granted') await useFolder(handle);
  },

  async useBrowserStorage() {
    const carry = carryCurrent();
    localStorage.setItem(MODE_KEY, 'browser');
    await idbDel('folder').catch(() => {});
    await useBrowser(carry);
  },

  exportBackup() {
    const { notes, order, sketches } = state;
    const blob = new Blob([JSON.stringify({ app: 'margin', version: 1, notes, order, sketches }, null, 2)], {
      type: 'application/json',
    });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `margin-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  },

  // Adds the notes from a backup file (keeps existing ones).
  async importBackup(file) {
    const data = JSON.parse(await file.text());
    if (data.app !== 'margin' || !data.notes) throw new Error('This is not a Margin backup file.');
    const idMap = {};
    const notes = {};
    for (const n of Object.values(data.notes)) {
      const id = uid();
      idMap[n.id] = id;
      notes[id] = { ...n, id, rev: 0 };
    }
    const sketches = {};
    for (const s of Object.values(data.sketches || {})) {
      if (idMap[s.noteId]) sketches[s.id] = { ...s, noteId: idMap[s.noteId] };
    }
    setState((s) => ({
      ...s,
      notes: { ...s.notes, ...notes },
      sketches: { ...s.sketches, ...sketches },
      order: [...Object.keys(notes), ...s.order],
    }));
    Object.keys(notes).forEach((id) => markDirty('note', id));
    Object.keys(sketches).forEach((id) => markDirty('sketch', id));
  },

  newNote() {
    const note = blankNote();
    setState((s) => ({
      ...s,
      notes: { ...s.notes, [note.id]: note },
      order: [note.id, ...s.order],
      activeNoteId: note.id,
    }));
    markDirty('note', note.id);
    return note.id;
  },

  openNote(id) {
    flush();
    setState((s) => ({ ...s, activeNoteId: id, ui: { ...s.ui, sketchId: null } }));
  },

  updateNote(id, patch) {
    if (!state.notes[id]) return;
    setState((s) => {
      const order = s.order[0] === id ? s.order : [id, ...s.order.filter((x) => x !== id)];
      return { ...s, order, notes: { ...s.notes, [id]: { ...s.notes[id], ...patch, updatedAt: Date.now() } } };
    });
    markDirty('note', id);
  },

  deleteNote(id) {
    const sketchIds = Object.values(state.sketches)
      .filter((k) => k.noteId === id)
      .map((k) => k.id);
    setState((s) => {
      const notes = { ...s.notes };
      delete notes[id];
      const sketches = { ...s.sketches };
      sketchIds.forEach((sid) => delete sketches[sid]);
      const order = s.order.filter((x) => x !== id);
      let activeNoteId = s.activeNoteId === id ? order[0] : s.activeNoteId;
      if (!activeNoteId) {
        const n = blankNote();
        notes[n.id] = n;
        order.push(n.id);
        activeNoteId = n.id;
        dirty.notes.add(n.id);
      }
      return { ...s, notes, order, sketches, activeNoteId };
    });
    markDirty('deletedNote', id);
    sketchIds.forEach((sid) => markDirty('deletedSketch', sid));
  },

  createSketch(noteId) {
    const id = uid();
    setState((s) => {
      const count = Object.values(s.sketches).filter((k) => k.noteId === noteId).length;
      const sketch = { id, noteId, name: `Sketch ${count + 1}`, elements: [], createdAt: Date.now() };
      return { ...s, sketches: { ...s.sketches, [id]: sketch }, ui: { ...s.ui, sketchId: id, canvasOpen: true } };
    });
    markDirty('sketch', id);
    return id;
  },

  // Make sure the note has at least one sketch (safe to call repeatedly).
  ensureSketch(noteId) {
    if (Object.values(state.sketches).some((k) => k.noteId === noteId)) return;
    actions.createSketch(noteId);
  },

  setElements(id, elements) {
    if (!state.sketches[id]) return;
    setState((s) => ({ ...s, sketches: { ...s.sketches, [id]: { ...s.sketches[id], elements } } }));
    markDirty('sketch', id);
  },

  deleteSketch(id) {
    setState((s) => {
      const sketches = { ...s.sketches };
      delete sketches[id];
      return { ...s, sketches, ui: { ...s.ui, sketchId: s.ui.sketchId === id ? null : s.ui.sketchId } };
    });
    markDirty('deletedSketch', id);
  },

  setUi(patch) {
    setState((s) => ({ ...s, ui: { ...s.ui, ...patch } }));
  },
};
