// TipTap block node that shows a linked sketch inside the note.
// The node only stores the sketch id; the drawing itself lives in the store,
// so editing the sketch on the canvas updates the note instantly.
//
// How sketches look is a reading preference (ui.sketchView), not part of the note:
//   full   – full width (default)
//   thumb  – small thumbnail, about a third of the width
//   hidden – a one-line chip; tap it to peek at that sketch
import { useState } from 'react';
import { Node } from '@tiptap/core';
import { ReactNodeViewRenderer, NodeViewWrapper } from '@tiptap/react';
import { useStore, actions } from './store';
import { SketchElements } from './SketchView';
import { fitViewBox } from './geometry';
import { Icon } from './icons';

// Click the name to rename. Enter saves, Escape cancels.
export function SketchName({ sketch, className = '' }) {
  const [draft, setDraft] = useState(null);
  if (draft === null) {
    return (
      <button type="button" className={`sketch-name ${className}`} onClick={() => setDraft(sketch.name)} title="Rename sketch">
        <span className="sketch-name-text">{sketch.name}</span>
        <Icon name="edit" size={14} />
      </button>
    );
  }
  const save = () => {
    actions.renameSketch(sketch.id, draft);
    setDraft(null);
  };
  return (
    <input
      className={`sketch-name-input ${className}`}
      value={draft}
      autoFocus
      maxLength={60}
      aria-label="Sketch name"
      onFocus={(e) => e.target.select()}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => {
        e.stopPropagation(); // keep keys away from the editor / canvas shortcuts
        if (e.key === 'Enter') save();
        if (e.key === 'Escape') setDraft(null);
      }}
    />
  );
}

function SketchBlock({ node, selected }) {
  const id = node.attrs.id;
  const sketch = useStore((s) => s.sketches[id]);
  const editing = useStore((s) => s.ui.canvasOpen && s.ui.sketchId === id);
  const view = useStore((s) => s.ui.sketchView);
  const [peek, setPeek] = useState(false);
  const collapsed = view === 'hidden' && !peek;

  const cls = [
    'sketch-block',
    `view-${view === 'hidden' && peek ? 'full' : view}`,
    selected && 'is-selected',
    editing && 'is-editing',
  ]
    .filter(Boolean)
    .join(' ');

  if (!sketch) {
    return (
      <NodeViewWrapper as="figure" className={cls} data-drag-handle="">
        <div className="sketch-missing" contentEditable={false}>
          This sketch was deleted. Select it and press Backspace to remove.
        </div>
      </NodeViewWrapper>
    );
  }

  if (collapsed) {
    return (
      <NodeViewWrapper as="figure" className={cls} data-drag-handle="">
        <button type="button" className="sketch-chip" contentEditable={false} onClick={() => setPeek(true)} aria-label={`Show ${sketch.name}`}>
          <Icon name="image" size={16} />
          <span>{sketch.name}</span>
        </button>
      </NodeViewWrapper>
    );
  }

  return (
    <NodeViewWrapper as="figure" className={cls} data-drag-handle="">
      <button
        type="button"
        className="sketch-card"
        contentEditable={false}
        onClick={() => actions.setUi({ canvasOpen: true, sketchId: id })}
        aria-label={`Edit ${sketch.name}`}
      >
        <svg viewBox={fitViewBox(sketch.elements)} className="sketch-svg" aria-hidden="true">
          <SketchElements elements={sketch.elements} />
        </svg>
        {!sketch.elements.length && <span className="sketch-empty">Empty sketch — click to draw</span>}
        <span className="sketch-edit">{editing ? 'Editing' : 'Edit'}</span>
      </button>
      <figcaption contentEditable={false}>
        <SketchName sketch={sketch} />
        {peek && (
          <button type="button" className="sketch-hide" onClick={() => setPeek(false)}>
            Hide
          </button>
        )}
      </figcaption>
    </NodeViewWrapper>
  );
}

export const SketchNode = Node.create({
  name: 'sketch',
  group: 'block',
  atom: true,
  draggable: true,
  selectable: true,

  addAttributes() {
    return { id: { default: null } };
  },

  parseHTML() {
    return [{ tag: 'figure[data-sketch]', getAttrs: (el) => ({ id: el.getAttribute('data-sketch') }) }];
  },

  renderHTML({ node }) {
    return ['figure', { 'data-sketch': node.attrs.id }];
  },

  addNodeView() {
    return ReactNodeViewRenderer(SketchBlock);
  },
});
