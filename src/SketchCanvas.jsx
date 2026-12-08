import { useEffect, useRef, useState } from 'react';
import { actions, getState } from './store';
import { SketchElements, SketchElement } from './SketchView';
import { topHit, hit, translate, bounds, fontSize } from './geometry';
import { Icon } from './icons';

const TOOLS = [
  { id: 'select', label: 'Select and move', key: 'v' },
  { id: 'pen', label: 'Pen', key: 'p' },
  { id: 'hl', label: 'Highlighter', key: 'h' },
  { id: 'eraser', label: 'Eraser', key: 'e' },
  { id: 'line', label: 'Line', key: 'l' },
  { id: 'arrow', label: 'Arrow', key: 'a' },
  { id: 'rect', label: 'Rectangle', key: 'r' },
  { id: 'ellipse', label: 'Ellipse', key: 'o' },
  { id: 'text', label: 'Text', key: 't' },
];

const COLORS = [
  { name: 'Black', hex: '#1B1A17' },
  { name: 'Blue', hex: '#2D5BE3' },
  { name: 'Orange', hex: '#E0702A' },
  { name: 'Green', hex: '#2E8B57' },
];

const SIZES = [
  { name: 'Thin', value: 3 },
  { name: 'Medium', value: 6 },
  { name: 'Thick', value: 11 },
];

const SHAPES = new Set(['line', 'arrow', 'rect', 'ellipse']);
const liveElements = (id) => getState().sketches[id]?.elements ?? [];

export default function SketchCanvas({ sketch, sketches, placed, onAddToNote, onShowInNote, onNew, onDelete, onClose }) {
  const [tool, setTool] = useState('pen');
  const [color, setColor] = useState(COLORS[0].hex);
  const [size, setSize] = useState(6);
  const [draft, setDraft] = useState(null);
  const [selected, setSelected] = useState(null);
  const [textBox, setTextBox] = useState(null);
  const [renaming, setRenaming] = useState(null); // draft name while renaming
  const [, rerender] = useState(0);

  const svgRef = useRef(null);
  const wrapRef = useRef(null);
  const history = useRef({}); // per-sketch undo stacks: { [id]: { past, future } }
  const drag = useRef(null);

  const id = sketch.id;
  const elements = sketch.elements;
  const h = (history.current[id] ||= { past: [], future: [] });

  useEffect(() => {
    setSelected(null);
    setDraft(null);
    setTextBox(null);
    setRenaming(null);
  }, [id]);

  const saveName = () => {
    if (renaming !== null) actions.renameSketch(id, renaming);
    setRenaming(null);
  };

  const pushHistory = (base) => {
    h.past.push(base);
    if (h.past.length > 200) h.past.shift();
    h.future = [];
    rerender((n) => n + 1);
  };

  const commit = (next) => {
    pushHistory(liveElements(id));
    actions.setElements(id, next);
  };

  const undo = () => {
    if (!h.past.length) return;
    h.future.push(liveElements(id));
    actions.setElements(id, h.past.pop());
    setSelected(null);
    rerender((n) => n + 1);
  };

  const redo = () => {
    if (!h.future.length) return;
    h.past.push(liveElements(id));
    actions.setElements(id, h.future.pop());
    setSelected(null);
    rerender((n) => n + 1);
  };

  const pointFrom = (e) => {
    const r = svgRef.current.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };

  const eraseAt = (p) => {
    const current = liveElements(id);
    const next = current.filter((el) => !hit(el, p, 8));
    if (next.length !== current.length) actions.setElements(id, next);
  };

  const commitText = () => {
    if (textBox && textBox.value.trim()) {
      const el = { type: 'text', x: textBox.x, y: textBox.y, text: textBox.value.trim(), color, size };
      commit([...liveElements(id), el]);
    }
    setTextBox(null);
    wrapRef.current?.focus({ preventScroll: true });
  };

  const onPointerDown = (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (textBox) {
      commitText();
      return;
    }
    const p = pointFrom(e);
    wrapRef.current.focus({ preventScroll: true });

    if (tool === 'text') {
      e.preventDefault();
      const fs = fontSize({ size });
      setTextBox({ x: p[0], y: p[1] + fs * 0.35, value: '' });
      return;
    }

    svgRef.current.setPointerCapture(e.pointerId);

    if (tool === 'pen' || tool === 'hl') {
      setDraft({ type: tool, points: [[p[0], p[1], e.pressure || 0.5]], color, size, pen: e.pointerType === 'pen' });
    } else if (SHAPES.has(tool)) {
      setDraft({ type: tool, x1: p[0], y1: p[1], x2: p[0], y2: p[1], color, size });
    } else if (tool === 'eraser') {
      drag.current = { mode: 'erase', base: elements };
      eraseAt(p);
    } else if (tool === 'select') {
      const i = topHit(elements, p);
      setSelected(i >= 0 ? i : null);
      if (i >= 0) drag.current = { mode: 'move', base: elements, start: p, i };
    }
  };

  const onPointerMove = (e) => {
    if (!draft && !drag.current) return;
    const p = pointFrom(e);
    if (draft) {
      if (draft.points) {
        const pts = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
        const added = pts.map((ev) => {
          const q = pointFrom(ev);
          return [q[0], q[1], ev.pressure || 0.5];
        });
        setDraft((d) => d && { ...d, points: [...d.points, ...added] });
      } else {
        setDraft((d) => {
          if (!d) return d;
          let [x2, y2] = p;
          // Shift: perfect squares / circles, or 45° lines
          if (e.shiftKey) {
            const dx = x2 - d.x1, dy = y2 - d.y1;
            if (d.type === 'rect' || d.type === 'ellipse') {
              const m = Math.max(Math.abs(dx), Math.abs(dy));
              x2 = d.x1 + Math.sign(dx || 1) * m;
              y2 = d.y1 + Math.sign(dy || 1) * m;
            } else {
              const a = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
              const len = Math.hypot(dx, dy);
              x2 = d.x1 + Math.cos(a) * len;
              y2 = d.y1 + Math.sin(a) * len;
            }
          }
          return { ...d, x2, y2 };
        });
      }
    } else if (drag.current.mode === 'erase') {
      eraseAt(p);
    } else if (drag.current.mode === 'move') {
      const { base, start, i } = drag.current;
      const dx = p[0] - start[0], dy = p[1] - start[1];
      actions.setElements(id, base.map((el, j) => (j === i ? translate(el, dx, dy) : el)));
    }
  };

  const onPointerUp = () => {
    if (draft) {
      const tiny = !draft.points && Math.hypot(draft.x2 - draft.x1, draft.y2 - draft.y1) < 4;
      if (!tiny) commit([...liveElements(id), draft]);
      setDraft(null);
    }
    if (drag.current) {
      const { base } = drag.current;
      if (liveElements(id) !== base) pushHistory(base);
      drag.current = null;
    }
  };

  const onKeyDown = (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      e.shiftKey ? redo() : undo();
    } else if (mod && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      redo();
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && selected !== null) {
      e.preventDefault();
      commit(elements.filter((_, i) => i !== selected));
      setSelected(null);
    } else if (!mod && !e.altKey) {
      const t = TOOLS.find((x) => x.key === e.key.toLowerCase());
      if (t) setTool(t.id);
    }
  };

  const selBox = selected !== null && elements[selected] ? bounds(elements[selected]) : null;
  const textFs = fontSize({ size });

  return (
    <div className="canvas-card">
      <div className="canvas-head">
        <div className="canvas-title">
          {renaming !== null ? (
            <input
              className="sketch-name-input canvas-rename"
              value={renaming}
              autoFocus
              maxLength={60}
              aria-label="Sketch name"
              onFocus={(e) => e.target.select()}
              onChange={(e) => setRenaming(e.target.value)}
              onBlur={saveName}
              onKeyDown={(e) => {
                if (e.key === 'Enter') saveName();
                if (e.key === 'Escape') setRenaming(null);
              }}
            />
          ) : (
            <>
              <label className="sr-only" htmlFor="sketch-pick">Sketch</label>
              <select
                id="sketch-pick"
                className="sketch-pick"
                value={id}
                onChange={(e) => actions.setUi({ sketchId: e.target.value })}
              >
                {sketches.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
              <button type="button" className="icon-btn" onClick={() => setRenaming(sketch.name)} aria-label="Rename sketch" title="Rename sketch">
                <Icon name="edit" size={18} />
              </button>
            </>
          )}
          <button type="button" className="icon-btn" onClick={onNew} aria-label="New sketch" title="New sketch">
            <Icon name="plus" />
          </button>
          <span className="canvas-status">{placed ? 'In note' : 'Not in note yet'}</span>
        </div>
        <div className="canvas-actions">
          <button type="button" className="icon-btn" onClick={undo} disabled={!h.past.length} aria-label="Undo" title="Undo (⌘Z)">
            <Icon name="undo" />
          </button>
          <button type="button" className="icon-btn" onClick={redo} disabled={!h.future.length} aria-label="Redo" title="Redo (⇧⌘Z)">
            <Icon name="redo" />
          </button>
          <button type="button" className="icon-btn" onClick={onDelete} aria-label="Delete sketch" title="Delete sketch">
            <Icon name="trash" />
          </button>
          {placed ? (
            <button type="button" className="btn btn-soft" onClick={onShowInNote} aria-label="In note">
              <Icon name="check" size={16} /> <span className="btn-label">In note</span>
            </button>
          ) : (
            <button type="button" className="btn btn-dark" onClick={onAddToNote} aria-label="Add to note" title="Adds the sketch under the paragraph your cursor is in">
              <Icon name="insert" size={16} /> <span className="btn-label">Add to note</span>
            </button>
          )}
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close canvas" title="Close canvas">
            <Icon name="close" />
          </button>
        </div>
      </div>

      <div ref={wrapRef} className="canvas-area" tabIndex={-1} onKeyDown={onKeyDown}>
        <svg
          ref={svgRef}
          className={`canvas-svg tool-${tool}`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          role="img"
          aria-label={`${sketch.name} drawing area`}
        >
          <SketchElements elements={elements} />
          {draft && <SketchElement el={draft} />}
          {selBox && (
            <rect
              x={selBox[0] - 4}
              y={selBox[1] - 4}
              width={selBox[2] - selBox[0] + 8}
              height={selBox[3] - selBox[1] + 8}
              fill="none"
              stroke="#2D5BE3"
              strokeDasharray="5 4"
              rx={6}
            />
          )}
        </svg>

        {textBox && (
          <input
            className="text-input"
            autoFocus
            value={textBox.value}
            placeholder="Type…"
            style={{ left: textBox.x - 4, top: textBox.y - textFs * 0.95, fontSize: textFs, color }}
            onChange={(e) => setTextBox({ ...textBox, value: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitText();
              if (e.key === 'Escape') setTextBox(null);
            }}
            onBlur={commitText}
          />
        )}

        {!elements.length && !draft && (
          <p className="canvas-hint">Draw anything. When it's ready, press "Add to note".</p>
        )}

        <div className="toolbar" role="toolbar" aria-label="Drawing tools">
          {TOOLS.map((t) => (
            <button
              key={t.id}
              type="button"
              className={`tool${tool === t.id ? ' is-on' : ''}`}
              onClick={() => setTool(t.id)}
              aria-label={t.label}
              aria-pressed={tool === t.id}
              title={`${t.label} (${t.key.toUpperCase()})`}
            >
              <Icon name={t.id} size={21} />
            </button>
          ))}
          <span className="toolbar-sep" aria-hidden="true" />
          <div role="radiogroup" aria-label="Color" className="toolbar-group">
            {COLORS.map((c) => (
              <button
                key={c.hex}
                type="button"
                role="radio"
                aria-checked={color === c.hex}
                aria-label={c.name}
                className="swatch"
                onClick={() => setColor(c.hex)}
              >
                <span style={{ background: c.hex, boxShadow: color === c.hex ? `0 0 0 2px #fff, 0 0 0 4px ${c.hex}` : 'none' }} />
              </button>
            ))}
          </div>
          <span className="toolbar-sep" aria-hidden="true" />
          <div role="radiogroup" aria-label="Size" className="toolbar-group">
            {SIZES.map((s) => (
              <button
                key={s.value}
                type="button"
                role="radio"
                aria-checked={size === s.value}
                aria-label={s.name}
                className={`size${size === s.value ? ' is-on' : ''}`}
                onClick={() => setSize(s.value)}
              >
                <span style={{ width: s.value + 3, height: s.value + 3 }} />
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
