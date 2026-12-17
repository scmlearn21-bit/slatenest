// Slatenest — infinite whiteboard (v0.1 prototype)
import { getStroke } from './vendor/perfect-freehand.js';

const $ = (s) => document.querySelector(s);
const canvas = $('#board');
const ctx = canvas.getContext('2d');

/* =========================================================
   Constants
   ========================================================= */
const GRID = 32; // world units per grid square
const PAPERS = {
  white: { label: 'White', color: '#ffffff' },
  cream: { label: 'Cream', color: '#fbf7ee' },
  dark: { label: 'Dark', color: '#1e1f24' },
  chalk: { label: 'Chalkboard', color: '#24382e' },
  blueprint: { label: 'Blueprint', color: '#1d3b6e' },
};
const BACKGROUNDS = {
  plain: 'Plain',
  dots: 'Dots',
  grid: 'Graph',
  lined: 'Lined',
  coord: 'Coordinate',
  iso: 'Isometric',
};
const COLORS = ['ink', '#e0364f', '#f08a24', '#2fa65a', '#2f6fe0', '#8b4fe0'];
const SIZES = [2.5, 5, 10];
const LS_BOARDS = 'slatenest.boards.v1';
const LS_PREFS = 'slatenest.prefs.v1';

/* =========================================================
   Storage
   ========================================================= */
function load(key, fallback) {
  try {
    const v = localStorage.getItem(key);
    return v ? JSON.parse(v) : fallback;
  } catch {
    return fallback;
  }
}
function store(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    toast('Couldn’t save — storage is full or blocked');
  }
}

const prefs = Object.assign({ input: 'auto', smoothing: 0.5, sawPen: false, mathUrl: '', mathKey: '' }, load(LS_PREFS, {}));
const savePrefs = () => store(LS_PREFS, prefs);

const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

function newBoard(opts = {}) {
  return {
    id: uid(),
    name: opts.name || 'Untitled board',
    bg: opts.bg || 'grid',
    paper: opts.paper || 'white',
    snap: opts.snap || 'hold',
    infinite: opts.infinite ?? true,
    gridSnap: opts.gridSnap ?? false,
    mathMode: opts.mathMode ?? true,
    cam: { x: 0, y: 0, z: 1 },
    items: [],
    updated: Date.now(),
  };
}

let db = load(LS_BOARDS, null);
if (!db || !Array.isArray(db.boards) || !db.boards.length) {
  const b = newBoard({ name: 'My first board' });
  db = { boards: [b], current: b.id };
}
let board = db.boards.find((b) => b.id === db.current) || db.boards[0];
let cam = board.cam;

let saveTimer = null;
function scheduleSave() {
  board.updated = Date.now();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => store(LS_BOARDS, db), 400);
}
window.addEventListener('pagehide', () => store(LS_BOARDS, db));
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') store(LS_BOARDS, db);
});

/* =========================================================
   State
   ========================================================= */
const state = {
  tool: 'pen',
  color: 'ink',
  size: SIZES[1],
  selection: new Set(),
  spaceDown: false,
};
let undoStack = [];
let redoStack = [];

function checkpoint() {
  undoStack.push(JSON.stringify(board.items));
  if (undoStack.length > 100) undoStack.shift();
  redoStack = [];
  updateUndoButtons();
}
function undo() {
  if (!undoStack.length) return;
  redoStack.push(JSON.stringify(board.items));
  board.items = JSON.parse(undoStack.pop());
  state.selection.clear();
  afterChange();
}
function redo() {
  if (!redoStack.length) return;
  undoStack.push(JSON.stringify(board.items));
  board.items = JSON.parse(redoStack.pop());
  state.selection.clear();
  afterChange();
}
function afterChange() {
  updateUndoButtons();
  scheduleSave();
  requestRender();
}
function updateUndoButtons() {
  $('#undoBtn').disabled = !undoStack.length;
  $('#redoBtn').disabled = !redoStack.length;
}

/* =========================================================
   Geometry helpers
   ========================================================= */
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const toWorld = (sx, sy) => [(sx - cam.x) / cam.z, (sy - cam.y) / cam.z];
const toScreen = (wx, wy) => [wx * cam.z + cam.x, wy * cam.z + cam.y];

function segDist(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  let t = l2 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2 : 0;
  t = clamp(t, 0, 1);
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}
function pathLength(pts) {
  let l = 0;
  for (let i = 1; i < pts.length; i++) l += dist(pts[i - 1], pts[i]);
  return l;
}
function boundsOf(pts) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of pts) {
    if (p[0] < x0) x0 = p[0];
    if (p[1] < y0) y0 = p[1];
    if (p[0] > x1) x1 = p[0];
    if (p[1] > y1) y1 = p[1];
  }
  return { x0, y0, x1, y1 };
}
function rdp(pts, eps) {
  if (pts.length < 3) return pts.slice();
  let maxD = 0, idx = 0;
  const a = pts[0], b = pts[pts.length - 1];
  for (let i = 1; i < pts.length - 1; i++) {
    const d = segDist(pts[i], a, b);
    if (d > maxD) { maxD = d; idx = i; }
  }
  if (maxD > eps) {
    const left = rdp(pts.slice(0, idx + 1), eps);
    const right = rdp(pts.slice(idx), eps);
    return left.slice(0, -1).concat(right);
  }
  return [a, b];
}

/* =========================================================
   Items: ink | shape | text
   ========================================================= */
const pathCache = new WeakMap();
let boundsCache = new WeakMap();
const isBoxItem = (item) => item.t === 'text' || item.t === 'math';
function touch(item) {
  pathCache.delete(item);
  boundsCache.delete(item);
}

function isDarkPaper() {
  return ['dark', 'chalk', 'blueprint'].includes(board.paper);
}
function resolveColor(c) {
  if (c === 'ink') return isDarkPaper() ? '#f4f4f6' : '#1b1b1f';
  return c;
}

function textLines(item) {
  return item.text.split('\n');
}
function textWidth(item) {
  ctx.save();
  ctx.font = `500 ${item.size}px ${getComputedStyle(document.body).fontFamily}`;
  const w = Math.max(...textLines(item).map((l) => ctx.measureText(l).width), 4);
  ctx.restore();
  return w;
}

function itemBounds(item) {
  let b = boundsCache.get(item);
  if (b) return b;
  if (item.t === 'text') {
    const w = textWidth(item);
    const h = textLines(item).length * item.size * 1.25;
    b = { x0: item.x, y0: item.y, x1: item.x + w, y1: item.y + h };
  } else if (item.t === 'math') {
    const [w, h] = mathSize(item);
    b = { x0: item.x, y0: item.y, x1: item.x + w, y1: item.y + h };
  } else {
    const r = item.t === 'ink' ? item.size : item.size / 2;
    const bb = boundsOf(item.pts);
    b = { x0: bb.x0 - r, y0: bb.y0 - r, x1: bb.x1 + r, y1: bb.y1 + r };
  }
  boundsCache.set(item, b);
  return b;
}

function strokeOptions(item, last = true) {
  const hl = item.tool === 'highlighter';
  return {
    size: hl ? item.size * 3.2 : item.size * 1.6,
    thinning: hl ? 0 : item.pen ? 0.62 : 0.5,
    smoothing: 0.5 + prefs.smoothing * 0.4,
    streamline: 0.25 + prefs.smoothing * 0.55,
    simulatePressure: !item.pen,
    start: { taper: false, cap: true },
    end: { taper: false, cap: true },
    last,
  };
}

function outlinePath(outline) {
  if (outline.length < 2) return null;
  const d = ['M', outline[0][0].toFixed(2), outline[0][1].toFixed(2), 'Q'];
  for (let i = 0; i < outline.length; i++) {
    const [x0, y0] = outline[i];
    const [x1, y1] = outline[(i + 1) % outline.length];
    d.push(x0.toFixed(2), y0.toFixed(2), ((x0 + x1) / 2).toFixed(2), ((y0 + y1) / 2).toFixed(2));
  }
  d.push('Z');
  return new Path2D(d.join(' '));
}

function inkPath(item, last = true) {
  let p = last ? pathCache.get(item) : null;
  if (p) return p;
  p = outlinePath(getStroke(item.pts, strokeOptions(item, last)));
  if (last && p) pathCache.set(item, p);
  return p;
}

function drawItem(c, item) {
  const color = resolveColor(item.color);
  if (item.t === 'ink') {
    const p = inkPath(item);
    if (!p) return;
    c.fillStyle = color;
    if (item.tool === 'highlighter') {
      c.globalAlpha = 0.33;
      c.fill(p);
      c.globalAlpha = 1;
    } else {
      c.fill(p);
    }
  } else if (item.t === 'shape') {
    c.strokeStyle = color;
    c.lineWidth = item.size;
    c.lineCap = 'round';
    c.lineJoin = 'round';
    c.beginPath();
    item.pts.forEach((p, i) => (i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1])));
    if (item.closed) c.closePath();
    c.stroke();
  } else if (item.t === 'text') {
    c.fillStyle = color;
    c.textBaseline = 'top';
    c.font = `500 ${item.size}px ${getComputedStyle(document.body).fontFamily}`;
    textLines(item).forEach((line, i) => c.fillText(line, item.x, item.y + i * item.size * 1.25));
  } else if (item.t === 'math') {
    const m = mathImage(item.latex, color);
    const [w, h] = mathSize(item);
    if (m.ready) {
      c.drawImage(m.img, item.x, item.y, w, h);
    } else {
      // placeholder while MathJax loads
      c.fillStyle = color;
      c.globalAlpha = 0.35;
      c.textBaseline = 'top';
      c.font = `italic ${item.size * 0.8}px ui-monospace, Menlo, monospace`;
      c.fillText(item.latex, item.x, item.y, w);
      c.globalAlpha = 1;
    }
  }
}

function hitItem(item, p, tol) {
  const b = itemBounds(item);
  if (p[0] < b.x0 - tol || p[0] > b.x1 + tol || p[1] < b.y0 - tol || p[1] > b.y1 + tol) return false;
  if (isBoxItem(item)) return true;
  const r = tol + (item.t === 'ink' ? item.size * 0.8 : item.size / 2);
  const pts = item.pts;
  if (pts.length === 1) return dist(p, pts[0]) <= r;
  for (let i = 1; i < pts.length; i++) if (segDist(p, pts[i - 1], pts[i]) <= r) return true;
  if (item.closed && segDist(p, pts[pts.length - 1], pts[0]) <= r) return true;
  return false;
}

function topItemAt(p, tol) {
  for (let i = board.items.length - 1; i >= 0; i--) if (hitItem(board.items[i], p, tol)) return board.items[i];
  return null;
}

function translateItem(item, dx, dy) {
  if (isBoxItem(item)) {
    item.x += dx;
    item.y += dy;
  } else {
    for (const p of item.pts) {
      p[0] += dx;
      p[1] += dy;
    }
  }
  touch(item);
}
function scaleItem(item, ax, ay, s) {
  if (isBoxItem(item)) {
    item.x = ax + (item.x - ax) * s;
    item.y = ay + (item.y - ay) * s;
    item.size *= s;
  } else {
    for (const p of item.pts) {
      p[0] = ax + (p[0] - ax) * s;
      p[1] = ay + (p[1] - ay) * s;
    }
    if (item.t === 'ink') item.size *= s;
  }
  touch(item);
}

/* =========================================================
   Shape recognition (shape perfecting)
   ========================================================= */
function ellipsePts(cx, cy, rx, ry, n = 72) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    out.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]);
  }
  return out;
}
function polyError(pts, poly) {
  let total = 0;
  for (const p of pts) {
    let m = Infinity;
    for (let i = 0; i < poly.length; i++) m = Math.min(m, segDist(p, poly[i], poly[(i + 1) % poly.length]));
    total += m;
  }
  return total / pts.length;
}
function ellipseError(pts, cx, cy, rx, ry) {
  let total = 0;
  const r = (rx + ry) / 2;
  for (const p of pts) {
    const k = Math.hypot((p[0] - cx) / rx, (p[1] - cy) / ry);
    total += Math.abs(k - 1) * r;
  }
  return total / pts.length;
}
function snapAngle(a, b) {
  const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
  const step = Math.PI / 4;
  const snapped = Math.round(ang / step) * step;
  if (Math.abs(ang - snapped) < (7 * Math.PI) / 180) {
    const l = dist(a, b);
    return [a[0] + Math.cos(snapped) * l, a[1] + Math.sin(snapped) * l];
  }
  return b;
}

function recognize(raw, strict = false) {
  const pts = raw.map((p) => [p[0], p[1]]);
  if (pts.length < 5) return null;
  const bb = boundsOf(pts);
  const w = bb.x1 - bb.x0;
  const h = bb.y1 - bb.y0;
  const diag = Math.hypot(w, h);
  if (diag * cam.z < 24) return null;
  const len = pathLength(pts);
  const first = pts[0];
  const last = pts[pts.length - 1];
  const gap = dist(first, last);

  // Straight line
  if (gap / len > 0.94) {
    return { kind: 'line', closed: false, pts: [first, snapAngle(first, last)] };
  }
  // Must be (nearly) closed for the rest
  if (gap > diag * 0.3) return null;

  const cx = (bb.x0 + bb.x1) / 2;
  const cy = (bb.y0 + bb.y1) / 2;
  const candidates = [];

  // Ellipse / circle
  let rx = Math.max(w / 2, 1);
  let ry = Math.max(h / 2, 1);
  candidates.push({ kind: 'ellipse', err: ellipseError(pts, cx, cy, rx, ry), make: () => {
    if (Math.abs(rx - ry) / Math.max(rx, ry) < 0.14) rx = ry = (rx + ry) / 2;
    return ellipsePts(cx, cy, rx, ry);
  } });

  // Axis-aligned rectangle
  const rect = [[bb.x0, bb.y0], [bb.x1, bb.y0], [bb.x1, bb.y1], [bb.x0, bb.y1]];
  candidates.push({ kind: 'rect', err: polyError(pts, rect), make: () => rect });

  // Triangle / rotated quad from simplification
  let simp = rdp(pts, diag * 0.09);
  if (simp.length > 2 && dist(simp[0], simp[simp.length - 1]) < diag * 0.3) simp = simp.slice(0, -1);
  if (simp.length === 3 || simp.length === 4) {
    candidates.push({ kind: simp.length === 3 ? 'triangle' : 'quad', err: polyError(pts, simp), make: () => simp });
  }

  // a nearly-straight rectangle should come out perfectly straight
  const rectC = candidates.find((c) => c.kind === 'rect');
  const quadC = candidates.find((c) => c.kind === 'quad');
  if (rectC && quadC) {
    const nearlyStraight = simp.every((p, i) => {
      const q = simp[(i + 1) % simp.length];
      const ang = Math.abs(Math.atan2(q[1] - p[1], q[0] - p[0])) % (Math.PI / 2);
      return Math.min(ang, Math.PI / 2 - ang) < (6 * Math.PI) / 180;
    });
    if (nearlyStraight || rectC.err < quadC.err * 1.6) quadC.err = Infinity;
  }

  candidates.sort((a, b) => a.err - b.err);
  const best = candidates[0];
  if (best.err > diag * (strict ? 0.045 : 0.07)) return null;
  return { kind: best.kind, closed: true, pts: best.make() };
}

function gridSnapShape(shape) {
  if (!board.gridSnap || board.bg === 'plain') return shape;
  const s = (v) => Math.round(v / GRID) * GRID;
  if (shape.kind === 'ellipse') {
    const bb = boundsOf(shape.pts);
    const x0 = s(bb.x0), y0 = s(bb.y0), x1 = s(bb.x1), y1 = s(bb.y1);
    if (x1 === x0 || y1 === y0) return shape;
    return { ...shape, pts: ellipsePts((x0 + x1) / 2, (y0 + y1) / 2, (x1 - x0) / 2, (y1 - y0) / 2) };
  }
  return { ...shape, pts: shape.pts.map((p) => [s(p[0]), s(p[1])]) };
}

/* =========================================================
   Rendering
   ========================================================= */
let renderQueued = false;
function requestRender() {
  if (!renderQueued) {
    renderQueued = true;
    requestAnimationFrame(render);
  }
}

let viewW = 0, viewH = 0, dpr = 1;
function resize() {
  dpr = Math.min(window.devicePixelRatio || 1, 3);
  viewW = window.innerWidth;
  viewH = window.innerHeight;
  canvas.width = Math.round(viewW * dpr);
  canvas.height = Math.round(viewH * dpr);
  requestRender();
}
window.addEventListener('resize', resize);

function drawBackground(c, w, h, camera, bg, paper, scale = 1) {
  c.fillStyle = PAPERS[paper].color;
  c.fillRect(0, 0, w, h);
  if (bg === 'plain') return;
  const dark = ['dark', 'chalk', 'blueprint'].includes(paper);
  const minor = dark ? 'rgba(255,255,255,0.13)' : 'rgba(30,40,80,0.11)';
  const major = dark ? 'rgba(255,255,255,0.24)' : 'rgba(30,40,80,0.2)';

  // pick a grid step that stays a comfortable size on screen (Ziteboard-style)
  let step = GRID;
  while (step * camera.z < 14 * scale) step *= 2;
  while (step * camera.z > 56 * scale && step > GRID / 64) step /= 2;
  const s = step * camera.z;
  const ox = ((camera.x % s) + s) % s;
  const oy = ((camera.y % s) + s) % s;

  c.lineWidth = 1;
  if (bg === 'dots') {
    c.fillStyle = major;
    const r = clamp(s / 22, 1, 2) * scale;
    for (let x = ox; x < w; x += s) for (let y = oy; y < h; y += s) {
      c.beginPath();
      c.arc(x, y, r, 0, Math.PI * 2);
      c.fill();
    }
  } else if (bg === 'grid' || bg === 'coord') {
    for (let x = ox; x < w; x += s) {
      const k = Math.round((x - camera.x) / s);
      c.strokeStyle = k % 5 === 0 ? major : minor;
      c.beginPath(); c.moveTo(Math.round(x) + 0.5, 0); c.lineTo(Math.round(x) + 0.5, h); c.stroke();
    }
    for (let y = oy; y < h; y += s) {
      const k = Math.round((y - camera.y) / s);
      c.strokeStyle = k % 5 === 0 ? major : minor;
      c.beginPath(); c.moveTo(0, Math.round(y) + 0.5); c.lineTo(w, Math.round(y) + 0.5); c.stroke();
    }
    if (bg === 'coord') {
      const axis = dark ? 'rgba(255,255,255,0.75)' : 'rgba(20,25,45,0.75)';
      c.strokeStyle = axis;
      c.lineWidth = 1.5 * scale;
      c.beginPath();
      c.moveTo(camera.x, 0); c.lineTo(camera.x, h);
      c.moveTo(0, camera.y); c.lineTo(w, camera.y);
      c.stroke();
      if (scale === 1) {
        c.fillStyle = axis;
        c.font = '11px ' + getComputedStyle(document.body).fontFamily;
        const unit = step / GRID;
        const fmt = (v) => (Math.abs(v) < 1e-9 ? '' : +v.toPrecision(4) + '');
        c.textAlign = 'center';
        c.textBaseline = 'top';
        const ly = clamp(camera.y + 4, 4, h - 16);
        for (let x = ox; x < w; x += s) {
          const k = Math.round((x - camera.x) / s);
          if (k % 5 === 0) c.fillText(fmt(k * unit), x, ly);
        }
        c.textAlign = 'right';
        c.textBaseline = 'middle';
        const lx = clamp(camera.x - 5, 24, w - 4);
        for (let y = oy; y < h; y += s) {
          const k = Math.round((y - camera.y) / s);
          if (k % 5 === 0) c.fillText(fmt(-k * unit), lx, y);
        }
        c.textAlign = 'left';
      }
    }
  } else if (bg === 'lined') {
    const ls = s * 1.0;
    const loy = ((camera.y % ls) + ls) % ls;
    c.strokeStyle = dark ? 'rgba(140,180,255,0.25)' : 'rgba(70,120,220,0.22)';
    for (let y = loy; y < h; y += ls) {
      c.beginPath(); c.moveTo(0, Math.round(y) + 0.5); c.lineTo(w, Math.round(y) + 0.5); c.stroke();
    }
    // margin line
    const mx = camera.x - 2 * GRID * camera.z;
    if (mx > -2 && mx < w) {
      c.strokeStyle = 'rgba(224,54,79,0.35)';
      c.beginPath(); c.moveTo(mx, 0); c.lineTo(mx, h); c.stroke();
    }
  } else if (bg === 'iso') {
    c.fillStyle = major;
    const rowH = (s * Math.sqrt(3)) / 2;
    const r = clamp(s / 22, 1, 2) * scale;
    const firstRow = Math.floor(-camera.y / rowH) - 1;
    for (let row = firstRow; row * rowH + camera.y < h + rowH; row++) {
      const y = row * rowH + camera.y;
      const shift = (((row % 2) + 2) % 2) * (s / 2);
      const x0 = (((camera.x + shift) % s) + s) % s;
      for (let x = x0; x < w; x += s) {
        c.beginPath();
        c.arc(x, y, r, 0, Math.PI * 2);
        c.fill();
      }
    }
  }
}

let live = null; // in-progress ink / shape preview

function render() {
  renderQueued = false;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  drawBackground(ctx, viewW, viewH, cam, board.bg, board.paper);

  ctx.setTransform(dpr * cam.z, 0, 0, dpr * cam.z, dpr * cam.x, dpr * cam.y);
  const [vx0, vy0] = toWorld(0, 0);
  const [vx1, vy1] = toWorld(viewW, viewH);
  const editing = textEditor && textEditor.existing;
  const visible = (it) => {
    if (it === editing) return false; // hidden while its text box is open
    const b = itemBounds(it);
    return !(b.x1 < vx0 || b.x0 > vx1 || b.y1 < vy0 || b.y0 > vy1);
  };
  // highlighter goes behind everything else
  for (const it of board.items) if (it.tool === 'highlighter' && visible(it)) drawItem(ctx, it);
  for (const it of board.items) if (it.tool !== 'highlighter' && visible(it)) drawItem(ctx, it);

  if (live) {
    if (live.shape) {
      drawItem(ctx, { t: 'shape', color: live.item.color, size: live.item.size, pts: live.shape.pts, closed: live.shape.closed });
    } else {
      const p = inkPath(live.item, false);
      if (p) {
        ctx.fillStyle = resolveColor(live.item.color);
        if (live.item.tool === 'highlighter') ctx.globalAlpha = 0.33;
        ctx.fill(p);
        ctx.globalAlpha = 1;
      }
    }
  }

  // eraser cursor + marquee + selection in screen space
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (drag && drag.kind === 'marquee') {
    const [ax, ay] = drag.startScreen;
    const [bx, by] = drag.curScreen;
    ctx.fillStyle = 'rgba(79,107,237,0.08)';
    ctx.strokeStyle = 'rgba(79,107,237,0.8)';
    ctx.lineWidth = 1;
    ctx.fillRect(Math.min(ax, bx), Math.min(ay, by), Math.abs(bx - ax), Math.abs(by - ay));
    ctx.strokeRect(Math.min(ax, bx) + 0.5, Math.min(ay, by) + 0.5, Math.abs(bx - ax), Math.abs(by - ay));
  }
  if (drag && drag.kind === 'lasso' && drag.pts.length > 1) {
    ctx.beginPath();
    drag.pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
    ctx.closePath();
    ctx.fillStyle = 'rgba(139,79,224,0.08)';
    ctx.fill();
    ctx.strokeStyle = '#8b4fe0';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 5]);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  if (mathSession && mathSession.bounds) {
    const [ax, ay] = toScreen(mathSession.bounds.x0, mathSession.bounds.y0);
    const [bx, by] = toScreen(mathSession.bounds.x1, mathSession.bounds.y1);
    ctx.fillStyle = 'rgba(139,79,224,0.07)';
    ctx.strokeStyle = '#8b4fe0';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 5]);
    ctx.fillRect(ax - 6, ay - 6, bx - ax + 12, by - ay + 12);
    ctx.strokeRect(ax - 6, ay - 6, bx - ax + 12, by - ay + 12);
    ctx.setLineDash([]);
  }
  if (eraserCursor) {
    ctx.strokeStyle = isDarkPaper() ? 'rgba(255,255,255,0.6)' : 'rgba(0,0,0,0.4)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(eraserCursor[0], eraserCursor[1], eraserRadius(), 0, Math.PI * 2);
    ctx.stroke();
  }
  drawSelection();
  updateZoomLabel();
}

function selectionBounds() {
  if (!state.selection.size) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const it of state.selection) {
    const b = itemBounds(it);
    x0 = Math.min(x0, b.x0); y0 = Math.min(y0, b.y0);
    x1 = Math.max(x1, b.x1); y1 = Math.max(y1, b.y1);
  }
  return { x0, y0, x1, y1 };
}
function selectionScreenRect() {
  const b = selectionBounds();
  if (!b) return null;
  const [sx0, sy0] = toScreen(b.x0, b.y0);
  const [sx1, sy1] = toScreen(b.x1, b.y1);
  const pad = 6;
  return { x0: sx0 - pad, y0: sy0 - pad, x1: sx1 + pad, y1: sy1 + pad };
}
function drawSelection() {
  const menu = $('#selMenu');
  const r = selectionScreenRect();
  if (!r) {
    menu.classList.add('hidden');
    return;
  }
  ctx.strokeStyle = '#4f6bed';
  ctx.lineWidth = 1.5;
  ctx.setLineDash([5, 4]);
  ctx.strokeRect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0);
  ctx.setLineDash([]);
  // resize handle
  ctx.fillStyle = '#fff';
  ctx.strokeStyle = '#4f6bed';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(r.x1, r.y1, 8, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  if (!drag || (drag.kind !== 'move' && drag.kind !== 'scale')) {
    menu.classList.remove('hidden');
    const mw = menu.offsetWidth || 86;
    const left = clamp((r.x0 + r.x1) / 2 - mw / 2, 8, viewW - mw - 8);
    const top = r.y0 - 54 > 70 ? r.y0 - 54 : r.y1 + 14;
    menu.style.left = left + 'px';
    menu.style.top = top + 'px';
  } else {
    menu.classList.add('hidden');
  }
}
function onResizeHandle(sx, sy) {
  const r = selectionScreenRect();
  return r && Math.hypot(sx - r.x1, sy - r.y1) < 22;
}
function insideSelection(sx, sy) {
  const r = selectionScreenRect();
  return r && sx >= r.x0 && sx <= r.x1 && sy >= r.y0 && sy <= r.y1;
}

/* =========================================================
   Camera
   ========================================================= */
function zoomLimits() {
  return board.infinite ? [0.02, 64] : [0.25, 4];
}
function zoomAt(sx, sy, newZ) {
  const [lo, hi] = zoomLimits();
  newZ = clamp(newZ, lo, hi);
  const [wx, wy] = toWorld(sx, sy);
  cam.z = newZ;
  cam.x = sx - wx * newZ;
  cam.y = sy - wy * newZ;
  scheduleSave();
  requestRender();
}
function updateZoomLabel() {
  $('#zoomLabel').textContent = Math.round(cam.z * 100) + '%';
}
function fitAll() {
  if (!board.items.length) {
    cam.x = viewW / 2;
    cam.y = viewH / 2;
    cam.z = 1;
  } else {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const it of board.items) {
      const b = itemBounds(it);
      x0 = Math.min(x0, b.x0); y0 = Math.min(y0, b.y0);
      x1 = Math.max(x1, b.x1); y1 = Math.max(y1, b.y1);
    }
    const pad = 80;
    const [lo, hi] = zoomLimits();
    const z = clamp(Math.min((viewW - pad * 2) / (x1 - x0 || 1), (viewH - pad * 2 - 80) / (y1 - y0 || 1)), lo, Math.min(hi, 2));
    cam.z = z;
    cam.x = viewW / 2 - ((x0 + x1) / 2) * z;
    cam.y = viewH / 2 - ((y0 + y1) / 2) * z;
  }
  scheduleSave();
  requestRender();
}

/* =========================================================
   Input
   ========================================================= */
function effectiveInput() {
  if (prefs.input === 'auto') return prefs.sawPen ? 'pencil' : 'touch';
  return prefs.input;
}

const touches = new Map(); // pointerId -> [x,y] for finger navigation / pinch
let drag = null;           // current drawing / editing gesture
let nav = null;            // current finger navigation gesture
let eraserCursor = null;

const eraserRadius = () => Math.max(10, state.size * 2.2);

function screenPoint(e) {
  return [e.clientX, e.clientY];
}

function notePen(e) {
  if (e.pointerType === 'pen' && !prefs.sawPen) {
    prefs.sawPen = true;
    savePrefs();
    if (prefs.input === 'auto') toast('✏️ Apple Pencil detected — fingers now scroll & zoom. Change in Settings.');
  }
}

canvas.addEventListener('pointerdown', (e) => {
  notePen(e);
  closeTextEditor();
  const sp = screenPoint(e);
  const mode = effectiveInput();

  // ---- fingers ----
  if (e.pointerType === 'touch') {
    touches.set(e.pointerId, sp);
    canvas.setPointerCapture(e.pointerId);
    const fingerDraws = mode !== 'pencil' && state.tool !== 'hand';
    if (touches.size === 1 && fingerDraws && !drag) {
      startDrag(e, sp);
      if (drag) drag.byTouch = e.pointerId;
      return;
    }
    // second finger (or pencil mode): cancel any finger stroke and navigate
    if (drag && drag.byTouch !== undefined) cancelDrag();
    startNav();
    return;
  }

  // ---- mouse pan: middle / right button, space, or hand tool ----
  if (e.pointerType === 'mouse' && (e.button === 1 || e.button === 2 || state.spaceDown || state.tool === 'hand')) {
    canvas.setPointerCapture(e.pointerId);
    drag = { kind: 'pan', id: e.pointerId, last: sp };
    canvas.style.cursor = 'grabbing';
    return;
  }
  if (e.pointerType === 'pen' && state.tool === 'hand') {
    canvas.setPointerCapture(e.pointerId);
    drag = { kind: 'pan', id: e.pointerId, last: sp };
    return;
  }
  if (e.button !== 0 && e.pointerType === 'mouse') return;
  if (drag) return;
  canvas.setPointerCapture(e.pointerId);
  startDrag(e, sp);
});

canvas.addEventListener('pointermove', (e) => {
  const sp = screenPoint(e);
  if (e.pointerType === 'touch' && touches.has(e.pointerId)) {
    touches.set(e.pointerId, sp);
    if (nav) {
      moveNav();
      return;
    }
  }
  if (state.tool === 'eraser' && e.pointerType !== 'touch') {
    eraserCursor = sp;
    requestRender();
  }
  if (!drag || drag.id !== e.pointerId) return;
  const events = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
  moveDrag(e, events.length ? events : [e], sp);
});

function endPointer(e, cancelled = false) {
  if (e.pointerType === 'touch') {
    touches.delete(e.pointerId);
    if (nav) {
      if (touches.size === 0) endNav();
      else startNav(); // re-anchor with remaining finger(s)
    }
  }
  if (drag && drag.id === e.pointerId) {
    if (cancelled) cancelDrag();
    else endDrag(e);
  }
}
canvas.addEventListener('pointerup', (e) => endPointer(e));
canvas.addEventListener('pointercancel', (e) => endPointer(e, true));
canvas.addEventListener('pointerleave', (e) => {
  if (e.pointerType !== 'touch') {
    eraserCursor = null;
    requestRender();
  }
});
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
document.addEventListener('gesturestart', (e) => e.preventDefault());
document.addEventListener('gesturechange', (e) => e.preventDefault());

// ---- finger navigation (pan + pinch zoom + two-finger tap undo) ----
function startNav() {
  const pts = [...touches.values()];
  if (!pts.length) return;
  const c = pts.length > 1 ? [(pts[0][0] + pts[1][0]) / 2, (pts[0][1] + pts[1][1]) / 2] : pts[0];
  const d = pts.length > 1 ? dist(pts[0], pts[1]) : 0;
  const prev = nav;
  nav = {
    c0: c,
    d0: d,
    z0: cam.z,
    world: toWorld(c[0], c[1]),
    fingers: pts.length,
    maxFingers: Math.max(pts.length, prev ? prev.maxFingers : 0),
    t0: prev ? prev.t0 : performance.now(),
    moved: prev ? prev.moved : 0,
  };
}
function moveNav() {
  const pts = [...touches.values()];
  if (!pts.length) return;
  if (pts.length !== nav.fingers) {
    startNav();
    return;
  }
  const c = pts.length > 1 ? [(pts[0][0] + pts[1][0]) / 2, (pts[0][1] + pts[1][1]) / 2] : pts[0];
  let z = cam.z;
  if (pts.length > 1 && nav.d0 > 0) {
    const [lo, hi] = zoomLimits();
    z = clamp((nav.z0 * dist(pts[0], pts[1])) / nav.d0, lo, hi);
  }
  nav.moved = Math.max(nav.moved, dist(c, nav.c0) + (pts.length > 1 ? Math.abs(dist(pts[0], pts[1]) - nav.d0) : 0));
  cam.z = z;
  cam.x = c[0] - nav.world[0] * z;
  cam.y = c[1] - nav.world[1] * z;
  requestRender();
}
function endNav() {
  const quick = performance.now() - nav.t0 < 280 && nav.moved < 12;
  if (quick && nav.maxFingers === 2) undo();
  else if (quick && nav.maxFingers === 3) redo();
  nav = null;
  scheduleSave();
}

// ---- drawing / editing gestures ----
function pressureOf(e) {
  return e.pointerType === 'pen' ? clamp(e.pressure || 0.5, 0.05, 1) : 0.5;
}

function startDrag(e, sp) {
  const wp = toWorld(sp[0], sp[1]);
  const tool = state.tool;
  closeMathPanel();

  // Resize handle wins for any tool except eraser
  if (state.selection.size && tool !== 'eraser' && onResizeHandle(sp[0], sp[1])) {
    const b = selectionBounds();
    checkpoint();
    drag = {
      kind: 'scale', id: e.pointerId,
      anchor: [b.x0, b.y0],
      startDist: Math.max(dist(wp, [b.x0, b.y0]), 1),
      orig: [...state.selection].map((it) => [it, JSON.parse(JSON.stringify(it))]),
    };
    return;
  }

  if (tool === 'pen' || tool === 'highlighter') {
    state.selection.clear();
    const item = {
      t: 'ink',
      tool,
      color: state.color,
      size: tool === 'highlighter' ? state.size * 1.4 : state.size,
      pen: e.pointerType === 'pen',
      pts: [[wp[0], wp[1], pressureOf(e)]],
    };
    live = { item, shape: null };
    drag = { kind: 'draw', id: e.pointerId, holdAnchor: sp, holdTimer: null };
    armHold();
  } else if (tool === 'eraser') {
    state.selection.clear();
    drag = { kind: 'erase', id: e.pointerId, removed: false };
    eraseAt(sp);
  } else if (tool === 'select') {
    const hit = topItemAt(wp, 8 / cam.z);
    if (state.selection.size && insideSelection(sp[0], sp[1])) {
      checkpoint();
      drag = { kind: 'move', id: e.pointerId, last: wp, moved: false };
    } else if (hit) {
      state.selection = new Set([hit]);
      checkpoint();
      drag = { kind: 'move', id: e.pointerId, last: wp, moved: false };
    } else {
      state.selection.clear();
      drag = { kind: 'marquee', id: e.pointerId, startScreen: sp, curScreen: sp };
    }
  } else if (tool === 'text') {
    const hit = topItemAt(wp, 4 / cam.z);
    drag = { kind: 'text', id: e.pointerId, at: wp, edit: hit && isBoxItem(hit) ? hit : null };
  } else if (tool === 'math') {
    state.selection.clear();
    closeMathPanel();
    drag = { kind: 'lasso', id: e.pointerId, pts: [sp] };
  }
  requestRender();
}

function armHold() {
  if (!drag || drag.kind !== 'draw') return;
  clearTimeout(drag.holdTimer);
  if (board.snap !== 'hold' || live.item.tool !== 'pen') return;
  drag.holdTimer = setTimeout(() => {
    if (!drag || drag.kind !== 'draw' || !live || live.shape) return;
    const shape = recognize(live.item.pts);
    if (shape) {
      live.shape = gridSnapShape(shape);
      requestRender();
    }
  }, 550);
}

function moveDrag(e, events, sp) {
  const wp = toWorld(sp[0], sp[1]);
  switch (drag.kind) {
    case 'draw': {
      if (live.shape) return; // snapped — wait for lift
      for (const ce of events) {
        const p = toWorld(ce.clientX, ce.clientY);
        live.item.pts.push([p[0], p[1], pressureOf(ce)]);
      }
      if (dist(sp, drag.holdAnchor) > 4) {
        drag.holdAnchor = sp;
        armHold();
      }
      requestRender();
      break;
    }
    case 'erase':
      for (const ce of events) eraseAt([ce.clientX, ce.clientY]);
      eraserCursor = sp;
      requestRender();
      break;
    case 'pan':
      cam.x += sp[0] - drag.last[0];
      cam.y += sp[1] - drag.last[1];
      drag.last = sp;
      requestRender();
      break;
    case 'move': {
      const dx = wp[0] - drag.last[0];
      const dy = wp[1] - drag.last[1];
      for (const it of state.selection) translateItem(it, dx, dy);
      drag.last = wp;
      drag.moved = true;
      requestRender();
      break;
    }
    case 'scale': {
      const s = clamp(dist(wp, drag.anchor) / drag.startDist, 0.05, 50);
      for (const [it, orig] of drag.orig) {
        Object.assign(it, JSON.parse(JSON.stringify(orig)));
        scaleItem(it, drag.anchor[0], drag.anchor[1], s);
      }
      requestRender();
      break;
    }
    case 'marquee':
      drag.curScreen = sp;
      requestRender();
      break;
    case 'lasso':
      for (const ce of events) drag.pts.push([ce.clientX, ce.clientY]);
      requestRender();
      break;
  }
}

function endDrag() {
  const d = drag;
  drag = null;
  canvas.style.cursor = '';
  switch (d.kind) {
    case 'draw': {
      clearTimeout(d.holdTimer);
      let shape = live.shape;
      if (!shape && board.snap === 'auto' && live.item.tool === 'pen' && live.item.pts.length > 10) {
        const r = recognize(live.item.pts, true);
        const bb = boundsOf(live.item.pts);
        if (r && Math.hypot(bb.x1 - bb.x0, bb.y1 - bb.y0) * cam.z > 60) shape = gridSnapShape(r);
      }
      checkpoint();
      if (shape) {
        const item = { t: 'shape', kind: shape.kind, color: live.item.color, size: live.item.size, pts: shape.pts, closed: shape.closed };
        board.items.push(item);
        state.selection = new Set([item]); // so it can be resized right away
      } else {
        const it = live.item;
        it.pts = it.pts.map((p) => [+p[0].toFixed(2), +p[1].toFixed(2), +p[2].toFixed(3)]);
        board.items.push(it);
      }
      live = null;
      afterChange();
      break;
    }
    case 'erase':
      eraserCursor = null;
      afterChange();
      break;
    case 'move':
    case 'scale':
      if (d.kind === 'move' && !d.moved) undoStack.pop();
      afterChange();
      break;
    case 'marquee': {
      const [ax, ay] = toWorld(...d.startScreen);
      const [bx, by] = toWorld(...d.curScreen);
      const x0 = Math.min(ax, bx), x1 = Math.max(ax, bx), y0 = Math.min(ay, by), y1 = Math.max(ay, by);
      state.selection = new Set(board.items.filter((it) => {
        const b = itemBounds(it);
        return b.x0 >= x0 && b.x1 <= x1 && b.y0 >= y0 && b.y1 <= y1;
      }));
      requestRender();
      break;
    }
    case 'text':
      if (d.edit && d.edit.t === 'math') openMathPanel({ item: d.edit });
      else openTextEditor(d.at, d.edit);
      break;
    case 'lasso':
      finishLasso(d.pts);
      break;
    case 'pan':
      scheduleSave();
      break;
  }
}

function cancelDrag() {
  if (!drag) return;
  clearTimeout(drag.holdTimer);
  if (drag.kind === 'draw') live = null;
  drag = null;
  requestRender();
}

function eraseAt(sp) {
  const wp = toWorld(sp[0], sp[1]);
  const tol = eraserRadius() / cam.z;
  for (let i = board.items.length - 1; i >= 0; i--) {
    if (hitItem(board.items[i], wp, tol)) {
      if (!drag.removed) {
        checkpoint();
        drag.removed = true;
      }
      board.items.splice(i, 1);
    }
  }
}

// ---- mouse wheel / trackpad ----
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  if (e.ctrlKey || e.metaKey) {
    zoomAt(e.clientX, e.clientY, cam.z * Math.exp(-e.deltaY * 0.01));
  } else {
    cam.x -= e.deltaX;
    cam.y -= e.deltaY;
    scheduleSave();
    requestRender();
  }
}, { passive: false });

/* =========================================================
   Text tool
   ========================================================= */
let textEditor = null;
function openTextEditor(at, existing) {
  closeTextEditor();
  const size = existing ? existing.size : 18 + state.size * 2.4;
  const ta = document.createElement('textarea');
  ta.className = 'text-editor';
  const pos = existing ? [existing.x, existing.y] : at;
  const [sx, sy] = toScreen(pos[0], pos[1]);
  ta.style.left = sx + 'px';
  ta.style.top = sy + 'px';
  ta.style.fontSize = size * cam.z + 'px';
  ta.style.fontWeight = '500';
  ta.style.color = resolveColor(existing ? existing.color : state.color);
  ta.value = existing ? existing.text : '';
  ta.rows = 1;
  const fit = () => {
    ta.style.height = 'auto';
    ta.style.width = 'auto';
    ta.style.height = ta.scrollHeight + 'px';
    ta.style.width = Math.max(60, ta.scrollWidth + 8) + 'px';
  };
  ta.addEventListener('input', fit);
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') ta.blur();
    e.stopPropagation();
  });
  ta.addEventListener('blur', () => closeTextEditor());
  document.body.appendChild(ta);
  textEditor = { ta, pos, size, existing, color: existing ? existing.color : state.color };
  ta.focus(); // must be synchronous so iPad opens the keyboard
  fit();
  requestRender();
}
function closeTextEditor() {
  if (!textEditor) return;
  const { ta, pos, size, existing, color } = textEditor;
  textEditor = null;
  const text = ta.value.replace(/\s+$/, '');
  ta.remove();
  if (existing) {
    if (text !== existing.text) {
      checkpoint();
      if (text) {
        existing.text = text;
        touch(existing);
      } else {
        board.items.splice(board.items.indexOf(existing), 1);
      }
      afterChange();
    }
  } else if (text) {
    checkpoint();
    board.items.push({ t: 'text', x: pos[0], y: pos[1], text, size, color });
    afterChange();
  }
  requestRender();
}

/* =========================================================
   Keyboard
   ========================================================= */
window.addEventListener('keydown', (e) => {
  if (e.target.closest && e.target.closest('input, textarea, dialog')) return;
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    e.shiftKey ? redo() : undo();
  } else if (mod && e.key.toLowerCase() === 'y') {
    e.preventDefault();
    redo();
  } else if (mod && e.key.toLowerCase() === 'd' && state.selection.size) {
    e.preventDefault();
    duplicateSelection();
  } else if ((e.key === 'Delete' || e.key === 'Backspace') && state.selection.size) {
    deleteSelection();
  } else if (e.key === ' ' && !state.spaceDown) {
    state.spaceDown = true;
    canvas.style.cursor = 'grab';
  } else if (!mod) {
    const map = { p: 'pen', h: 'highlighter', e: 'eraser', v: 'select', t: 'text' };
    if (board.mathMode) map.m = 'math';
    if (map[e.key.toLowerCase()]) setTool(map[e.key.toLowerCase()]);
    if (e.key === '=' || e.key === '+') zoomAt(viewW / 2, viewH / 2, cam.z * 1.25);
    if (e.key === '-') zoomAt(viewW / 2, viewH / 2, cam.z / 1.25);
    if (e.key === '0') zoomAt(viewW / 2, viewH / 2, 1);
    if (e.key === 'Escape') {
      state.selection.clear();
      requestRender();
    }
  }
});
window.addEventListener('keyup', (e) => {
  if (e.key === ' ') {
    state.spaceDown = false;
    canvas.style.cursor = '';
  }
});

/* =========================================================
   Selection actions
   ========================================================= */
function deleteSelection() {
  if (!state.selection.size) return;
  checkpoint();
  board.items = board.items.filter((it) => !state.selection.has(it));
  state.selection.clear();
  afterChange();
}
function duplicateSelection() {
  if (!state.selection.size) return;
  checkpoint();
  const copies = [...state.selection].map((it) => {
    const c = JSON.parse(JSON.stringify(it));
    translateItem(c, 24 / cam.z, 24 / cam.z);
    return c;
  });
  board.items.push(...copies);
  state.selection = new Set(copies);
  afterChange();
}
$('#delBtn').addEventListener('click', deleteSelection);
$('#dupBtn').addEventListener('click', duplicateSelection);

/* =========================================================
   Toolbar
   ========================================================= */
function setTool(tool) {
  state.tool = tool;
  document.querySelectorAll('.tool').forEach((b) => b.classList.toggle('active', b.dataset.tool === tool));
  if (tool !== 'select') {
    state.selection.clear();
  }
  if (tool !== 'eraser') eraserCursor = null;
  canvas.style.cursor = tool === 'hand' ? 'grab' : tool === 'text' ? 'text' : tool === 'select' ? 'default' : 'crosshair';
  requestRender();
}
document.querySelectorAll('.tool').forEach((b) => b.addEventListener('click', () => setTool(b.dataset.tool)));

function buildColors() {
  const wrap = $('#colors');
  wrap.innerHTML = '';
  for (const c of COLORS) {
    const b = document.createElement('button');
    b.className = 'swatch' + (c === 'ink' ? ' ink' : '') + (c === state.color ? ' active' : '');
    b.title = c === 'ink' ? 'Ink (black on light boards, white on dark)' : c;
    if (c !== 'ink') b.style.background = c;
    b.addEventListener('click', () => {
      state.color = c;
      if (state.selection.size) {
        checkpoint();
        for (const it of state.selection) it.color = c;
        afterChange();
      }
      if (state.tool === 'eraser' || state.tool === 'hand' || state.tool === 'select') {
        if (!state.selection.size) setTool('pen');
      }
      buildColors();
    });
    wrap.appendChild(b);
  }
}
function buildSizes() {
  const wrap = $('#sizes');
  wrap.innerHTML = '';
  SIZES.forEach((s, i) => {
    const b = document.createElement('button');
    b.className = 'size-btn' + (s === state.size ? ' active' : '');
    b.title = ['Thin', 'Medium', 'Thick'][i];
    const dot = document.createElement('span');
    dot.style.width = dot.style.height = 4 + i * 4 + 'px';
    b.appendChild(dot);
    b.addEventListener('click', () => {
      state.size = s;
      buildSizes();
    });
    wrap.appendChild(b);
  });
}

$('#undoBtn').addEventListener('click', undo);
$('#redoBtn').addEventListener('click', redo);
$('#zoomIn').addEventListener('click', () => zoomAt(viewW / 2, viewH / 2, cam.z * 1.25));
$('#zoomOut').addEventListener('click', () => zoomAt(viewW / 2, viewH / 2, cam.z / 1.25));
$('#zoomLabel').addEventListener('click', () => zoomAt(viewW / 2, viewH / 2, 1));
$('#fitBtn').addEventListener('click', fitAll);

/* =========================================================
   Toast
   ========================================================= */
let toastTimer = null;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), 3200);
}

/* =========================================================
   Boards drawer
   ========================================================= */
function thumbnail(b, w = 108, h = 80) {
  const c = document.createElement('canvas');
  const r = 2;
  c.width = w * r;
  c.height = h * r;
  const g = c.getContext('2d');
  g.scale(r, r);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const prevBoard = board;
  board = b; // itemBounds/resolveColor read the active board's paper
  for (const it of b.items) {
    const bb = itemBounds(it);
    x0 = Math.min(x0, bb.x0); y0 = Math.min(y0, bb.y0);
    x1 = Math.max(x1, bb.x1); y1 = Math.max(y1, bb.y1);
  }
  const z = b.items.length ? Math.min(w / (x1 - x0 + 40), h / (y1 - y0 + 40), 1) : 0.4;
  const camT = b.items.length
    ? { z, x: w / 2 - ((x0 + x1) / 2) * z, y: h / 2 - ((y0 + y1) / 2) * z }
    : { z, x: w / 2, y: h / 2 };
  drawBackground(g, w, h, camT, b.bg, b.paper, 0.5);
  g.setTransform(r * camT.z, 0, 0, r * camT.z, r * camT.x, r * camT.y);
  for (const it of b.items) drawItem(g, it);
  board = prevBoard;
  return c;
}

function renderBoardList() {
  const list = $('#boardList');
  list.innerHTML = '';
  const sorted = [...db.boards].sort((a, b) => b.updated - a.updated);
  for (const b of sorted) {
    const row = document.createElement('div');
    row.className = 'board-item' + (b.id === board.id ? ' current' : '');
    const th = document.createElement('div');
    th.className = 'board-thumb';
    th.appendChild(thumbnail(b));
    const meta = document.createElement('div');
    meta.className = 'board-meta';
    const name = document.createElement('b');
    name.textContent = b.name;
    const when = document.createElement('small');
    when.textContent = new Date(b.updated).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    meta.append(name, when);
    const del = document.createElement('button');
    del.className = 'board-del';
    del.title = 'Delete board';
    del.innerHTML = '<svg viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>';
    del.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!confirm(`Delete “${b.name}”? This can’t be undone.`)) return;
      db.boards = db.boards.filter((x) => x.id !== b.id);
      if (!db.boards.length) db.boards.push(newBoard({ name: 'My first board' }));
      if (b.id === board.id) switchBoard(db.boards[0].id);
      store(LS_BOARDS, db);
      renderBoardList();
    });
    row.append(th, meta, del);
    row.addEventListener('click', () => {
      switchBoard(b.id);
      closeDrawer();
    });
    list.appendChild(row);
  }
}

function switchBoard(id) {
  closeTextEditor();
  closeMathPanel();
  store(LS_BOARDS, db);
  board = db.boards.find((b) => b.id === id) || db.boards[0];
  db.current = board.id;
  cam = board.cam;
  undoStack = [];
  redoStack = [];
  state.selection.clear();
  live = null;
  drag = null;
  updateUndoButtons();
  applyBoardChrome();
  requestRender();
  store(LS_BOARDS, db);
}

function applyBoardChrome() {
  $('#boardName').textContent = board.name;
  document.title = board.name + ' · Slatenest';
  const dark = isDarkPaper();
  document.querySelector('meta[name="theme-color"]').content = PAPERS[board.paper].color;
  document.body.style.background = PAPERS[board.paper].color;
  document.body.classList.toggle('dark-paper', dark);
  $('#mathTool').classList.toggle('hidden', !board.mathMode);
  if (!board.mathMode && state.tool === 'math') setTool('pen');
  if (!board.mathMode) closeMathPanel();
}

function openDrawer() {
  renderBoardList();
  $('#drawer').classList.remove('hidden');
  $('#drawerScrim').classList.remove('hidden');
}
function closeDrawer() {
  $('#drawer').classList.add('hidden');
  $('#drawerScrim').classList.add('hidden');
}
$('#boardsBtn').addEventListener('click', openDrawer);
$('#drawerScrim').addEventListener('click', closeDrawer);

/* =========================================================
   Board dialog (new + edit)
   ========================================================= */
const boardDialog = $('#boardDialog');
const boardForm = $('#boardForm');
let editingBoard = null;
let draft = null;

function chipCanvas(bg, paper) {
  const c = document.createElement('canvas');
  c.width = 116;
  c.height = 84;
  const g = c.getContext('2d');
  g.scale(2, 2);
  drawBackground(g, 58, 42, { x: 29, y: 21, z: 0.5 }, bg, paper, 0.5);
  return c;
}

function buildBoardChips() {
  const bgWrap = $('#bgChips');
  bgWrap.innerHTML = '';
  for (const [key, label] of Object.entries(BACKGROUNDS)) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip' + (draft.bg === key ? ' active' : '');
    b.append(chipCanvas(key, draft.paper), document.createTextNode(label));
    b.addEventListener('click', () => {
      draft.bg = key;
      buildBoardChips();
    });
    bgWrap.appendChild(b);
  }
  const pWrap = $('#paperChips');
  pWrap.innerHTML = '';
  for (const [key, p] of Object.entries(PAPERS)) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip' + (draft.paper === key ? ' active' : '');
    const dot = document.createElement('span');
    dot.className = 'paper-dot';
    dot.style.background = p.color;
    b.append(dot, document.createTextNode(p.label));
    b.addEventListener('click', () => {
      draft.paper = key;
      buildBoardChips();
    });
    pWrap.appendChild(b);
  }
}

function openBoardDialog(target) {
  editingBoard = target;
  const src = target || { name: '', bg: 'grid', paper: 'white', snap: 'hold', infinite: true, gridSnap: false, mathMode: true };
  draft = { bg: src.bg, paper: src.paper };
  $('#boardDialogTitle').textContent = target ? 'Board settings' : 'New board';
  $('#boardOkBtn').textContent = target ? 'Save' : 'Create';
  boardForm.name.value = target ? target.name : '';
  boardForm.snap.value = src.snap;
  boardForm.infinite.checked = src.infinite;
  boardForm.gridSnap.checked = src.gridSnap;
  boardForm.mathMode.checked = !!src.mathMode;
  buildBoardChips();
  boardDialog.showModal();
}

boardDialog.addEventListener('close', () => {
  if (boardDialog.returnValue !== 'ok') return;
  const values = {
    name: boardForm.name.value.trim() || 'Untitled board',
    bg: draft.bg,
    paper: draft.paper,
    snap: boardForm.snap.value || 'hold',
    infinite: boardForm.infinite.checked,
    gridSnap: boardForm.gridSnap.checked,
    mathMode: boardForm.mathMode.checked,
  };
  if (editingBoard) {
    Object.assign(editingBoard, values);
    if (!editingBoard.infinite) {
      const [lo, hi] = zoomLimits();
      cam.z = clamp(cam.z, lo, hi);
    }
    applyBoardChrome();
    scheduleSave();
    requestRender();
  } else {
    const b = newBoard(values);
    b.cam = { x: viewW / 2, y: viewH / 2, z: 1 };
    db.boards.push(b);
    switchBoard(b.id);
    closeDrawer();
    toast('New board ready ✨');
  }
});

$('#newBoardBtn').addEventListener('click', () => openBoardDialog(null));
$('#boardSettingsBtn').addEventListener('click', () => openBoardDialog(board));

/* =========================================================
   Account settings
   ========================================================= */
const settingsDialog = $('#settingsDialog');
const settingsForm = $('#settingsForm');
function syncSmoothLabel() {
  $('#smoothVal').textContent = Math.round(settingsForm.smoothing.value * 100) + '%';
}
$('#settingsBtn').addEventListener('click', () => {
  settingsForm.input.value = prefs.input;
  settingsForm.smoothing.value = prefs.smoothing;
  settingsForm.mathUrl.value = prefs.mathUrl;
  settingsForm.mathKey.value = prefs.mathKey;
  syncSmoothLabel();
  settingsDialog.showModal();
});
settingsForm.smoothing.addEventListener('input', syncSmoothLabel);
settingsDialog.addEventListener('close', () => {
  prefs.input = settingsForm.input.value || 'auto';
  prefs.smoothing = parseFloat(settingsForm.smoothing.value);
  prefs.mathUrl = settingsForm.mathUrl.value.trim();
  prefs.mathKey = settingsForm.mathKey.value.trim();
  savePrefs();
  for (const it of board.items) touch(it);
  requestRender();
});

/* =========================================================
   Calculator
   ========================================================= */
const calc = $('#calc');
const calcInput = $('#calcInput');
const calcResult = $('#calcResult');
let mathjs = null;
let lastAnswer = null;
const calcHistory = [];

const MATHJS_URL = 'https://cdn.jsdelivr.net/npm/mathjs@13.2.0/lib/browser/math.js';
let mathLoading = null;
function loadMath() {
  if (mathjs) return Promise.resolve(mathjs);
  if (!mathLoading) {
    mathLoading = new Promise((resolve) => {
      const s = document.createElement('script');
      s.src = MATHJS_URL;
      s.onload = () => resolve((mathjs = window.math || null));
      s.onerror = () => {
        mathLoading = null; // allow a retry later
        s.remove();
        resolve(null);
      };
      document.head.appendChild(s);
    });
  }
  return mathLoading;
}

const KEYS = [
  ['C', 'fn'], ['(', ''], [')', ''], ['÷', 'op'],
  ['7', ''], ['8', ''], ['9', ''], ['×', 'op'],
  ['4', ''], ['5', ''], ['6', ''], ['−', 'op'],
  ['1', ''], ['2', ''], ['3', ''], ['+', 'op'],
  ['0', ''], ['.', ''], ['⌫', 'fn'], ['=', 'eq'],
];
const SCI = ['sin(', 'cos(', 'tan(', '√(', '^', 'ln(', 'log(', 'π', 'e', '!', 'asin(', 'acos(', 'atan(', 'x²', 'ans'];

function buildCalc() {
  const keys = $('#calcKeys');
  for (const [k, cls] of KEYS) {
    const b = document.createElement('button');
    b.textContent = k;
    if (cls) b.className = cls;
    b.addEventListener('click', () => calcKey(k));
    keys.appendChild(b);
  }
  const sci = $('#calcSci');
  for (const k of SCI) {
    const b = document.createElement('button');
    b.textContent = k.replace('(', '');
    b.addEventListener('click', () => calcKey(k));
    sci.appendChild(b);
  }
}

function insertAtCursor(txt) {
  const s = calcInput.selectionStart ?? calcInput.value.length;
  const e = calcInput.selectionEnd ?? calcInput.value.length;
  calcInput.value = calcInput.value.slice(0, s) + txt + calcInput.value.slice(e);
  const pos = s + txt.length;
  calcInput.setSelectionRange(pos, pos);
}

function calcKey(k) {
  if (k === 'C') {
    calcInput.value = '';
    calcResult.textContent = '';
  } else if (k === '⌫') {
    const s = calcInput.selectionStart ?? calcInput.value.length;
    if (s > 0) {
      calcInput.value = calcInput.value.slice(0, s - 1) + calcInput.value.slice(s);
      calcInput.setSelectionRange(s - 1, s - 1);
    }
  } else if (k === '=') {
    evaluateCalc(true);
    return;
  } else if (k === 'x²') {
    insertAtCursor('^2');
  } else if (k === 'ans') {
    if (lastAnswer !== null) insertAtCursor('ans');
  } else {
    insertAtCursor(k);
  }
  evaluateCalc(false);
}

// calculator symbols → math.js syntax (log = base 10, ln = natural log)
function normalizeExpr(expr) {
  return expr
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/−/g, '-')
    .replace(/π/g, 'pi')
    .replace(/√/g, 'sqrt')
    .replace(/\blog\(/g, 'log10(')
    .replace(/\bln\(/g, 'log(');
}

function formatNum(v) {
  if (typeof v === 'number') {
    if (!isFinite(v)) return String(v);
    return String(+v.toPrecision(12));
  }
  return mathjs.format(v, { precision: 12 });
}

async function evaluateCalc(commit) {
  const raw = calcInput.value.trim();
  if (!raw) {
    calcResult.textContent = '';
    return;
  }
  const m = await loadMath();
  if (!m) {
    calcResult.textContent = 'Calculator needs internet the first time';
    calcResult.classList.add('err');
    return;
  }
  try {
    const val = m.evaluate(normalizeExpr(raw), { ans: lastAnswer ?? 0 });
    if (typeof val === 'function' || val === undefined) throw new Error();
    const out = formatNum(val);
    calcResult.classList.remove('err');
    calcResult.textContent = '= ' + out;
    if (commit) {
      lastAnswer = val;
      calcHistory.unshift({ expr: raw, out });
      if (calcHistory.length > 30) calcHistory.pop();
      renderCalcHistory();
      calcInput.value = out;
      calcResult.textContent = '';
    }
  } catch {
    calcResult.textContent = commit ? 'Hmm, can’t calculate that' : '';
    calcResult.classList.toggle('err', commit);
  }
}

function renderCalcHistory() {
  const h = $('#calcHistory');
  h.innerHTML = '';
  for (const entry of calcHistory) {
    const b = document.createElement('button');
    b.innerHTML = '';
    b.append(document.createTextNode(entry.expr + ' = '));
    const strong = document.createElement('b');
    strong.textContent = entry.out;
    b.appendChild(strong);
    b.title = 'Use this answer';
    b.addEventListener('click', () => {
      calcInput.value = entry.out;
      evaluateCalc(false);
    });
    h.appendChild(b);
  }
}

calcInput.addEventListener('keydown', (e) => {
  e.stopPropagation();
  if (e.key === 'Enter') {
    e.preventDefault();
    evaluateCalc(true);
  }
});
calcInput.addEventListener('input', () => evaluateCalc(false));

$('#calcBtn').addEventListener('click', () => {
  calc.classList.toggle('hidden');
  if (!calc.classList.contains('hidden')) loadMath();
});
$('#calcClose').addEventListener('click', () => calc.classList.add('hidden'));
$('#calcMode').addEventListener('click', () => {
  const sci = $('#calcSci');
  sci.classList.toggle('hidden');
  $('#calcMode').textContent = sci.classList.contains('hidden') ? 'Sci' : 'Basic';
});
$('#calcDrop').addEventListener('click', async () => {
  const raw = calcInput.value.trim();
  if (!raw) return;
  const m = await loadMath();
  let text = raw;
  try {
    const out = formatNum(m.evaluate(normalizeExpr(raw), { ans: lastAnswer ?? 0 }));
    text = out === raw ? out : `${raw} = ${out}`;
  } catch {
    /* drop the raw text */
  }
  const [wx, wy] = toWorld(viewW / 2 - 60, viewH / 2 - 20);
  checkpoint();
  const item = { t: 'text', x: wx, y: wy, text, size: 26 / cam.z, color: state.color };
  board.items.push(item);
  setTool('select');
  state.selection = new Set([item]);
  afterChange();
  toast('Added to your board — drag it anywhere');
});

// drag the calculator around
(() => {
  const head = $('#calcHead');
  let start = null;
  head.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    const r = calc.getBoundingClientRect();
    start = { x: e.clientX, y: e.clientY, left: r.left, top: r.top };
    head.setPointerCapture(e.pointerId);
  });
  head.addEventListener('pointermove', (e) => {
    if (!start) return;
    const left = clamp(start.left + e.clientX - start.x, 4, window.innerWidth - calc.offsetWidth - 4);
    const top = clamp(start.top + e.clientY - start.y, 4, window.innerHeight - 60);
    calc.style.left = left + 'px';
    calc.style.top = top + 'px';
    calc.style.right = 'auto';
  });
  head.addEventListener('pointerup', () => (start = null));
})();

/* =========================================================
   Math mode: lasso handwriting → LaTeX → clean math on the board
   ========================================================= */
const MATHJAX_URL = 'https://cdn.jsdelivr.net/npm/mathjax@3.2.2/es5/tex-svg-full.js';
const EM_PER_EX = 0.45; // rough MathJax ex → em
let mjLoading = null;

function loadMathJax() {
  if (mjLoading) return mjLoading;
  mjLoading = new Promise((resolve) => {
    window.MathJax = {
      svg: { fontCache: 'none' },
      startup: {
        typeset: false,
        ready() {
          window.MathJax.startup.defaultReady();
          resolve(window.MathJax);
        },
      },
    };
    const s = document.createElement('script');
    s.src = MATHJAX_URL;
    s.async = true;
    s.onerror = () => {
      mjLoading = null;
      s.remove();
      resolve(null);
    };
    document.head.appendChild(s);
  });
  return mjLoading;
}

// LaTeX → { svgEl, wEx, hEx } or throws with MathJax's error message
function texToSvg(MJ, latex) {
  const node = MJ.tex2svg(latex, { display: true });
  const err = node.querySelector('[data-mjx-error]');
  if (err) throw new Error(err.getAttribute('data-mjx-error'));
  const svg = node.querySelector('svg');
  return { svg, wEx: parseFloat(svg.getAttribute('width')) || 1, hEx: parseFloat(svg.getAttribute('height')) || 1 };
}

const mathCache = new Map();
function mathImage(latex, color) {
  const key = latex + '\u0000' + color;
  let entry = mathCache.get(key);
  if (entry) return entry;
  entry = { ready: false, wEx: Math.max(2, latex.length * 1.1), hEx: 2.6 };
  mathCache.set(key, entry);
  loadMathJax().then((MJ) => {
    if (!MJ) return;
    try {
      const { svg, wEx, hEx } = texToSvg(MJ, latex);
      const el = svg.cloneNode(true);
      const PX = 24; // intrinsic resolution per ex; drawn scaled
      el.setAttribute('width', wEx * PX);
      el.setAttribute('height', hEx * PX);
      el.setAttribute('style', `color:${color}`);
      if (!el.getAttribute('xmlns')) el.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      const img = new Image();
      img.onload = () => {
        Object.assign(entry, { img, wEx, hEx, ready: true });
        boundsCache = new WeakMap(); // sizes changed
        requestRender();
      };
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(el));
    } catch {
      entry.bad = true;
    }
  });
  return entry;
}
function mathSize(item) {
  const m = mathImage(item.latex, resolveColor(item.color));
  return [m.wEx * EM_PER_EX * item.size, m.hEx * EM_PER_EX * item.size];
}

function pointInPoly(p, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function finishLasso(screenPts) {
  requestRender();
  // a tap (not a loop) on existing math → edit it
  if (pathLength(screenPts) < 14) {
    const hit = topItemAt(toWorld(...screenPts[0]), 6 / cam.z);
    if (hit && hit.t === 'math') openMathPanel({ item: hit });
    return;
  }
  const poly = screenPts.map((p) => toWorld(p[0], p[1]));
  const inside = (it) => {
    if (it.t === 'ink' && it.tool !== 'highlighter') {
      const n = it.pts.filter((p) => pointInPoly(p, poly)).length;
      return n / it.pts.length >= 0.6;
    }
    if (it.t === 'shape') return it.pts.every((p) => pointInPoly(p, poly));
    return false;
  };
  const strokes = board.items.filter(inside);
  if (!strokes.length) {
    const math = board.items.find((it) => it.t === 'math' && pointInPoly([itemBounds(it).x0, itemBounds(it).y0], poly));
    if (math) openMathPanel({ item: math });
    else toast('Circle some handwritten math to convert it');
    return;
  }
  openMathPanel({ strokes });
}

function strokesBounds(items) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const it of items) {
    const b = itemBounds(it);
    x0 = Math.min(x0, b.x0); y0 = Math.min(y0, b.y0);
    x1 = Math.max(x1, b.x1); y1 = Math.max(y1, b.y1);
  }
  return { x0, y0, x1, y1 };
}

// black-on-white PNG of just the lassoed strokes, for the AI reader
function rasterizeStrokes(items) {
  const b = strokesBounds(items);
  const pad = 24;
  const w = b.x1 - b.x0 + pad * 2;
  const h = b.y1 - b.y0 + pad * 2;
  const s = Math.min(1200 / w, 600 / h, 3);
  const c = document.createElement('canvas');
  c.width = Math.max(32, Math.round(w * s));
  c.height = Math.max(32, Math.round(h * s));
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.setTransform(s, 0, 0, s, (pad - b.x0) * s, (pad - b.y0) * s);
  for (const it of items) drawItem(g, { ...it, color: '#000000' });
  return c.toDataURL('image/png');
}

// Slatenest's own reader (Supabase Edge Function). The publishable key is public by design.
const DEFAULT_MATH_URL = 'https://eocxwmapxzpodifcbndz.supabase.co/functions/v1/read-math';
const DEFAULT_MATH_KEY = 'sb_publishable_0G45RuhkTt8U9r2Ot3z_sg_17t1wC7L';

async function readHandwriting(image) {
  const custom = (prefs.mathUrl || '').trim();
  const url = custom || DEFAULT_MATH_URL;
  const key = custom ? (prefs.mathKey || '').trim() : DEFAULT_MATH_KEY;
  if (!url) return { error: 'nourl' };
  try {
    const headers = { 'Content-Type': 'application/json' };
    if (key) {
      headers.Authorization = 'Bearer ' + key;
      headers.apikey = key;
    }
    const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify({ image }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.latex) throw new Error(data.error || 'HTTP ' + res.status);
    return { latex: data.latex };
  } catch (e) {
    return { error: e.message || String(e) };
  }
}

const mathPanel = $('#mathPanel');
const mpLatex = $('#mpLatex');
const mpStatus = $('#mpStatus');
const mpPreview = $('#mpPreview');
let mathSession = null;

const QUICK = [
  ['a/b', '\\frac{}{}'], ['√', '\\sqrt{}'], ['xⁿ', '^{}'], ['xₙ', '_{}'], ['π', '\\pi'], ['θ', '\\theta'],
  ['∫', '\\int_{}^{}'], ['∑', '\\sum_{}^{}'], ['∞', '\\infty'], ['·', '\\cdot'], ['±', '\\pm'],
  ['≤', '\\le'], ['≥', '\\ge'], ['Δ', '\\Delta'], ['→', '\\to'], ['lim', '\\lim_{x \\to }'],
];
for (const [label, tex] of QUICK) {
  const b = document.createElement('button');
  b.textContent = label;
  b.title = tex;
  b.addEventListener('click', () => {
    const s = mpLatex.selectionStart ?? mpLatex.value.length;
    const e = mpLatex.selectionEnd ?? s;
    mpLatex.value = mpLatex.value.slice(0, s) + tex + mpLatex.value.slice(e);
    const brace = tex.indexOf('{}');
    const caret = s + (brace >= 0 ? brace + 1 : tex.length);
    mpLatex.focus();
    mpLatex.setSelectionRange(caret, caret);
    updateMathPreview();
  });
  $('#mpQuick').appendChild(b);
}

let previewTimer = null;
function updateMathPreview() {
  clearTimeout(previewTimer);
  previewTimer = setTimeout(async () => {
    const latex = mpLatex.value.trim();
    mpPreview.innerHTML = '';
    if (!latex) {
      mpPreview.innerHTML = '<span class="loading">Preview shows up here</span>';
      return;
    }
    const MJ = await loadMathJax();
    if (!MJ) {
      mpPreview.innerHTML = '<span class="err">Couldn’t load the math renderer — check your internet</span>';
      return;
    }
    if (latex !== mpLatex.value.trim()) return; // typed again meanwhile
    try {
      const { svg, wEx, hEx } = texToSvg(MJ, latex);
      const el = svg.cloneNode(true);
      const PX = 9; // ~20px type
      el.style.width = wEx * PX + 'px';
      el.style.height = hEx * PX + 'px';
      el.style.maxWidth = '100%';
      mpPreview.innerHTML = '';
      mpPreview.appendChild(el);
    } catch (e) {
      mpPreview.innerHTML = '';
      const span = document.createElement('span');
      span.className = 'err';
      span.textContent = 'LaTeX problem: ' + e.message;
      mpPreview.appendChild(span);
    }
  }, 120);
}
mpLatex.addEventListener('input', updateMathPreview);
mpLatex.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey || !e.shiftKey)) {
    e.preventDefault();
    applyMath();
  } else if (e.key === 'Escape') {
    closeMathPanel();
  }
});

function positionMathPanel(bounds) {
  const pw = 320;
  const ph = mathPanel.offsetHeight || 320;
  const [ax, ay] = toScreen(bounds.x0, bounds.y0);
  const [bx, by] = toScreen(bounds.x1, bounds.y1);
  let left = bx + 20;
  if (left + pw > viewW - 12) left = ax - pw - 20;
  if (left < 12) left = clamp((ax + bx) / 2 - pw / 2, 12, viewW - pw - 12);
  const top = clamp(ay, 80, viewH - ph - 90);
  mathPanel.style.left = left + 'px';
  mathPanel.style.top = top + 'px';
}

function setMathStatus(msg, err = false) {
  mpStatus.textContent = msg;
  mpStatus.classList.toggle('err', err);
}

async function runReader() {
  const session = mathSession;
  if (!session || !session.strokes) return;
  setMathStatus('Reading your handwriting…');
  $('#mpRetry').disabled = true;
  const res = await readHandwriting(rasterizeStrokes(session.strokes));
  if (mathSession !== session) return; // panel closed meanwhile
  $('#mpRetry').disabled = false;
  if (res.latex) {
    mpLatex.value = res.latex;
    setMathStatus('Check it, fix anything, then Convert ✨');
  } else if (res.error === 'nourl') {
    setMathStatus('Type the math below. To have it read your handwriting, add the AI math reader in Settings (👤).');
    $('#mpRetry').classList.add('hidden');
    mpLatex.focus();
  } else {
    setMathStatus('Couldn’t read it (' + res.error + '). Type it below or tap Read again.', true);
  }
  updateMathPreview();
}

function openMathPanel({ strokes, item }) {
  closeTextEditor();
  loadMathJax();
  mathSession = item ? { item, bounds: itemBounds(item) } : { strokes, bounds: strokesBounds(strokes) };
  mpLatex.value = item ? item.latex : '';
  $('#mpApply').textContent = item ? 'Save' : 'Convert';
  $('#mpRetry').classList.toggle('hidden', !!item);
  mathPanel.classList.remove('hidden');
  positionMathPanel(mathSession.bounds);
  setMathStatus(item ? 'Edit the LaTeX' : '');
  updateMathPreview();
  requestRender();
  if (strokes) runReader();
}

function closeMathPanel() {
  if (!mathSession) return;
  mathSession = null;
  mathPanel.classList.add('hidden');
  mpLatex.blur();
  requestRender();
}

function applyMath() {
  const s = mathSession;
  if (!s) return;
  const latex = mpLatex.value.trim();
  if (!latex) {
    toast('Type or read some math first');
    return;
  }
  checkpoint();
  if (s.item) {
    s.item.latex = latex;
    touch(s.item);
    state.selection = new Set([s.item]);
  } else {
    const b = s.bounds;
    const inkHeight = b.y1 - b.y0;
    const ink = s.strokes.find((it) => it.t === 'ink');
    const item = {
      t: 'math',
      latex,
      x: b.x0,
      y: b.y0,
      size: clamp(inkHeight / 1.6, 14 / cam.z, 600),
      color: ink ? ink.color : 'ink',
    };
    board.items = board.items.filter((it) => !s.strokes.includes(it));
    board.items.push(item);
    // keep it vertically centered on where the handwriting was
    const [, h] = mathSize(item);
    item.y = (b.y0 + b.y1) / 2 - h / 2;
    touch(item);
    state.selection = new Set([item]);
  }
  closeMathPanel();
  afterChange();
}

$('#mpApply').addEventListener('click', applyMath);
$('#mpRetry').addEventListener('click', runReader);
$('#mpClose').addEventListener('click', closeMathPanel);

/* =========================================================
   Boot
   ========================================================= */
buildColors();
buildSizes();
buildCalc();
updateUndoButtons();
resize();
if (cam.x === 0 && cam.y === 0 && cam.z === 1 && !board.items.length) {
  cam.x = viewW / 2;
  cam.y = viewH / 2;
}
applyBoardChrome();
setTool('pen');

// for quick testing in the console
window.slatenest = { get board() { return board; }, recognize, prefs };
