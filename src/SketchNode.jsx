// TipTap block node that shows a linked sketch inside the note.
// The node only stores the sketch id; the drawing itself lives in the store,
// so editing the sketch on the canvas updates the note instantly.
import { Node } from '@tiptap/core';
import { ReactNodeViewRenderer, NodeViewWrapper } from '@tiptap/react';
import { useStore, actions } from './store';
import { SketchElements } from './SketchView';
import { fitViewBox } from './geometry';

function SketchBlock({ node, selected }) {
  const id = node.attrs.id;
  const sketch = useStore((s) => s.sketches[id]);
  const editing = useStore((s) => s.ui.canvasOpen && s.ui.sketchId === id);

  const cls = ['sketch-block', selected && 'is-selected', editing && 'is-editing'].filter(Boolean).join(' ');

  return (
    <NodeViewWrapper as="figure" className={cls} data-drag-handle="">
      {sketch ? (
        <>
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
            <span className="sketch-edit">{editing ? 'Editing' : 'Edit sketch'}</span>
          </button>
          <figcaption contentEditable={false}>{sketch.name}</figcaption>
        </>
      ) : (
        <div className="sketch-missing" contentEditable={false}>
          This sketch was deleted. Select it and press Backspace to remove.
        </div>
      )}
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
