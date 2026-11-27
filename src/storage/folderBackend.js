// Keeps notes as real files in a folder the user picked (File System Access API).
//
//   <folder>/
//     Bike rack.md              one Markdown file per note (file name = title)
//     sketches/<id>.svg         picture of each sketch (what Markdown apps show)
//     sketches/<id>.json        drawing data, so the sketch stays editable
import { toMarkdown, fromMarkdown } from '../markdown';
import { sketchToSvg } from '../svgExport';
import { uid, sketchIdsIn } from '../util';

export const folderAccessSupported = () => typeof window !== 'undefined' && 'showDirectoryPicker' in window;

const BAD_CHARS = /[\\/:*?"<>|\u0000-\u001f]/g;
const baseName = (title) => (title || '').replace(BAD_CHARS, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'Untitled';

async function writeText(dir, name, text) {
  const fh = await dir.getFileHandle(name, { create: true });
  const w = await fh.createWritable();
  await w.write(text);
  await w.close();
  return (await fh.getFile()).lastModified;
}

async function removeIfExists(dir, name) {
  try {
    await dir.removeEntry(name);
  } catch (err) {
    if (err.name !== 'NotFoundError') throw err;
  }
}

async function listFiles(dir, ext) {
  const out = [];
  for await (const [name, handle] of dir.entries()) {
    if (handle.kind === 'file' && name.endsWith(ext) && !name.startsWith('.')) {
      const file = await handle.getFile();
      out.push({ name, file });
    }
  }
  return out;
}

function readSketch(data, fallbackId, lastModified) {
  return {
    id: data.id || fallbackId,
    name: data.name || 'Sketch',
    elements: Array.isArray(data.elements) ? data.elements : [],
    createdAt: data.created || lastModified,
    noteFile: data.note || null,
  };
}

export async function createFolderBackend(dir) {
  const sketchDir = await dir.getDirectoryHandle('sketches', { create: true });
  const noteFiles = new Map(); // noteId -> { name, lastModified }
  const sketchFiles = new Map(); // sketchId -> lastModified

  const idForFile = (name) => [...noteFiles].find(([, f]) => f.name === name)?.[0];

  // Pick a file name for a note: keep the current one if it still matches the title,
  // otherwise "Title.md", "Title 2.md", ... whichever is free.
  function fileNameFor(noteId, title) {
    const base = baseName(title);
    const current = noteFiles.get(noteId)?.name;
    const escaped = base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (current && new RegExp(`^${escaped}( \\d+)?\\.md$`).test(current)) return current;
    const taken = new Set([...noteFiles].filter(([id]) => id !== noteId).map(([, f]) => f.name.toLowerCase()));
    for (let n = 1; ; n++) {
      const name = n === 1 ? `${base}.md` : `${base} ${n}.md`;
      if (!taken.has(name.toLowerCase())) return name;
    }
  }

  // Attach each sketch to the note that shows it (or the note it was drawn for).
  function linkSketches(notes, sketches) {
    const byFile = new Map([...noteFiles].map(([id, f]) => [f.name, id]));
    const placedIn = new Map();
    for (const note of Object.values(notes)) for (const sid of sketchIdsIn(note.doc)) placedIn.set(sid, note.id);
    const linked = {};
    for (const s of Object.values(sketches)) {
      const noteId = placedIn.get(s.id) || byFile.get(s.noteFile) || (notes[s.noteId] ? s.noteId : null);
      if (!noteId) continue; // belongs to no note: leave the file alone, don't load it
      const { noteFile: _drop, ...rest } = s;
      linked[s.id] = { ...rest, noteId };
    }
    return linked;
  }

  async function readSketchFiles() {
    const sketches = {};
    for (const { name, file } of await listFiles(sketchDir, '.json')) {
      try {
        const s = readSketch(JSON.parse(await file.text()), name.slice(0, -5), file.lastModified);
        sketches[s.id] = s;
        sketchFiles.set(s.id, file.lastModified);
      } catch {
        console.warn('Skipping unreadable sketch file', name);
      }
    }
    return sketches;
  }

  return {
    kind: 'folder',
    label: dir.name,

    async load() {
      noteFiles.clear();
      sketchFiles.clear();
      const notes = {};
      const files = await listFiles(dir, '.md');
      files.sort((a, b) => b.file.lastModified - a.file.lastModified);
      for (const { name, file } of files) {
        const id = uid();
        notes[id] = { id, title: name.slice(0, -3), doc: fromMarkdown(await file.text()), updatedAt: file.lastModified, rev: 0 };
        noteFiles.set(id, { name, lastModified: file.lastModified });
      }
      const sketches = linkSketches(notes, await readSketchFiles());
      return { notes, order: Object.keys(notes), sketches };
    },

    async save(batch, state) {
      const touchedSketches = new Set(batch.sketches);

      for (const id of batch.notes) {
        const note = state.notes[id];
        if (!note) continue;
        const prev = noteFiles.get(id)?.name;
        const name = fileNameFor(id, note.title);
        const lastModified = await writeText(dir, name, toMarkdown(note.doc, state.sketches));
        noteFiles.set(id, { name, lastModified });
        if (prev && prev !== name) {
          await removeIfExists(dir, prev);
          // sketches remember which note file they belong to
          for (const s of Object.values(state.sketches)) if (s.noteId === id) touchedSketches.add(s.id);
        }
      }

      for (const id of batch.deletedNotes) {
        const f = noteFiles.get(id);
        if (f) await removeIfExists(dir, f.name);
        noteFiles.delete(id);
      }

      for (const id of touchedSketches) {
        const s = state.sketches[id];
        if (!s) continue;
        const data = {
          version: 1,
          id: s.id,
          name: s.name,
          note: noteFiles.get(s.noteId)?.name || null,
          created: s.createdAt,
          elements: s.elements,
        };
        await writeText(sketchDir, `${id}.svg`, sketchToSvg(s.elements));
        sketchFiles.set(id, await writeText(sketchDir, `${id}.json`, JSON.stringify(data)));
      }

      for (const id of batch.deletedSketches) {
        await removeIfExists(sketchDir, `${id}.json`);
        await removeIfExists(sketchDir, `${id}.svg`);
        sketchFiles.delete(id);
      }
    },

    // Look for changes made outside Margin (another app, Finder, sync).
    // Skips anything with unsaved edits in Margin so typing is never overwritten.
    async rescan(state, isDirty) {
      const changes = { notes: {}, removedNotes: [], sketches: {} };
      const seen = new Set();

      for (const { name, file } of await listFiles(dir, '.md')) {
        const id = idForFile(name);
        if (id) seen.add(id);
        if (id && file.lastModified <= noteFiles.get(id).lastModified) continue;
        if (id && isDirty('note', id)) continue;
        const noteId = id || uid();
        const prevNote = state.notes[noteId];
        changes.notes[noteId] = {
          id: noteId,
          title: name.slice(0, -3),
          doc: fromMarkdown(await file.text()),
          updatedAt: file.lastModified,
          rev: (prevNote?.rev || 0) + 1,
        };
        noteFiles.set(noteId, { name, lastModified: file.lastModified });
        seen.add(noteId);
      }

      for (const id of noteFiles.keys()) {
        if (!seen.has(id) && !isDirty('note', id)) {
          changes.removedNotes.push(id);
          noteFiles.delete(id);
        }
      }

      for (const { name, file } of await listFiles(sketchDir, '.json')) {
        const sid = name.slice(0, -5);
        if (file.lastModified <= (sketchFiles.get(sid) || 0) || isDirty('sketch', sid)) continue;
        try {
          changes.sketches[sid] = readSketch(JSON.parse(await file.text()), sid, file.lastModified);
          sketchFiles.set(sid, file.lastModified);
        } catch {
          // half-written file from a sync tool: try again next time
        }
      }

      const allNotes = { ...state.notes, ...changes.notes };
      for (const id of changes.removedNotes) delete allNotes[id];
      // Re-link changed sketches, plus sketches shown in notes that changed.
      const candidates = { ...changes.sketches };
      for (const note of Object.values(changes.notes)) {
        for (const sid of sketchIdsIn(note.doc)) if (!candidates[sid] && state.sketches[sid]) candidates[sid] = state.sketches[sid];
      }
      changes.sketches = linkSketches(allNotes, candidates);

      const empty = !Object.keys(changes.notes).length && !changes.removedNotes.length && !Object.keys(changes.sketches).length;
      return empty ? null : changes;
    },
  };
}
