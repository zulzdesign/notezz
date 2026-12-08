import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useStore, actions, init, flush, folderAccessSupported, driveConfigured, isNarrow } from './store';
import { sketchIdsIn, textOf } from './util';
import NoteEditor, { insertSketchAtCursor, findSketchPos, removeSketchFromDoc } from './NoteEditor';
import SketchCanvas from './SketchCanvas';
import { Icon } from './icons';

export default function App() {
  const status = useStore((s) => s.status);
  useEffect(() => {
    init();
  }, []);
  if (status === 'loading') return <div className="gate" />;
  if (status === 'setup') return <SetupScreen />;
  if (status === 'reconnect') return <ReconnectScreen />;
  return <Workspace />;
}

function useAsync() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const run = (fn) => async () => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      console.error(err);
      setError(err.message || String(err));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}

function SetupScreen() {
  const { busy, error, run } = useAsync();
  const canFolder = folderAccessSupported();
  return (
    <div className="gate">
      <div className="gate-card">
        <span className="brand">Notezz</span>
        <h1>Where should your notes live?</h1>
        {canFolder ? (
          <>
            <p>
              Pick a folder on this computer. Each note is saved there as a Markdown file and each sketch as an SVG, so
              you can open, back up or sync them like any other files.
            </p>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={run(actions.chooseFolder)}>
              Choose a folder
            </button>
            <button type="button" className="btn-link" disabled={busy} onClick={run(actions.useBrowserStorage)}>
              Keep notes in this browser instead
            </button>
          </>
        ) : (
          <>
            <p>
              This browser can't save to a folder on your computer (that needs Chrome, Edge or another Chromium
              browser on desktop). Notes will be kept in this browser — use Export now and then to keep a copy.
            </p>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={run(actions.useBrowserStorage)}>
              Start writing
            </button>
          </>
        )}
        {driveConfigured() && (
          <button type="button" className="btn btn-drive" disabled={busy} onClick={run(actions.useGoogleDrive)}>
            <Icon name="cloud" size={18} /> Sync with Google Drive
          </button>
        )}
        {error && <p className="gate-error">{error}</p>}
      </div>
    </div>
  );
}

const SYNC_TEXT = {
  pending: 'Saved here · not synced yet',
  syncing: 'Syncing…',
  synced: 'Synced with Drive',
  signin: 'Sign in to sync',
  offline: 'Offline — saved here',
  error: 'Sync failed — saved here',
};

function ReconnectScreen() {
  const storage = useStore((s) => s.storage);
  const { busy, error, run } = useAsync();
  return (
    <div className="gate">
      <div className="gate-card">
        <span className="brand">Notezz</span>
        <h1>Open your notes folder</h1>
        <p>
          For your privacy the browser asks again before Notezz can read <strong>{storage?.label || 'your folder'}</strong>.
        </p>
        <button type="button" className="btn btn-primary" disabled={busy} onClick={run(actions.reconnect)}>
          Allow access
        </button>
        <button type="button" className="btn-link" disabled={busy} onClick={run(actions.chooseFolder)}>
          Choose a different folder
        </button>
        {error && <p className="gate-error">{error}</p>}
      </div>
    </div>
  );
}

function StorageMenu() {
  const storage = useStore((s) => s.storage);
  const saving = useStore((s) => s.saving);
  const saveError = useStore((s) => s.saveError);
  const sync = useStore((s) => s.sync);
  const [open, setOpen] = useState(false);
  const fileRef = useRef(null);
  const { error, run } = useAsync();
  const isFolder = storage?.kind === 'folder';
  const isDrive = storage?.kind === 'drive';
  const close = (fn) => run(async () => (setOpen(false), fn()));

  useEffect(() => {
    if (!open) return;
    const close = (e) => !e.target.closest?.('.storage') && setOpen(false);
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [open]);

  return (
    <div className="storage">
      {open && (
        <div className="storage-menu" role="menu">
          {folderAccessSupported() && (
            <button type="button" role="menuitem" onClick={run(async () => (setOpen(false), actions.chooseFolder()))}>
              {isFolder ? 'Change folder…' : 'Save to a folder…'}
            </button>
          )}
          {isFolder && (
            <button type="button" role="menuitem" onClick={close(actions.useBrowserStorage)}>
              Keep in this browser instead
            </button>
          )}
          {driveConfigured() && !isDrive && (
            <button type="button" role="menuitem" onClick={close(actions.useGoogleDrive)}>
              Sync with Google Drive…
            </button>
          )}
          {isDrive && sync === 'signin' && (
            <button type="button" role="menuitem" onClick={close(actions.driveSignIn)}>
              Sign in to Google Drive
            </button>
          )}
          {isDrive && (
            <button type="button" role="menuitem" onClick={close(actions.stopDriveSync)}>
              Stop syncing (keep in this browser)
            </button>
          )}
          <button type="button" role="menuitem" onClick={() => (setOpen(false), actions.exportBackup())}>
            Export backup
          </button>
          <button type="button" role="menuitem" onClick={() => fileRef.current?.click()}>
            Import backup…
          </button>
        </div>
      )}
      <input
        ref={fileRef}
        type="file"
        accept="application/json,.json"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          setOpen(false);
          if (file) run(() => actions.importBackup(file))();
        }}
      />
      <button type="button" className="storage-btn" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <span className={`dot dot-${isDrive && saving === 'saved' ? `sync-${sync}` : saving}`} aria-hidden="true" />
        <span className="storage-text">
          <span className="storage-label">{isFolder || isDrive ? storage.label : 'This browser'}</span>
          <span className="storage-sub">
            {saving === 'error'
              ? 'Not saved — retrying'
              : saving === 'pending'
                ? 'Saving…'
                : isDrive
                  ? SYNC_TEXT[sync] || 'Saved'
                  : isFolder
                    ? 'Saved to folder'
                    : 'Saved in browser'}
          </span>
        </span>
      </button>
      {isDrive && sync === 'signin' && !open && (
        <button type="button" className="btn btn-drive storage-signin" onClick={run(actions.driveSignIn)}>
          <Icon name="cloud" size={16} /> Sign in to sync
        </button>
      )}
      {(error || (saving === 'error' && saveError)) && <p className="gate-error">{error || saveError}</p>}
    </div>
  );
}

function Workspace() {
  const notes = useStore((s) => s.notes);
  const order = useStore((s) => s.order);
  const activeId = useStore((s) => s.activeNoteId);
  const allSketches = useStore((s) => s.sketches);
  const ui = useStore((s) => s.ui);
  const note = notes[activeId];

  const editorRef = useRef(null);
  const onEditorReady = useCallback((ed) => {
    editorRef.current = ed;
  }, []);
  const [query, setQuery] = useState('');

  const noteSketches = useMemo(
    () => Object.values(allSketches).filter((k) => k.noteId === activeId).sort((a, b) => a.createdAt - b.createdAt),
    [allSketches, activeId],
  );
  const placedIds = useMemo(() => sketchIdsIn(note?.doc), [note?.doc]);
  const sketch = allSketches[ui.sketchId]?.noteId === activeId ? allSketches[ui.sketchId] : noteSketches[noteSketches.length - 1];

  // Opening the canvas on a note with no sketches starts a blank one.
  useEffect(() => {
    if (ui.canvasOpen && !sketch && note) actions.ensureSketch(note.id);
  }, [ui.canvasOpen, sketch, note]);

  const visibleNotes = useMemo(() => {
    const q = query.trim().toLowerCase();
    return order
      .map((id) => notes[id])
      .filter(Boolean)
      .filter((n) => !q || (n.title + ' ' + textOf(n.doc)).toLowerCase().includes(q));
  }, [order, notes, query]);

  if (!note) return null;

  const addToNote = () => {
    const editor = editorRef.current;
    if (!editor || !sketch) return;
    insertSketchAtCursor(editor, sketch.id);
  };

  const showInNote = () => {
    const editor = editorRef.current;
    const pos = editor && findSketchPos(editor, sketch.id);
    if (pos === null || pos === undefined) return;
    editor.view.nodeDOM(pos)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const deleteSketch = () => {
    if (!sketch) return;
    if (!window.confirm(`Delete "${sketch.name}"? It will also be removed from the note.`)) return;
    if (editorRef.current) removeSketchFromDoc(editorRef.current, sketch.id);
    actions.deleteSketch(sketch.id);
    if (noteSketches.length <= 1) actions.setUi({ canvasOpen: false });
  };

  // Phones: the sidebar covers the note, so close it once a note is picked.
  const closeSideOnPhone = () => isNarrow() && actions.setUi({ sideOpen: false });

  const deleteNote = (n) => {
    if (window.confirm(`Delete "${n.title || 'Untitled'}" and its sketches?`)) actions.deleteNote(n.id);
  };

  return (
    <div className={`app${ui.canvasOpen ? ' canvas-open' : ''}`}>
      {ui.sideOpen && (
        <nav className="sidebar" aria-label="Notes">
          <div className="side-head">
            <span className="brand">Notezz</span>
            <button type="button" className="icon-btn" onClick={() => actions.setUi({ sideOpen: false })} aria-label="Hide sidebar">
              <Icon name="sidebar" />
            </button>
          </div>
          <button type="button" className="nav-item nav-new" onClick={() => (actions.newNote(), closeSideOnPhone())}>
            <Icon name="plus" size={18} /> New note
          </button>
          <label className="search">
            <Icon name="search" size={18} />
            <span className="sr-only">Search notes</span>
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search" />
          </label>
          <p className="side-label">Recents</p>
          <ul className="note-list">
            {visibleNotes.map((n) => (
              <li key={n.id} className={n.id === activeId ? 'is-active' : ''}>
                <button type="button" className="nav-item" onClick={() => (actions.openNote(n.id), closeSideOnPhone())} aria-current={n.id === activeId ? 'page' : undefined}>
                  {n.title || 'Untitled'}
                </button>
                <button type="button" className="note-del" onClick={() => deleteNote(n)} aria-label={`Delete ${n.title || 'Untitled'}`}>
                  <Icon name="trash" size={16} />
                </button>
              </li>
            ))}
            {!visibleNotes.length && <li className="side-empty">No notes match.</li>}
          </ul>
          <StorageMenu />
        </nav>
      )}
      {ui.sideOpen && <div className="side-scrim" onClick={() => actions.setUi({ sideOpen: false })} aria-hidden="true" />}

      <main className={`note-pane sketches-${ui.sketchView}`}>
        <header className="note-head">
          <div className="note-head-left">
            {!ui.sideOpen && (
              <button type="button" className="icon-btn" onClick={() => actions.setUi({ sideOpen: true })} aria-label="Show sidebar">
                <Icon name="sidebar" />
              </button>
            )}
            <span className="note-head-title">{note.title || 'Untitled'}</span>
            <SaveBadge />
          </div>
          <div className="note-head-right">
            {placedIds.size > 0 && <SketchViewSwitch />}
            <SyncButton />
            {!ui.canvasOpen && (
              <button type="button" className="btn" onClick={() => actions.setUi({ canvasOpen: true })} aria-label="Open canvas">
                <Icon name="pen" size={16} /> <span className="btn-label">Open canvas</span>
              </button>
            )}
          </div>
        </header>
        <div className="note-scroll">
          <article className="note" key={`${note.id}:${note.rev || 0}`}>
            <label className="sr-only" htmlFor="note-title">Title</label>
            <input
              autoFocus={!note.title}
              id="note-title"
              className="note-title"
              value={note.title}
              placeholder="Untitled"
              onChange={(e) => actions.updateNote(note.id, { title: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  editorRef.current?.commands.focus('start');
                }
              }}
            />
            <NoteEditor note={note} onReady={onEditorReady} />
          </article>
        </div>
      </main>

      {ui.canvasOpen && sketch && (
        <section className="canvas-pane" aria-label="Sketch canvas">
          <SketchCanvas
            sketch={sketch}
            sketches={noteSketches}
            placed={placedIds.has(sketch.id)}
            onAddToNote={addToNote}
            onShowInNote={showInNote}
            onNew={() => actions.createSketch(note.id)}
            onDelete={deleteSketch}
            onClose={() => actions.setUi({ canvasOpen: false })}
          />
        </section>
      )}
    </div>
  );
}

const VIEW_OPTIONS = [
  { id: 'full', icon: 'image', label: 'Large sketches' },
  { id: 'thumb', icon: 'thumb', label: 'Small sketches' },
  { id: 'hidden', icon: 'eyeOff', label: 'Hide sketches' },
];

// How sketches show in the note. A reading preference: the note itself doesn't change.
function SketchViewSwitch() {
  const view = useStore((s) => s.ui.sketchView);
  return (
    <div className="seg" role="radiogroup" aria-label="Sketches in note">
      {VIEW_OPTIONS.map((o) => (
        <button
          key={o.id}
          type="button"
          role="radio"
          aria-checked={view === o.id}
          aria-label={o.label}
          title={o.label}
          className={view === o.id ? 'is-on' : ''}
          onClick={() => actions.setSketchView(o.id)}
        >
          <Icon name={o.icon} size={17} />
        </button>
      ))}
    </div>
  );
}

// "3 min ago"-style time for the Sync button's tooltip.
function ago(t) {
  if (!t) return 'not yet';
  const m = Math.round((Date.now() - t) / 60000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`;
}

const SYNC_LABEL = { pending: 'Sync', syncing: 'Syncing…', synced: 'Synced', signin: 'Sign in', offline: 'Offline', error: 'Retry' };

// Drive only. Shows whether this device's edits are in Drive; press to sync now.
function SyncButton() {
  const kind = useStore((s) => s.storage?.kind);
  const sync = useStore((s) => s.sync);
  const syncedAt = useStore((s) => s.syncedAt);
  const { busy, error, run } = useAsync();
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 30000); // keep "x min ago" fresh
    return () => clearInterval(t);
  }, []);
  if (kind !== 'drive') return null;
  const spinning = busy || sync === 'syncing';
  const title = error || `${SYNC_TEXT[sync] || 'Google Drive'}. Last synced ${ago(syncedAt)}. Press to sync now.`;
  return (
    <button
      type="button"
      className={`btn sync-btn sync-${sync}${spinning ? ' is-spinning' : ''}`}
      onClick={run(actions.syncNow)}
      disabled={spinning}
      title={title}
      aria-label={`Sync with Google Drive. ${title}`}
    >
      <Icon name={sync === 'synced' ? 'cloudCheck' : 'cloud'} size={16} />
      <span className="btn-label">{SYNC_LABEL[sync] || 'Sync'}</span>
      {sync === 'pending' && <span className="sync-dot" aria-hidden="true" />}
    </button>
  );
}

function SaveBadge() {
  const saving = useStore((s) => s.saving);
  return (
    <span className={`note-saved${saving === 'error' ? ' is-error' : ''}`} onClick={() => saving === 'error' && flush()}>
      {saving === 'error' ? 'Not saved' : saving === 'pending' ? 'Saving…' : 'Saved'}
    </span>
  );
}
