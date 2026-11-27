// Shape math for the sketch canvas: stroke outlines, bounds, hit tests, moves.
import { getStroke } from 'perfect-freehand';

export const strokeWidth = (el) => el.size * 0.5 + 1;
export const fontSize = (el) => 16 + el.size * 2;

function outlineToPath(points) {
  if (!points.length) return '';
  const d = points.reduce(
    (acc, [x0, y0], i, arr) => {
      const [x1, y1] = arr[(i + 1) % arr.length];
      acc.push(x0, y0, (x0 + x1) / 2, (y0 + y1) / 2);
      return acc;
    },
    ['M', ...points[0], 'Q'],
  );
  d.push('Z');
  return d.join(' ');
}

// Freehand pen / highlighter: perfect-freehand turns input points into a filled outline.
export function strokePath(el) {
  const opts =
    el.type === 'hl'
      ? { size: el.size * 3, thinning: 0, smoothing: 0.6, streamline: 0.5, simulatePressure: false }
      : { size: el.size, thinning: 0.55, smoothing: 0.5, streamline: 0.45, simulatePressure: !el.pen };
  return outlineToPath(getStroke(el.points, opts));
}

export function bounds(el) {
  if (el.type === 'pen' || el.type === 'hl') {
    const r = el.type === 'hl' ? el.size * 1.5 : el.size;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of el.points) {
      x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
    }
    return [x0 - r, y0 - r, x1 + r, y1 + r];
  }
  if (el.type === 'text') {
    const fs = fontSize(el);
    const w = Math.max(fs, el.text.length * fs * 0.45);
    return [el.x, el.y - fs * 0.8, el.x + w, el.y + fs * 0.3];
  }
  const pad = strokeWidth(el) + (el.type === 'arrow' ? 10 : 0);
  return [
    Math.min(el.x1, el.x2) - pad,
    Math.min(el.y1, el.y2) - pad,
    Math.max(el.x1, el.x2) + pad,
    Math.max(el.y1, el.y2) + pad,
  ];
}

function segDist([px, py], x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1;
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / len)) : 0;
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

export function hit(el, p, tol = 6) {
  if (el.type === 'pen' || el.type === 'hl') {
    const r = (el.type === 'hl' ? el.size * 1.5 : el.size / 2) + tol;
    const pts = el.points;
    if (pts.length === 1) return Math.hypot(p[0] - pts[0][0], p[1] - pts[0][1]) < r;
    for (let i = 1; i < pts.length; i++) {
      if (segDist(p, pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]) < r) return true;
    }
    return false;
  }
  if (el.type === 'line' || el.type === 'arrow') {
    return segDist(p, el.x1, el.y1, el.x2, el.y2) < strokeWidth(el) + tol;
  }
  const [x0, y0, x1, y1] = bounds(el);
  return p[0] > x0 - tol && p[0] < x1 + tol && p[1] > y0 - tol && p[1] < y1 + tol;
}

// Index of the top-most element under point p, or -1.
export function topHit(elements, p) {
  for (let i = elements.length - 1; i >= 0; i--) if (hit(elements[i], p)) return i;
  return -1;
}

export function translate(el, dx, dy) {
  if (el.points) return { ...el, points: el.points.map(([x, y, pr]) => [x + dx, y + dy, pr]) };
  if (el.type === 'text') return { ...el, x: el.x + dx, y: el.y + dy };
  return { ...el, x1: el.x1 + dx, y1: el.y1 + dy, x2: el.x2 + dx, y2: el.y2 + dy };
}

// viewBox that fits every element with some breathing room (used to show sketches in the note).
export function fitViewBox(elements, pad = 24) {
  if (!elements.length) return '0 0 480 200';
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const el of elements) {
    const b = bounds(el);
    x0 = Math.min(x0, b[0]); y0 = Math.min(y0, b[1]); x1 = Math.max(x1, b[2]); y1 = Math.max(y1, b[3]);
  }
  return `${x0 - pad} ${y0 - pad} ${x1 - x0 + pad * 2} ${y1 - y0 + pad * 2}`;
}
