import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useStore, actions, init, flush, folderAccessSupported } from './store';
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
        <span className="brand">Margin</span>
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
        {error && <p className="gate-error">{error}</p>}
      </div>
    </div>
  );
}

function ReconnectScreen() {
  const storage = useStore((s) => s.storage);
  const { busy, error, run } = useAsync();
  return (
    <div className="gate">
      <div className="gate-card">
        <span className="brand">Margin</span>
        <h1>Open your notes folder</h1>
        <p>
          For your privacy the browser asks again before Margin can read <strong>{storage?.label || 'your folder'}</strong>.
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
  const [open, setOpen] = useState(false);
  const fileRef = useRef(null);
  const { error, run } = useAsync();
  const isFolder = storage?.kind === 'folder';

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
            <button type="button" role="menuitem" onClick={run(async () => (setOpen(false), actions.useBrowserStorage()))}>
              Keep in this browser instead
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
        <span className={`dot dot-${saving}`} aria-hidden="true" />
        <span className="storage-text">
          <span className="storage-label">{isFolder ? storage.label : 'This browser'}</span>
          <span className="storage-sub">
            {saving === 'error' ? 'Not saved — retrying' : saving === 'pending' ? 'Saving…' : isFolder ? 'Saved to folder' : 'Saved in browser'}
          </span>
        </span>
      </button>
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

  const deleteNote = (n) => {
    if (window.confirm(`Delete "${n.title || 'Untitled'}" and its sketches?`)) actions.deleteNote(n.id);
  };

  return (
    <div className={`app${ui.canvasOpen ? ' canvas-open' : ''}`}>
      {ui.sideOpen && (
        <nav className="sidebar" aria-label="Notes">
          <div className="side-head">
            <span className="brand">Margin</span>
            <button type="button" className="icon-btn" onClick={() => actions.setUi({ sideOpen: false })} aria-label="Hide sidebar">
              <Icon name="sidebar" />
            </button>
          </div>
          <button type="button" className="nav-item nav-new" onClick={() => actions.newNote()}>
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
                <button type="button" className="nav-item" onClick={() => actions.openNote(n.id)} aria-current={n.id === activeId ? 'page' : undefined}>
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

      <main className="note-pane">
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
          {!ui.canvasOpen && (
            <button type="button" className="btn" onClick={() => actions.setUi({ canvasOpen: true })}>
              <Icon name="pen" size={16} /> Open canvas
            </button>
          )}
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

function SaveBadge() {
  const saving = useStore((s) => s.saving);
  return (
    <span className={`note-saved${saving === 'error' ? ' is-error' : ''}`} onClick={() => saving === 'error' && flush()}>
      {saving === 'error' ? 'Not saved' : saving === 'pending' ? 'Saving…' : 'Saved'}
    </span>
  );
}
