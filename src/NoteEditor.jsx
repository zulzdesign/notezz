import { useEffect } from 'react';
import { useEditor, EditorContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Placeholder from '@tiptap/extension-placeholder';
import { SketchNode } from './SketchNode';
import { actions } from './store';

export default function NoteEditor({ note, onReady }) {
  const editor = useEditor(
    {
      extensions: [
        StarterKit,
        Placeholder.configure({ placeholder: 'Start writing…' }),
        SketchNode,
      ],
      content: note.doc,
      // New (untitled) notes start in the title field instead.
      autofocus: note.title ? 'end' : false,
      onUpdate: ({ editor }) => actions.updateNote(note.id, { doc: editor.getJSON() }),
    },
    [note.id],
  );

  useEffect(() => {
    onReady(editor);
  }, [editor, onReady]);

  return <EditorContent editor={editor} className="editor" />;
}

// Insert a sketch block right after the top-level block that holds the cursor.
export function insertSketchAtCursor(editor, id) {
  const { selection } = editor.state;
  const { $from } = selection;
  const pos = $from.depth >= 1 ? $from.after(1) : selection.to;
  editor.chain().insertContentAt(pos, { type: 'sketch', attrs: { id } }).run();
}

export function findSketchPos(editor, id) {
  let found = null;
  editor.state.doc.descendants((node, pos) => {
    if (found !== null) return false;
    if (node.type.name === 'sketch' && node.attrs.id === id) found = pos;
  });
  return found;
}

export function removeSketchFromDoc(editor, id) {
  const pos = findSketchPos(editor, id);
  if (pos === null) return;
  const node = editor.state.doc.nodeAt(pos);
  editor.chain().deleteRange({ from: pos, to: pos + node.nodeSize }).run();
}
