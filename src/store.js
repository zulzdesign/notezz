// Global app state + saving.
// Components read with useStore(selector) and change things through `actions`.
// Edits mark notes/sketches as "dirty"; a debounced flush hands them to the
// storage backend (a folder of files, or this browser's storage).
import { useSyncExternalStore } from 'react';
import { uid, sketchIdsIn, textOf } from './util';
import { idbGet, idbSet, idbDel } from './storage/idb';
import { createBrowserBackend } from './storage/browserBackend';
import { createFolderBackend, folderAccessSupported } from './storage/folderBackend';
import { createDriveBackend, driveConfigured, signInToDrive, signOutOfDrive } from './storage/driveBackend';
import { migrateLocalStorage, readLegacyFolderHandle, LEGACY_BACKUP_APP, LEGACY_WELCOME_TITLE } from './storage/legacy';

export { sketchIdsIn, textOf, uid, folderAccessSupported, driveConfigured };

migrateLocalStorage(); // before the keys below are read

const MODE_KEY = 'notezz-storage'; // 'folder' | 'browser' | 'drive'
const SKETCH_VIEWS = ['full', 'thumb', 'hidden'];
const SKETCH_NAME_MAX = 60;
const UI_KEY = 'notezz-ui';
const SAVE_DELAY = 700; // save once typing pauses this long (ms)...
const SAVE_MAX_WAIT = 2000; // ...but never hold edits longer than this, even while typing non-stop
const SYNC_EVERY = 60000; // Google Drive: how often to sync while the app is open (ms)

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

const WELCOME_TITLES = ['Welcome to Notezz', LEGACY_WELCOME_TITLE];

const blankNote = (title = '', doc = EMPTY_DOC) => ({ id: uid(), title, doc, updatedAt: Date.now(), rev: 0 });

export const isNarrow = () => typeof window !== 'undefined' && window.matchMedia('(max-width: 900px)').matches;

function loadUi() {
  const defaults = { sideOpen: true, canvasOpen: true, sketchId: null, sketchView: 'full' };
  let ui;
  try {
    ui = { ...defaults, ...JSON.parse(localStorage.getItem(UI_KEY)) };
  } catch {
    ui = defaults;
  }
  if (!SKETCH_VIEWS.includes(ui.sketchView)) ui.sketchView = 'full';
  // On a phone the sidebar and canvas each cover the whole screen: start on the note.
  if (isNarrow()) ui = { ...ui, sideOpen: false, canvasOpen: false };
  return ui;
}

// Sketch names end up in the note's Markdown as image alt text: ![name](sketches/<id>.svg).
// Brackets, backslashes and line breaks would break that line, so they are removed.
export function cleanSketchName(raw) {
  return String(raw ?? '')
    .replace(/[[\]\\\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, SKETCH_NAME_MAX);
}

let state = {
  status: 'loading', // loading | setup | reconnect | ready
  storage: null, // { kind: 'folder' | 'browser' | 'drive', label }
  saving: 'saved', // saved | pending | error
  sync: null, // Google Drive only: pending | syncing | synced | signin | offline | error
  syncedAt: 0, // Google Drive only: last time this device and Drive matched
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
let dirtySince = 0; // when the oldest unsaved edit was made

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
  const now = Date.now();
  if (!dirtySince) dirtySince = now;
  clearTimeout(flushTimer);
  flushTimer = setTimeout(flush, Math.min(SAVE_DELAY, Math.max(0, dirtySince + SAVE_MAX_WAIT - now)));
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
  dirtySince = 0;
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
    // Drive: leaving the app is a good moment to sync what's been saved on the device.
    if (document.visibilityState === 'hidden') flush().then(() => state.storage?.kind === 'drive' && rescan());
    else rescan();
  });
  window.addEventListener('focus', () => rescan());
  window.addEventListener('online', () => rescan());
  // Drive: edits are saved on the device right away and synced with Drive every
  // SYNC_EVERY ms (sending this device's edits, fetching other devices'), plus when
  // the app is opened, focused or hidden, and whenever the Sync button is pressed.
  setInterval(() => {
    if (state.storage?.kind === 'drive' && document.visibilityState === 'visible') rescan();
  }, SYNC_EVERY);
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
      const welcome = blankNote('Welcome to Notezz', WELCOME_DOC);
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
    sync: storage.kind === 'drive' ? s.sync : null,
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

// Drive couldn't be reached: try again soon (5s, 10s, 20s ... up to 1 min).
// Sign-in problems wait for a click instead: browsers block the sign-in pop-up otherwise.
let retryTimer = null;
let retryDelay = 5000;
function setSync(sync) {
  setState((s) => (s.sync === sync && sync !== 'synced' ? s : { ...s, sync, syncedAt: sync === 'synced' ? Date.now() : s.syncedAt }));
  if (sync === 'offline' || sync === 'error') {
    clearTimeout(retryTimer);
    retryTimer = setTimeout(rescan, retryDelay);
    retryDelay = Math.min(retryDelay * 2, 60000);
  } else if (sync === 'synced') {
    clearTimeout(retryTimer);
    retryDelay = 5000;
  }
}

async function useDrive(carry) {
  await flush();
  backend = createDriveBackend(setSync);
  const data = await backend.load();
  // Notes from the previous storage are added to what is already in Drive.
  const extra = carry ? withoutUntouchedWelcome(carry) : null;
  if (extra && Object.keys(data.notes).length) {
    data.notes = { ...extra.notes, ...data.notes };
    data.sketches = { ...extra.sketches, ...data.sketches };
    data.order = [];
  }
  applyLoaded(data, { kind: 'drive', label: 'Google Drive' }, extra);
  if (extra) {
    Object.keys(extra.notes).forEach((id) => markDirty('note', id));
    Object.keys(extra.sketches).forEach((id) => markDirty('sketch', id));
  }
}

// The welcome note is created on every new device; don't copy it to Drive over and over.
function withoutUntouchedWelcome(carry) {
  const notes = { ...carry.notes };
  for (const n of Object.values(notes)) {
    if (WELCOME_TITLES.includes(n.title) && JSON.stringify(n.doc) === JSON.stringify(WELCOME_DOC)) delete notes[n.id];
  }
  const sketches = Object.fromEntries(Object.entries(carry.sketches).filter(([, k]) => notes[k.noteId]));
  return { notes, sketches };
}

let started = false;
export async function init() {
  if (started) return;
  started = true;
  const mode = localStorage.getItem(MODE_KEY);
  try {
    if (mode === 'browser') return await useBrowser();
    if (mode === 'drive' && driveConfigured()) return await useDrive();
    if (mode === 'folder' && folderAccessSupported()) {
      let handle = await idbGet('folder');
      if (!handle) {
        handle = await readLegacyFolderHandle();
        if (handle) await idbSet('folder', handle);
      }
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
      (changes.removedSketches || []).forEach((id) => delete sketches[id]);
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
      handle = await window.showDirectoryPicker({ id: 'notezz-notes', mode: 'readwrite', startIn: 'documents' });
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

  // Needs a click: it opens Google's sign-in window.
  async useGoogleDrive() {
    const carry = carryCurrent();
    await signInToDrive();
    localStorage.setItem(MODE_KEY, 'drive');
    await idbDel('folder').catch(() => {});
    await useDrive(carry);
  },

  // Token expired (about an hour) or was revoked: sign in again, then sync.
  async driveSignIn() {
    await signInToDrive();
    rescan();
  },

  // The Sync button. Needs a click when signed out, since it may open Google's sign-in window.
  async syncNow() {
    if (state.sync === 'signin') await signInToDrive();
    clearTimeout(retryTimer);
    await flush();
    rescan();
  },

  // Keeps the notes in this browser; the copy in Drive stays where it is.
  async stopDriveSync() {
    signOutOfDrive();
    await actions.useBrowserStorage();
  },

  exportBackup() {
    const { notes, order, sketches } = state;
    const blob = new Blob([JSON.stringify({ app: 'notezz', version: 1, notes, order, sketches }, null, 2)], {
      type: 'application/json',
    });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `notezz-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  },

  // Adds the notes from a backup file (keeps existing ones).
  async importBackup(file) {
    const data = JSON.parse(await file.text());
    if (!['notezz', LEGACY_BACKUP_APP].includes(data.app) || !data.notes) throw new Error('This is not a Notezz backup file.');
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
      const now = Date.now();
      const sketch = { id, noteId, name: `Sketch ${count + 1}`, elements: [], createdAt: now, updatedAt: now };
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
    setState((s) => ({ ...s, sketches: { ...s.sketches, [id]: { ...s.sketches[id], elements, updatedAt: Date.now() } } }));
    markDirty('sketch', id);
  },

  // Only the display name changes. Files are named by sketch id, so links in notes keep working.
  renameSketch(id, raw) {
    const sketch = state.sketches[id];
    const name = cleanSketchName(raw);
    if (!sketch || !name || name === sketch.name) return;
    setState((s) => ({ ...s, sketches: { ...s.sketches, [id]: { ...s.sketches[id], name, updatedAt: Date.now() } } }));
    markDirty('sketch', id);
    // The name is the image's alt text in the note's Markdown, so that file is rewritten too.
    if (state.notes[sketch.noteId]) markDirty('note', sketch.noteId);
  },

  deleteSketch(id) {
    setState((s) => {
      const sketches = { ...s.sketches };
      delete sketches[id];
      return { ...s, sketches, ui: { ...s.ui, sketchId: s.ui.sketchId === id ? null : s.ui.sketchId } };
    });
    markDirty('deletedSketch', id);
  },

  setSketchView(view) {
    if (SKETCH_VIEWS.includes(view)) actions.setUi({ sketchView: view });
  },

  setUi(patch) {
    setState((s) => ({ ...s, ui: { ...s.ui, ...patch } }));
  },
};
