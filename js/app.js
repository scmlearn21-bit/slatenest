// Slatenest — infinite whiteboard (v0.1 prototype)
import { getStroke } from './vendor/perfect-freehand.js';

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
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
  chalk: { label: 'Blackboard', color: '#22372c' },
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
const PALETTE = [
  'ink', '#8e8e93', '#ffffff', '#c8553d', '#e08e45', '#e9c46a',
  '#6a994e', '#2a9d8f', '#3a6ea5', '#5e548e', '#d4729b', '#8b5e3c',
];
const ICON = {
  pen: '<path d="M4 20l4-1L19 8l-3-3L5 16z"/><path d="M14 7l3 3"/>',
  fountain: '<path d="M12 3l5 7-5 11-5-11z"/><path d="M12 10v5"/><circle cx="12" cy="10" r="1.2"/>',
  marker: '<path d="M7 21v-4l8-8 4 4-8 8z"/><path d="M13 7l2-2 4 4-2 2"/>',
  pencil: '<path d="M4 20l1.5-5L16 4.5 19.5 8 9 18.5z"/><path d="M5.5 15L9 18.5"/><path d="M14 6.5L17.5 10"/>',
  highlighter: '<path d="M9 15l-4 4h5l2-2"/><path d="M9 15l8-8 3 3-8 8z"/>',
  line: '<path d="M5 19L19 5"/>',
  arrow: '<path d="M5 19L19 5"/><path d="M10 5h9v9"/>',
  rect: '<rect x="4" y="6" width="16" height="12" rx="1.5"/>',
  ellipse: '<circle cx="12" cy="12" r="8"/>',
  triangle: '<path d="M12 4l8.5 15h-17z"/>',
};
const BRUSHES = [
  ['pen', 'Pen'], ['fountain', 'Fountain'], ['marker', 'Marker'], ['pencil', 'Pencil'], ['highlighter', 'Highlighter'],
];
const SHAPES = [['line', 'Line'], ['arrow', 'Arrow'], ['rect', 'Rectangle'], ['ellipse', 'Circle'], ['triangle', 'Triangle']];
const svgIcon = (name) => `<svg viewBox="0 0 24 24">${ICON[name]}</svg>`;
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
    snap: opts.snap || 'auto',
    infinite: opts.infinite ?? true,
    gridSnap: opts.gridSnap ?? false,
    mathMode: opts.mathMode ?? true,
    mathAuto: opts.mathAuto ?? false,
    neatText: opts.neatText ?? false,
    sketch3d: opts.sketch3d ?? false,
    geoMarks: opts.geoMarks ?? true,
    measure: opts.measure || { len: false, ang: false, area: false },
    cam: { x: 0, y: 0, z: 1 },
    items: [],
    updated: Date.now(),
  };
}

let db = load(LS_BOARDS, null);
if (!db || !Array.isArray(db.boards)) db = { boards: [], current: null };
if (!prefs.convOptInV1) {
  for (const b of db.boards) { b.mathAuto = false; b.neatText = false; b.sketch3d = false; }
  prefs.convOptInV1 = true;
  savePrefs();
}
if (!prefs.snapAutoV1) {
  // shapes now snap on lift by default (hold-to-snap was too hidden)
  for (const b of db.boards) if (b.snap === 'hold') b.snap = 'auto';
  prefs.snapAutoV1 = true;
  savePrefs();
}
// an untouched starter board from older versions isn't a real board
db.boards = db.boards.filter((b) => !(b.name === 'My first board' && !b.items.length));
// until you open or create a board, the canvas uses a blank scratch board that isn't saved
let board = db.boards.find((b) => b.id === db.current) || db.boards[0] || newBoard();
let cam = board.cam;

// Autosave: changes are marked dirty and written within ~1s, with a 3s safety net
let dirty = false;
let saveTimer = null;
function saveNow() {
  clearTimeout(saveTimer);
  if (!dirty || (typeof sim !== 'undefined' && sim)) return; // never save mid-simulation positions
  store(LS_BOARDS, db);
  dirty = false;
  if (typeof snapshot === 'function') snapshot(board);
  const s = document.getElementById('saveState');
  if (s) s.textContent = 'Saved';
}
function scheduleSave() {
  board.updated = Date.now();
  dirty = true;
  const s = document.getElementById('saveState');
  if (s) s.textContent = 'Saving…';
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 800);
}
setInterval(saveNow, 3000);
window.addEventListener('pagehide', () => { if (sim) stopSim(false); dirty = true; saveNow(); });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') { dirty = true; saveNow(); }
});

/* =========================================================
   State
   ========================================================= */
const savedStyle = prefs.style || {};
const state = {
  tool: 'pen',
  brush: savedStyle.brush || 'pen',
  shapeKind: savedStyle.shapeKind || 'rect',
  color: savedStyle.color || 'ink',
  size: savedStyle.size || 3,
  opacity: savedStyle.opacity ?? 1,
  recents: savedStyle.recents || [],
  selection: new Set(),
  spaceDown: false,
};
function saveStyle() {
  prefs.style = {
    brush: state.brush, shapeKind: state.shapeKind, color: state.color,
    size: state.size, opacity: state.opacity, recents: state.recents,
  };
  savePrefs();
}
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
  if (typeof broadcastOps === 'function' && db.boards.includes(board)) {
    broadcastOps();
    queueCloudPush(board);
  }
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
const isBoxItem = (item) => item.t === 'text' || item.t === 'math' || item.t === 'graph' || item.t === 'image';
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
  } else if (item.t === 'graph' || item.t === 'image') {
    b = { x0: item.x, y0: item.y, x1: item.x + item.w, y1: item.y + item.h };
  } else if (item.t === 'solid') {
    const s = solidBounds(item), pad = (item.size || 2) / 2;
    b = { x0: s.x0 - pad, y0: s.y0 - pad, x1: s.x1 + pad, y1: s.y1 + pad };
  } else {
    const r = item.t === 'ink' ? item.size : item.size / 2;
    const bb = boundsOf(item.pts);
    b = { x0: bb.x0 - r, y0: bb.y0 - r, x1: bb.x1 + r, y1: bb.y1 + r };
  }
  boundsCache.set(item, b);
  return b;
}

const brushOf = (item) => item.brush || (item.tool === 'highlighter' ? 'highlighter' : 'pen');
const isHighlighter = (item) => item.t === 'ink' && brushOf(item) === 'highlighter';

function strokeOptions(item, last = true) {
  const base = {
    smoothing: 0.5 + prefs.smoothing * 0.4,
    streamline: 0.25 + prefs.smoothing * 0.55,
    simulatePressure: !item.pen,
    start: { taper: false, cap: true },
    end: { taper: false, cap: true },
    last,
  };
  switch (brushOf(item)) {
    case 'highlighter':
      return { ...base, size: item.size * 3.2, thinning: 0 };
    case 'marker':
      return { ...base, size: item.size * 2.4, thinning: 0 };
    case 'pencil':
      return { ...base, size: item.size * 1.15, thinning: item.pen ? 0.45 : 0.3 };
    case 'fountain':
      return {
        ...base,
        size: item.size * 2.1,
        thinning: 0.85,
        smoothing: 0.65,
        streamline: 0.55,
        start: { taper: item.size * 3, cap: true },
        end: { taper: item.size * 8, cap: true },
      };
    default:
      return { ...base, size: item.size * 1.6, thinning: item.pen ? 0.62 : 0.5 };
  }
}

// subtle paper-grain fill for the pencil brush
const grainCache = new Map();
function pencilFill(c, color) {
  let byCtx = grainCache.get(c);
  if (!byCtx) grainCache.set(c, (byCtx = new Map()));
  let pat = byCtx.get(color);
  if (pat) return pat;
  const tile = document.createElement('canvas');
  tile.width = tile.height = 48;
  const g = tile.getContext('2d');
  g.fillStyle = color;
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 1100; i++) {
    g.globalAlpha = 0.35 + rnd() * 0.65;
    g.fillRect(rnd() * 48, rnd() * 48, 1 + rnd() * 1.2, 1 + rnd() * 1.2);
  }
  pat = c.createPattern(tile, 'repeat');
  byCtx.set(color, pat);
  return pat;
}

function shapePoints(kind, a, b) {
  const x0 = Math.min(a[0], b[0]), x1 = Math.max(a[0], b[0]);
  const y0 = Math.min(a[1], b[1]), y1 = Math.max(a[1], b[1]);
  switch (kind) {
    case 'line':
    case 'arrow':
      return { closed: false, pts: [[a[0], a[1]], [b[0], b[1]]] };
    case 'ellipse':
      return { closed: true, pts: ellipsePts((x0 + x1) / 2, (y0 + y1) / 2, Math.max((x1 - x0) / 2, 0.5), Math.max((y1 - y0) / 2, 0.5)) };
    case 'triangle':
      return { closed: true, pts: [[(x0 + x1) / 2, y0], [x1, y1], [x0, y1]] };
    default:
      return { closed: true, pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] };
  }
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

// blackboard: everything is drawn in grainy chalk
const isChalk = () => board && board.paper === 'chalk';
function chalkFill(c, color) {
  let byCtx = grainCache.get(c);
  if (!byCtx) grainCache.set(c, (byCtx = new Map()));
  const key = 'chalk:' + color;
  let pat = byCtx.get(key);
  if (pat) return pat;
  const tile = document.createElement('canvas');
  tile.width = tile.height = 64;
  const g = tile.getContext('2d');
  g.fillStyle = color;
  g.globalAlpha = 0.92;
  g.fillRect(0, 0, 64, 64);
  let seed = 11;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  g.globalCompositeOperation = 'destination-out'; // little gaps where chalk skipped the board
  for (let i = 0; i < 700; i++) {
    g.globalAlpha = 0.3 + rnd() * 0.7;
    g.fillRect(rnd() * 64, rnd() * 64, 0.8 + rnd() * 1.6, 0.8 + rnd() * 1.2);
  }
  g.globalCompositeOperation = 'source-over';
  pat = c.createPattern(tile, 'repeat');
  byCtx.set(key, pat);
  return pat;
}
function fillInk(c, item, p) {
  const color = resolveColor(item.color);
  const brush = brushOf(item);
  const op = item.opacity ?? 1;
  c.globalAlpha = op * (brush === 'highlighter' ? 0.33 : brush === 'pencil' ? 0.9 : 1);
  c.fillStyle = brush === 'highlighter' ? color : isChalk() ? chalkFill(c, color) : brush === 'pencil' ? pencilFill(c, color) : color;
  c.fill(p);
  c.globalAlpha = 1;
}

function drawItem(c, item) {
  const color = resolveColor(item.color);
  if (item.t === 'ink') {
    const p = inkPath(item);
    if (p) fillInk(c, item, p);
  } else if (item.t === 'shape') {
    c.globalAlpha = item.opacity ?? 1;
    c.strokeStyle = isChalk() ? chalkFill(c, color) : color;
    c.lineWidth = item.size;
    c.lineCap = 'round';
    c.lineJoin = 'round';
    c.beginPath();
    item.pts.forEach((p, i) => (i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1])));
    if (item.closed) c.closePath();
    if (item.kind === 'arrow' && item.pts.length === 2) {
      const [a, b] = item.pts;
      const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
      const head = Math.min(Math.max(12, item.size * 4.5), dist(a, b) * 0.45);
      for (const s of [-1, 1]) {
        c.moveTo(b[0], b[1]);
        c.lineTo(b[0] - head * Math.cos(ang + s * 0.45), b[1] - head * Math.sin(ang + s * 0.45));
      }
    }
    c.stroke();
    c.globalAlpha = 1;
  } else if (item.t === 'text') {
    c.fillStyle = isChalk() ? chalkFill(c, color) : color;
    c.textBaseline = 'top';
    c.font = `500 ${item.size}px ${getComputedStyle(document.body).fontFamily}`;
    textLines(item).forEach((line, i) => c.fillText(line, item.x, item.y + i * item.size * 1.25));
  } else if (item.t === 'graph') {
    drawGraphItem(c, item);
  } else if (item.t === 'image') {
    drawImageItem(c, item);
  } else if (item.t === 'solid') {
    drawSolid(c, item);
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
  if (isBoxItem(item) || item.t === 'solid') return true;
  const r = tol + (item.t === 'ink' ? item.size * 0.8 : item.size / 2);
  const pts = item.pts;
  if (pts.length === 1) return dist(p, pts[0]) <= r;
  for (let i = 1; i < pts.length; i++) if (segDist(p, pts[i - 1], pts[i]) <= r) return true;
  if (item.closed && segDist(p, pts[pts.length - 1], pts[0]) <= r) return true;
  return false;
}

function topItemAt(p, tol) {
  for (let i = board.items.length - 1; i >= 0; i--) if (board.items[i].t !== 'image' && hitItem(board.items[i], p, tol)) return board.items[i];
  for (let i = board.items.length - 1; i >= 0; i--) if (board.items[i].t === 'image' && hitItem(board.items[i], p, tol)) return board.items[i];
  return null;
}

function translateItem(item, dx, dy) {
  if (item.t === 'solid') {
    item.cx += dx;
    item.cy += dy;
  } else if (isBoxItem(item)) {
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
  if (item.t === 'solid') {
    item.cx = ax + (item.cx - ax) * s;
    item.cy = ay + (item.cy - ay) * s;
    item.dims = { w: item.dims.w * s, h: item.dims.h * s, d: item.dims.d * s };
  } else if (isBoxItem(item)) {
    item.x = ax + (item.x - ax) * s;
    item.y = ay + (item.y - ay) * s;
    if (item.t === 'graph' || item.t === 'image') { item.w *= s; item.h *= s; } else item.size *= s;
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
   Scribble to erase
   ========================================================= */
function isScribble(raw) {
  if (raw.length < 12) return false;
  const pts = raw.map((p) => [p[0], p[1]]);
  const bb = boundsOf(pts);
  const diag = Math.hypot(bb.x1 - bb.x0, bb.y1 - bb.y0);
  if (diag * cam.z < 18) return false;
  const len = pathLength(pts);
  if (len / diag < 2.6) return false;
  // count sharp back-and-forth turns
  const simp = rdp(pts, Math.max(3 / cam.z, diag * 0.04));
  let turns = 0;
  for (let i = 1; i < simp.length - 1; i++) {
    const a = [simp[i][0] - simp[i - 1][0], simp[i][1] - simp[i - 1][1]];
    const b = [simp[i + 1][0] - simp[i][0], simp[i + 1][1] - simp[i][1]];
    const cos = (a[0] * b[0] + a[1] * b[1]) / (Math.hypot(...a) * Math.hypot(...b) || 1);
    if (cos < -0.5) turns++; // > 120° turn
  }
  return turns >= 4;
}

function scribbleTargets(raw) {
  const pts = raw.map((p) => [p[0], p[1]]);
  const sb = boundsOf(pts);
  const tol = 4 / cam.z;
  return board.items.filter((it) => {
    if (it.t === 'image') return false;
    const b = itemBounds(it);
    const ix = Math.max(0, Math.min(b.x1, sb.x1) - Math.max(b.x0, sb.x0));
    const iy = Math.max(0, Math.min(b.y1, sb.y1) - Math.max(b.y0, sb.y0));
    const area = Math.max((b.x1 - b.x0) * (b.y1 - b.y0), 1);
    if ((ix * iy) / area < 0.4) return false; // the scribble must cover most of it
    return pts.some((p) => hitItem(it, p, tol));
  });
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

const DEG = Math.PI / 180;
// interior angle at b (degrees)
function angleAt(a, b, c) {
  const v1 = [a[0] - b[0], a[1] - b[1]];
  const v2 = [c[0] - b[0], c[1] - b[1]];
  const cos = (v1[0] * v2[0] + v1[1] * v2[1]) / ((Math.hypot(...v1) * Math.hypot(...v2)) || 1);
  return Math.acos(clamp(cos, -1, 1)) / DEG;
}
const dirOf = (a, b) => Math.atan2(b[1] - a[1], b[0] - a[0]);
// difference between two line directions, ignoring which way they point (0..90°)
function lineAngleDiff(a1, a2) {
  let d = Math.abs(a1 - a2) % Math.PI;
  if (d > Math.PI / 2) d = Math.PI - d;
  return d / DEG;
}
function regularPolygon(cx, cy, r, n, rot) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = rot + (i * 2 * Math.PI) / n;
    out.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
  }
  return out;
}
function centroid(pts) {
  return [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length];
}
// snap a rotation so the shape sits "upright" when it's close
function niceRotation(rot, n) {
  const up = -Math.PI / 2;
  const step = (2 * Math.PI) / n;
  let k = Math.round((rot - up) / step);
  const snapped = up + k * step;
  const off = Math.abs(rot - snapped);
  return off < 14 * DEG ? snapped : rot;
}
function segIntersect(p1, p2, p3, p4) {
  const d = (p2[0] - p1[0]) * (p4[1] - p3[1]) - (p2[1] - p1[1]) * (p4[0] - p3[0]);
  if (Math.abs(d) < 1e-9) return null;
  const t = ((p3[0] - p1[0]) * (p4[1] - p3[1]) - (p3[1] - p1[1]) * (p4[0] - p3[0])) / d;
  const u = ((p3[0] - p1[0]) * (p2[1] - p1[1]) - (p3[1] - p1[1]) * (p2[0] - p1[0])) / d;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  return [p1[0] + t * (p2[0] - p1[0]), p1[1] + t * (p2[1] - p1[1]), t, u];
}
function selfIntersects(poly) {
  for (let i = 0; i < poly.length; i++) {
    for (let j = i + 2; j < poly.length; j++) {
      if (i === 0 && j === poly.length - 1) continue;
      if (segIntersect(poly[i], poly[(i + 1) % poly.length], poly[j], poly[(j + 1) % poly.length])) return true;
    }
  }
  return false;
}
// drop vertices where the path barely bends
function mergeStraight(poly, minTurn = 22) {
  let out = poly.slice();
  let changed = true;
  while (changed && out.length > 3) {
    changed = false;
    for (let i = 0; i < out.length; i++) {
      const a = out[(i - 1 + out.length) % out.length], b = out[i], c = out[(i + 1) % out.length];
      if (180 - angleAt(a, b, c) < minTurn) {
        out.splice(i, 1);
        changed = true;
        break;
      }
    }
  }
  return out;
}

function refineTriangle(t) {
  const sides = [dist(t[0], t[1]), dist(t[1], t[2]), dist(t[2], t[0])];
  const mean = (sides[0] + sides[1] + sides[2]) / 3;
  if (sides.every((s) => Math.abs(s - mean) / mean < 0.13)) {
    const c = centroid(t);
    const r = t.reduce((s, p) => s + dist(p, c), 0) / 3;
    const rot = niceRotation(Math.atan2(t[0][1] - c[1], t[0][0] - c[0]), 3);
    return { kind: 'triangle', label: 'equilateral', pts: regularPolygon(c[0], c[1], r, 3, rot) };
  }
  for (let i = 0; i < 3; i++) {
    const a = t[(i + 2) % 3], b = t[i], c = t[(i + 1) % 3];
    if (Math.abs(angleAt(a, b, c) - 90) < 9) {
      // keep the corner and the first leg, make the other leg exactly perpendicular
      let d1 = dirOf(b, a);
      if (Math.abs(((d1 / DEG) % 90 + 90) % 90) < 7 || Math.abs(((d1 / DEG) % 90 + 90) % 90 - 90) < 7) {
        d1 = Math.round(d1 / (Math.PI / 2)) * (Math.PI / 2);
      }
      const l1 = dist(b, a), l2 = dist(b, c);
      const cross = (a[0] - b[0]) * (c[1] - b[1]) - (a[1] - b[1]) * (c[0] - b[0]);
      const d2 = d1 + (cross > 0 ? Math.PI / 2 : -Math.PI / 2);
      const A = [b[0] + Math.cos(d1) * l1, b[1] + Math.sin(d1) * l1];
      const C = [b[0] + Math.cos(d2) * l2, b[1] + Math.sin(d2) * l2];
      return { kind: 'triangle', label: 'right', pts: [A, [b[0], b[1]], C] };
    }
  }
  return { kind: 'triangle', pts: t };
}

function refineQuad(q) {
  const ang = q.map((p, i) => angleAt(q[(i + 3) % 4], p, q[(i + 1) % 4]));
  const sides = q.map((p, i) => dist(p, q[(i + 1) % 4]));
  const meanS = sides.reduce((a, b) => a + b, 0) / 4;
  const par1 = lineAngleDiff(dirOf(q[0], q[1]), dirOf(q[3], q[2])) < 11;
  const par2 = lineAngleDiff(dirOf(q[1], q[2]), dirOf(q[0], q[3])) < 11;
  const equal = sides.every((s) => Math.abs(s - meanS) / meanS < 0.15);
  if (ang.every((a) => Math.abs(a - 90) < 11)) {
    // rotated rectangle / square
    const c = centroid(q);
    const rot = dirOf(q[0], q[1]);
    let w = (sides[0] + sides[2]) / 2, h = (sides[1] + sides[3]) / 2;
    if (Math.abs(w - h) / Math.max(w, h) < 0.1) w = h = (w + h) / 2;
    const ux = [Math.cos(rot), Math.sin(rot)], uy = [-Math.sin(rot), Math.cos(rot)];
    const sgn = ((q[1][0] - q[0][0]) * (q[2][1] - q[1][1]) - (q[1][1] - q[0][1]) * (q[2][0] - q[1][0])) > 0 ? 1 : -1;
    const corner = (sx, sy) => [c[0] + ux[0] * sx * w / 2 + uy[0] * sy * sgn * h / 2, c[1] + ux[1] * sx * w / 2 + uy[1] * sy * sgn * h / 2];
    return { kind: 'rect', label: w === h ? 'square' : 'rectangle', pts: [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)] };
  }
  if (par1 && par2 && equal) {
    // rhombus / diamond: perpendicular diagonals through the center
    const c = centroid(q);
    let d1 = dirOf(q[0], q[2]);
    const l1 = dist(q[0], q[2]) / 2, l2 = dist(q[1], q[3]) / 2;
    if (lineAngleDiff(d1, Math.PI / 2) < 10) d1 = Math.PI / 2;
    else if (lineAngleDiff(d1, 0) < 10) d1 = 0;
    const d2 = d1 + Math.PI / 2;
    return {
      kind: 'quad', label: 'rhombus',
      pts: [
        [c[0] - Math.cos(d1) * l1, c[1] - Math.sin(d1) * l1], [c[0] - Math.cos(d2) * l2, c[1] - Math.sin(d2) * l2],
        [c[0] + Math.cos(d1) * l1, c[1] + Math.sin(d1) * l1], [c[0] + Math.cos(d2) * l2, c[1] + Math.sin(d2) * l2],
      ],
    };
  }
  if (par1 && par2) {
    return { kind: 'quad', label: 'parallelogram', pts: [q[0], q[1], q[2], [q[0][0] + q[2][0] - q[1][0], q[0][1] + q[2][1] - q[1][1]]] };
  }
  return { kind: 'quad', label: par1 || par2 ? 'trapezoid' : '', pts: q };
}

function makeStar(c, rOut, rot, n = 5, ratio = 0.38) {
  const out = [];
  for (let i = 0; i < n * 2; i++) {
    const r = i % 2 ? rOut * ratio : rOut;
    const a = rot + (i * Math.PI) / n;
    out.push([c[0] + Math.cos(a) * r, c[1] + Math.sin(a) * r]);
  }
  return out;
}

// open strokes: single-stroke arrow (shaft + head)
function recognizeOpen(pts, diag) {
  const simp = rdp(pts, diag * 0.08);
  if (simp.length < 3 || simp.length > 6) return null;
  const A = simp[0], T = simp[1];
  const shaft = dist(A, T);
  if (shaft < diag * 0.6) return null;
  const rest = simp.slice(2);
  if (!rest.every((p) => dist(p, T) < shaft * 0.5)) return null;
  const ang = angleAt(A, T, simp[2]);
  if (ang < 12 || ang > 70) return null;
  return { kind: 'arrow', closed: false, pts: [A, snapAngle(A, T)] };
}

// a small "V" drawn at the end of a line → that line becomes an arrow
function isCaret(raw) {
  const pts = raw.map((p) => [p[0], p[1]]);
  const bb = boundsOf(pts);
  const diag = Math.hypot(bb.x1 - bb.x0, bb.y1 - bb.y0);
  if (diag * cam.z > 140 || diag * cam.z < 8) return null;
  const simp = rdp(pts, diag * 0.12);
  if (simp.length !== 3) return null;
  const [a, b, c] = simp;
  const ang = angleAt(a, b, c);
  if (ang < 20 || ang > 110) return null;
  if (Math.abs(dist(a, b) - dist(b, c)) / Math.max(dist(a, b), dist(b, c)) > 0.6) return null;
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

  if (gap / len > 0.94) return { kind: 'line', closed: false, pts: [first, snapAngle(first, last)] };
  if (gap > diag * 0.3) return recognizeOpen(pts, diag);

  const cx = (bb.x0 + bb.x1) / 2;
  const cy = (bb.y0 + bb.y1) / 2;
  const candidates = [];

  // ellipse / circle
  let rx = Math.max(w / 2, 1);
  let ry = Math.max(h / 2, 1);
  candidates.push({ kind: 'ellipse', err: ellipseError(pts, cx, cy, rx, ry), make: () => {
    if (Math.abs(rx - ry) / Math.max(rx, ry) < 0.14) rx = ry = (rx + ry) / 2;
    return { pts: ellipsePts(cx, cy, rx, ry), label: rx === ry ? 'circle' : 'ellipse' };
  } });

  // axis-aligned rectangle
  const rect = [[bb.x0, bb.y0], [bb.x1, bb.y0], [bb.x1, bb.y1], [bb.x0, bb.y1]];
  candidates.push({ kind: 'rect', err: polyError(pts, rect), make: () => {
    const sq = Math.abs(w - h) / Math.max(w, h) < 0.1;
    if (sq) {
      const s = (w + h) / 2;
      return { pts: [[cx - s / 2, cy - s / 2], [cx + s / 2, cy - s / 2], [cx + s / 2, cy + s / 2], [cx - s / 2, cy + s / 2]], label: 'square' };
    }
    return { pts: rect, label: 'rectangle' };
  } });

  // polygons from simplification
  let simp = rdp(pts, diag * 0.06);
  if (simp.length > 2 && dist(simp[0], simp[simp.length - 1]) < diag * 0.3) simp = simp.slice(0, -1);
  simp = mergeStraight(simp);
  const n = simp.length;
  const addPoly = (r) => candidates.push({ kind: r.kind, err: polyError(pts, r.pts), make: () => r });

  if (n === 3) addPoly(refineTriangle(simp));
  if (n === 4) addPoly(refineQuad(simp));
  if (n === 5 || n === 6) {
    const c = centroid(simp);
    const r = simp.reduce((s, p) => s + dist(p, c), 0) / n;
    const rot = niceRotation(Math.atan2(simp[0][1] - c[1], simp[0][0] - c[0]), n);
    if (n === 5 && selfIntersects(simp)) {
      // pentagram drawn in one go → clean star
      addPoly({ kind: 'star', label: 'star', pts: makeStar(c, r, niceRotation(rot, 5)) });
    } else {
      addPoly({ kind: n === 5 ? 'pentagon' : 'hexagon', label: n === 5 ? 'pentagon' : 'hexagon', pts: regularPolygon(c[0], c[1], r, n, rot) });
    }
  }
  if (n >= 8 && n <= 12 && n % 2 === 0) {
    // star outline: alternating far / near points
    const c = centroid(simp);
    const ds = simp.map((p) => dist(p, c));
    const outer = ds.filter((_, i) => i % 2 === 0), inner = ds.filter((_, i) => i % 2 === 1);
    const [o, ii] = [outer.reduce((a, b) => a + b, 0) / outer.length, inner.reduce((a, b) => a + b, 0) / inner.length];
    const big = Math.max(o, ii), small = Math.min(o, ii);
    if (small / big < 0.7) {
      const startIdx = o > ii ? 0 : 1;
      const rot = Math.atan2(simp[startIdx][1] - c[1], simp[startIdx][0] - c[0]);
      addPoly({ kind: 'star', label: 'star', pts: makeStar(c, big, niceRotation(rot, n / 2), n / 2, small / big) });
    }
  }

  // nearly-straight rectangles come out perfectly straight
  const rectC = candidates[1]; // the axis-aligned rectangle added above
  const quadLike = candidates.filter((c) => c !== rectC && (c.kind === 'rect' || c.kind === 'quad'));
  for (const qc of quadLike) {
    const qpts = qc.make().pts;
    const straight = qpts.every((p, i) => {
      const q2 = qpts[(i + 1) % qpts.length];
      return lineAngleDiff(dirOf(p, q2), 0) < 6 || lineAngleDiff(dirOf(p, q2), Math.PI / 2) < 6;
    });
    if (straight && rectC) qc.err = Infinity;
  }

  candidates.sort((a, b) => a.err - b.err);
  const best = candidates[0];
  if (best.err > diag * (strict ? 0.045 : 0.075)) return null;
  const made = best.make();
  return { kind: best.kind, label: made.label || '', closed: true, pts: made.pts };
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
   Geometry brain: snapping, ∥ / ⊥, intersections, measurements
   ========================================================= */
const isLineLike = (it) => it.t === 'shape' && (it.kind === 'line' || it.kind === 'arrow') && it.pts.length === 2;
const isPolyShape = (it) => it.t === 'shape' && it.closed && it.kind !== 'ellipse';

function shapeEdges(it) {
  if (it.t !== 'shape') return [];
  const out = [];
  const n = it.pts.length;
  const m = it.closed ? n : n - 1;
  for (let i = 0; i < m; i++) out.push([it.pts[i], it.pts[(i + 1) % n]]);
  return out;
}

// points other shapes can snap to: corners, edge midpoints, circle centers
function snapFeatures(exclude) {
  const f = [];
  for (const it of board.items) {
    if (it === exclude || it.t !== 'shape') continue;
    if (it.kind === 'ellipse') {
      const b = boundsOf(it.pts);
      f.push([(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2]);
      continue;
    }
    for (const p of it.pts) f.push(p);
    for (const [a, b] of shapeEdges(it)) f.push([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
  }
  return f;
}
function nearestFeature(p, feats, tol) {
  let best = null, bd = tol;
  for (const q of feats) {
    const d = dist(p, q);
    if (d < bd) { bd = d; best = q; }
  }
  return best;
}

// tidy a new shape against what's already on the board
function snapShapeToBoard(shape, exclude = null) {
  if (board.snap === 'off') return shape;
  const tol = 14 / cam.z;
  const feats = snapFeatures(exclude);
  let pts = shape.pts.map((p) => [p[0], p[1]]);
  const line = !shape.closed && pts.length === 2;

  if (line) {
    // endpoints snap independently
    const sa = nearestFeature(pts[0], feats, tol);
    const sb = nearestFeature(pts[1], feats, tol);
    if (sa) pts[0] = [sa[0], sa[1]];
    if (sb) pts[1] = [sb[0], sb[1]];
    if (!(sa && sb)) {
      // make it exactly parallel / perpendicular to a nearby existing line
      const myDir = dirOf(pts[0], pts[1]);
      const L = dist(pts[0], pts[1]);
      let target = null;
      for (const it of board.items) {
        if (it === exclude) continue;
        for (const [a, b] of shapeEdges(it)) {
          const d = dirOf(a, b);
          if (it.kind === 'ellipse') continue;
          if (lineAngleDiff(myDir, d) < 4) { target = d; break; }
          if (Math.abs(lineAngleDiff(myDir, d) - 90) < 4) { target = d + Math.PI / 2; break; }
        }
        if (target !== null) break;
      }
      if (target !== null) {
        // keep its direction (not flipped), rotate around the anchored end
        if (Math.cos(target - myDir) < 0) target += Math.PI;
        if (sb && !sa) pts[0] = [pts[1][0] - Math.cos(target) * L, pts[1][1] - Math.sin(target) * L];
        else pts[1] = [pts[0][0] + Math.cos(target) * L, pts[0][1] + Math.sin(target) * L];
      }
    }
  } else {
    // closed shapes move as a whole so they stay perfect
    let shift = null;
    const anchors = shape.kind === 'ellipse' ? [centroid(pts)] : pts;
    for (const p of anchors) {
      const q = nearestFeature(p, feats, tol);
      if (q) { shift = [q[0] - p[0], q[1] - p[1]]; break; }
    }
    if (shift) pts = pts.map((p) => [p[0] + shift[0], p[1] + shift[1]]);
  }
  return { ...shape, pts };
}

// ---------- marks (computed per frame from the shapes on screen) ----------
function geometryMarks() {
  const shapes = board.items.filter((it) => it.t === 'shape');
  const marks = { dots: [], rightAngles: [], parallel: [] };
  if (board.geoMarks === false || !shapes.length) return marks;
  const lines = shapes.filter(isLineLike);

  // intersections of lines with every other shape
  for (const L of lines) {
    const [a, b] = L.pts;
    for (const S of shapes) {
      if (S === L) continue;
      for (const [c, d] of shapeEdges(S)) {
        const hit = segIntersect(a, b, c, d);
        if (!hit) continue;
        const atEnd = (hit[2] < 0.02 || hit[2] > 0.98) && (hit[3] < 0.02 || hit[3] > 0.98);
        if (atEnd && S.kind !== 'ellipse') continue; // lines that just meet at a corner
        marks.dots.push([hit[0], hit[1]]);
        // ⊥ where two straight edges cross / meet at 90°
        if (S.kind !== 'ellipse' && Math.abs(lineAngleDiff(dirOf(a, b), dirOf(c, d)) - 90) < 0.6) {
          marks.rightAngles.push({ at: [hit[0], hit[1]], u: dirOf(a, b), v: dirOf(c, d), a, b, c, d });
        }
      }
    }
  }
  // lines that meet end-to-end at 90°
  for (let i = 0; i < lines.length; i++) {
    for (let j = i + 1; j < lines.length; j++) {
      const A = lines[i].pts, B = lines[j].pts;
      for (const p of A) for (const q of B) {
        if (dist(p, q) < 0.5 / cam.z && Math.abs(lineAngleDiff(dirOf(A[0], A[1]), dirOf(B[0], B[1])) - 90) < 0.6) {
          const other = (P, x) => (dist(P[0], x) < dist(P[1], x) ? P[1] : P[0]);
          marks.rightAngles.push({ at: p, toA: other(A, p), toB: other(B, p) });
        }
      }
    }
  }
  // right angles inside triangles / quads that aren't plain rectangles
  for (const S of shapes) {
    if (!isPolyShape(S) || S.kind === 'rect' || S.pts.length > 4) continue;
    const n = S.pts.length;
    S.pts.forEach((p, i) => {
      const prev = S.pts[(i - 1 + n) % n], next = S.pts[(i + 1) % n];
      if (Math.abs(angleAt(prev, p, next) - 90) < 0.6) marks.rightAngles.push({ at: p, toA: prev, toB: next });
    });
  }
  // parallel pairs of separate (slanted) lines: horizontal/vertical ones would mark everything
  const slanted = lines.filter((L) => L.kind === 'line' && lineAngleDiff(dirOf(L.pts[0], L.pts[1]), 0) > 2 && lineAngleDiff(dirOf(L.pts[0], L.pts[1]), Math.PI / 2) > 2);
  const used = new Set();
  let group = 0;
  for (let i = 0; i < slanted.length; i++) {
    if (used.has(i)) continue;
    const di = dirOf(slanted[i].pts[0], slanted[i].pts[1]);
    const members = [i];
    for (let j = i + 1; j < slanted.length; j++) {
      if (used.has(j)) continue;
      if (lineAngleDiff(di, dirOf(slanted[j].pts[0], slanted[j].pts[1])) < 0.4) members.push(j);
    }
    if (members.length > 1) {
      group++;
      for (const m of members) {
        used.add(m);
        marks.parallel.push({ line: slanted[m].pts, ticks: Math.min(group, 3) });
      }
    }
  }
  return marks;
}

function drawGeometryMarks(c) {
  const m = geometryMarks();
  const ink = isDarkPaper() ? 'rgba(255,255,255,0.85)' : 'rgba(24,24,27,0.85)';
  c.save();
  c.strokeStyle = ink;
  c.fillStyle = ink;
  c.lineWidth = 1.4;
  // intersection dots
  for (const [x, y] of m.dots) {
    const [sx, sy] = toScreen(x, y);
    c.beginPath(); c.arc(sx, sy, 3.6, 0, Math.PI * 2);
    c.fillStyle = '#3a6ea5'; c.fill();
    c.fillStyle = ink;
  }
  // right-angle boxes
  const S = 11;
  for (const r of m.rightAngles) {
    const P = toScreen(...r.at);
    let u, v;
    if (r.toA) {
      const A = toScreen(...r.toA), B = toScreen(...r.toB);
      const la = Math.hypot(A[0] - P[0], A[1] - P[1]) || 1, lb = Math.hypot(B[0] - P[0], B[1] - P[1]) || 1;
      u = [(A[0] - P[0]) / la, (A[1] - P[1]) / la];
      v = [(B[0] - P[0]) / lb, (B[1] - P[1]) / lb];
    } else {
      u = [Math.cos(r.u), Math.sin(r.u)];
      v = [Math.cos(r.v), Math.sin(r.v)];
    }
    c.beginPath();
    c.moveTo(P[0] + u[0] * S, P[1] + u[1] * S);
    c.lineTo(P[0] + u[0] * S + v[0] * S, P[1] + u[1] * S + v[1] * S);
    c.lineTo(P[0] + v[0] * S, P[1] + v[1] * S);
    c.stroke();
  }
  // parallel tick marks (">" chevrons at the middle of each line)
  for (const p of m.parallel) {
    const A = toScreen(...p.line[0]), B = toScreen(...p.line[1]);
    const mid = [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2];
    const a = Math.atan2(B[1] - A[1], B[0] - A[0]);
    for (let k = 0; k < p.ticks; k++) {
      const off = (k - (p.ticks - 1) / 2) * 7;
      const tip = [mid[0] + Math.cos(a) * (off + 4), mid[1] + Math.sin(a) * (off + 4)];
      c.beginPath();
      for (const s of [-1, 1]) {
        c.moveTo(tip[0], tip[1]);
        c.lineTo(tip[0] - Math.cos(a + s * 0.6) * 8, tip[1] - Math.sin(a + s * 0.6) * 8);
      }
      c.stroke();
    }
  }
  c.restore();
}

// ---------- measurements ----------
const units = (v) => v / GRID; // 1 grid square = 1 unit
const fmtLen = (v) => {
  const u = units(v);
  return (u >= 100 ? u.toFixed(0) : u.toFixed(1)).replace(/\.0$/, '');
};
function polygonArea(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return Math.abs(a) / 2;
}

function measureLabel(c, x, y, text, strong = false) {
  c.font = `${strong ? 600 : 500} 11.5px ${getComputedStyle(document.body).fontFamily}`;
  const w = c.measureText(text).width + 10;
  c.fillStyle = strong ? 'rgba(24,24,27,0.88)' : 'rgba(255,255,255,0.92)';
  c.strokeStyle = 'rgba(24,24,27,0.12)';
  c.lineWidth = 1;
  c.beginPath();
  c.roundRect ? c.roundRect(x - w / 2, y - 9, w, 18, 9) : c.rect(x - w / 2, y - 9, w, 18);
  c.fill();
  if (!strong) c.stroke();
  c.fillStyle = strong ? '#fafaf9' : 'rgba(24,24,27,0.85)';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText(text, x, y + 0.5);
  c.textAlign = 'left';
}

// which measurements this board shows (all off unless turned on)
function measureOpts() {
  const m = board.measure;
  if (m === true) return { len: true, ang: true, area: true }; // older boards
  return { len: false, ang: false, area: false, ...(m && typeof m === 'object' ? m : {}) };
}

function drawMeasurements(c, it) {
  if (it.t !== 'shape') return;
  const M = measureOpts();
  if (it.kind === 'ellipse') {
    const b = boundsOf(it.pts);
    const rx = (b.x1 - b.x0) / 2, ry = (b.y1 - b.y0) / 2;
    const [cx, cy] = toScreen((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2);
    const circle = Math.abs(rx - ry) / Math.max(rx, ry) < 0.01;
    // radius line
    const [ex, ey] = toScreen(b.x1, (b.y0 + b.y1) / 2);
    if (M.len) {
      c.save();
      c.setLineDash([4, 4]);
      c.strokeStyle = 'rgba(58,110,165,0.8)';
      c.lineWidth = 1.2;
      c.beginPath(); c.moveTo(cx, cy); c.lineTo(ex, ey); c.stroke();
      c.restore();
      measureLabel(c, (cx + ex) / 2, cy - 13, circle ? `r = ${fmtLen(rx)}` : `a = ${fmtLen(rx)}, b = ${fmtLen(ry)}`);
    }
    if (M.area) measureLabel(c, cx, cy + (M.len ? 14 : 0), `A = ${(Math.PI * units(rx) * units(ry)).toFixed(1)}`, true);
    return;
  }
  const P = it.pts.map((p) => toScreen(p[0], p[1]));
  const n = P.length;
  const ctr = centroid(P);
  // side lengths, pushed outward from the middle of each edge
  if (M.len) shapeEdges(it).forEach(([a, b]) => {
    const A = toScreen(...a), B = toScreen(...b);
    const mid = [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2];
    let nx = -(B[1] - A[1]), ny = B[0] - A[0];
    const l = Math.hypot(nx, ny) || 1;
    nx /= l; ny /= l;
    if (it.closed && (mid[0] - ctr[0]) * nx + (mid[1] - ctr[1]) * ny < 0) { nx = -nx; ny = -ny; }
    if (!it.closed) { nx = Math.abs(ny) > 0.5 ? nx : nx; }
    measureLabel(c, mid[0] + nx * 16, mid[1] + ny * 16, fmtLen(dist(a, b)));
  });
  if (!it.closed) {
    if (M.ang) {
      const ang = (-dirOf(it.pts[0], it.pts[1]) / DEG + 360) % 360;
      measureLabel(c, P[1][0] + 18, P[1][1] - 16, Math.round(ang) + '°');
    }
    return;
  }
  // interior angles (skip for 6+ sided regular shapes and stars to stay clean)
  if (M.ang && n <= 5 && it.kind !== 'star') {
    P.forEach((p, i) => {
      const a = it.pts[(i - 1 + n) % n], b = it.pts[i], cc = it.pts[(i + 1) % n];
      const ang = angleAt(a, b, cc);
      const dir = [ctr[0] - p[0], ctr[1] - p[1]];
      const l = Math.hypot(...dir) || 1;
      measureLabel(c, p[0] + (dir[0] / l) * 26, p[1] + (dir[1] / l) * 26, Math.round(ang) + '°');
    });
  }
  if (M.area) measureLabel(c, ctr[0], ctr[1], `A = ${(polygonArea(it.pts) / (GRID * GRID)).toFixed(1)}`, true);
}

function drawAllMeasurements(c) {
  // 3D shapes: volume + surface area when selected (or when Area is on)
  for (const it of board.items) {
    if (it.t === 'solid' && measureOpts().area) solidLabel(c, it);
  }
  const M = measureOpts();
  if (!M.len && !M.ang && !M.area) return; // optional: nothing unless turned on
  for (const it of board.items) if (it.t === 'shape') drawMeasurements(c, it);
  if (live && live.shape && drag && (drag.kind === 'shapeDraw' || drag.kind === 'draw')) {
    drawMeasurements(c, { t: 'shape', kind: live.shape.kind, pts: live.shape.pts, closed: live.shape.closed });
  }
}

/* =========================================================
   3D solids: textbook-style, spin with your finger
   ========================================================= */
const SOLIDS = [
  ['cube', 'Cube'], ['pyramid', 'Pyramid'], ['prism', 'Prism'],
  ['cylinder', 'Cylinder'], ['cone', 'Cone'], ['sphere', 'Sphere'],
];
Object.assign(ICON, {
  cube: '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M12 12l8-4.5M12 12v9M12 12L4 7.5"/>',
  pyramid: '<path d="M12 3l8 15H4z"/><path d="M12 3l2 15"/>',
  prism: '<path d="M7 5l-4 13h8zM7 5h10l4 13h-10"/>',
  cylinder: '<ellipse cx="12" cy="6" rx="7" ry="2.5"/><path d="M5 6v12c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5V6"/>',
  cone: '<path d="M12 3L5 18M12 3l7 15"/><ellipse cx="12" cy="18" rx="7" ry="2.5"/>',
  sphere: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12c0 1.7 3.8 3 8.5 3s8.5-1.3 8.5-3" stroke-dasharray="2 2"/>',
});

// local mesh centered at the origin. y points DOWN (screen), z points AWAY from the viewer
function solidMesh(item) {
  const { w, h, d } = item.dims;
  const v = [], f = [];
  const N = 48;
  switch (item.kind) {
    case 'cube': {
      for (const x of [-w / 2, w / 2]) for (const y of [-h / 2, h / 2]) for (const z of [-d / 2, d / 2]) v.push([x, y, z]);
      // index = xi*4 + yi*2 + zi
      f.push([0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]);
      break;
    }
    case 'pyramid': {
      v.push([-w / 2, h / 2, -d / 2], [w / 2, h / 2, -d / 2], [w / 2, h / 2, d / 2], [-w / 2, h / 2, d / 2], [0, -h / 2, 0]);
      f.push([0, 1, 2, 3].reverse(), [0, 4, 1], [1, 4, 2], [2, 4, 3], [3, 4, 0]);
      break;
    }
    case 'prism': {
      // triangular prism lying along z
      v.push([-w / 2, h / 2, -d / 2], [w / 2, h / 2, -d / 2], [0, -h / 2, -d / 2], [-w / 2, h / 2, d / 2], [w / 2, h / 2, d / 2], [0, -h / 2, d / 2]);
      f.push([0, 2, 1], [3, 4, 5], [0, 1, 4, 3], [1, 2, 5, 4], [2, 0, 3, 5]);
      break;
    }
    case 'cylinder':
    case 'cone': {
      const r = w / 2;
      for (let i = 0; i < N; i++) {
        const a = (i / N) * Math.PI * 2;
        v.push([Math.cos(a) * r, h / 2, Math.sin(a) * r]); // bottom ring 0..N-1
      }
      if (item.kind === 'cylinder') {
        for (let i = 0; i < N; i++) {
          const a = (i / N) * Math.PI * 2;
          v.push([Math.cos(a) * r, -h / 2, Math.sin(a) * r]); // top ring N..2N-1
        }
        for (let i = 0; i < N; i++) f.push([i, (i + 1) % N, N + ((i + 1) % N), N + i], );
        f.push([...Array(N).keys()].map((i) => N + i).reverse()); // top cap
        f.push([...Array(N).keys()]); // bottom cap
      } else {
        v.push([0, -h / 2, 0]); // apex N
        for (let i = 0; i < N; i++) f.push([i, (i + 1) % N, N]);
        f.push([...Array(N).keys()]); // base
      }
      break;
    }
  }
  return { v, f };
}

function rotatePoint(p, rx, ry) {
  // spin around y, then tilt around x
  let [x, y, z] = p;
  const cy = Math.cos(ry), sy = Math.sin(ry);
  [x, z] = [x * cy + z * sy, -x * sy + z * cy];
  const cx = Math.cos(rx), sx = Math.sin(rx);
  [y, z] = [y * cx - z * sx, y * sx + z * cx];
  return [x, y, z];
}

function solidVolumeArea(item) {
  const u = (v) => v / GRID;
  const w = u(item.dims.w), h = u(item.dims.h), d = u(item.dims.d), r = w / 2;
  switch (item.kind) {
    case 'cube': return { V: w * h * d, SA: 2 * (w * h + w * d + h * d) };
    case 'pyramid': {
      const sw = Math.hypot(h, d / 2), sd = Math.hypot(h, w / 2);
      return { V: (w * d * h) / 3, SA: w * d + w * sw + d * sd };
    }
    case 'prism': {
      const side = Math.hypot(w / 2, h);
      return { V: 0.5 * w * h * d, SA: w * h + d * (w + 2 * side) };
    }
    case 'cylinder': return { V: Math.PI * r * r * h, SA: 2 * Math.PI * r * (r + h) };
    case 'cone': return { V: (Math.PI * r * r * h) / 3, SA: Math.PI * r * (r + Math.hypot(r, h)) };
    case 'sphere': return { V: (4 / 3) * Math.PI * r ** 3, SA: 4 * Math.PI * r * r };
  }
  return { V: 0, SA: 0 };
}

function solidBounds(item) {
  if (item.kind === 'sphere') {
    const r = item.dims.w / 2;
    return { x0: item.cx - r, y0: item.cy - r, x1: item.cx + r, y1: item.cy + r };
  }
  const { v } = solidMesh(item);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of v) {
    const [x, y] = rotatePoint(p, item.rx, item.ry);
    x0 = Math.min(x0, x); x1 = Math.max(x1, x);
    y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  return { x0: item.cx + x0, y0: item.cy + y0, x1: item.cx + x1, y1: item.cy + y1 };
}

function hexToRgb(c) {
  const m = /^#?([0-9a-f]{6})$/i.exec(c);
  if (!m) return [24, 24, 27];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function drawSolid(c, item) {
  const color = resolveColor(item.color);
  const [cr, cg, cb] = hexToRgb(color);
  const lw = item.size || 2;
  c.save();
  c.lineJoin = 'round';
  c.lineCap = 'round';
  c.globalAlpha = item.opacity ?? 1;
  const light = [-0.4, -0.7, -0.6];
  const ll = Math.hypot(...light);

  if (item.kind === 'sphere') {
    const r = item.dims.w / 2;
    const g = c.createRadialGradient(item.cx - r * 0.35, item.cy - r * 0.4, r * 0.1, item.cx, item.cy, r);
    g.addColorStop(0, `rgba(${cr},${cg},${cb},0.02)`);
    g.addColorStop(1, `rgba(${cr},${cg},${cb},0.14)`);
    c.fillStyle = g;
    c.beginPath(); c.arc(item.cx, item.cy, r, 0, Math.PI * 2); c.fill();
    c.strokeStyle = color;
    c.lineWidth = lw;
    c.stroke();
    // equator: front half solid, back half dashed
    const ring = [];
    for (let i = 0; i <= 96; i++) {
      const a = (i / 96) * Math.PI * 2;
      ring.push(rotatePoint([Math.cos(a) * r, 0, Math.sin(a) * r], item.rx, item.ry));
    }
    for (let i = 0; i < 96; i++) {
      const p = ring[i], q = ring[i + 1];
      const back = (p[2] + q[2]) / 2 > 0;
      c.setLineDash(back ? [lw * 2.5, lw * 2.5] : []);
      c.globalAlpha = (item.opacity ?? 1) * (back ? 0.45 : 1);
      c.lineWidth = lw * 0.8;
      c.beginPath(); c.moveTo(item.cx + p[0], item.cy + p[1]); c.lineTo(item.cx + q[0], item.cy + q[1]); c.stroke();
    }
    c.restore();
    return;
  }

  const { v, f } = solidMesh(item);
  const P = v.map((p) => rotatePoint(p, item.rx, item.ry));
  const S = P.map((p) => [item.cx + p[0], item.cy + p[1]]);
  const normal = (face) => {
    const [a, b, cc] = [P[face[0]], P[face[1]], P[face[2]]];
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], w2 = [cc[0] - a[0], cc[1] - a[1], cc[2] - a[2]];
    const n = [u[1] * w2[2] - u[2] * w2[1], u[2] * w2[0] - u[0] * w2[2], u[0] * w2[1] - u[1] * w2[0]];
    const l = Math.hypot(...n) || 1;
    return [n[0] / l, n[1] / l, n[2] / l];
  };
  // outward normals: flip so they point away from the center
  const facing = f.map((face) => {
    let n = normal(face);
    const ctr = face.reduce((s, i) => [s[0] + P[i][0], s[1] + P[i][1], s[2] + P[i][2]], [0, 0, 0]).map((x) => x / face.length);
    if (n[0] * ctr[0] + n[1] * ctr[1] + n[2] * ctr[2] < 0) n = n.map((x) => -x);
    return { n, front: n[2] < -1e-6 };
  });

  // shaded faces (back to front)
  const order = f.map((face, i) => ({ i, z: face.reduce((s, k) => s + P[k][2], 0) / face.length })).sort((a, b) => b.z - a.z);
  for (const { i } of order) {
    if (!facing[i].front) continue;
    const n = facing[i].n;
    const shade = Math.max(0, -(n[0] * light[0] + n[1] * light[1] + n[2] * light[2]) / ll);
    c.fillStyle = `rgba(${cr},${cg},${cb},${0.03 + 0.13 * (1 - shade)})`;
    c.beginPath();
    f[i].forEach((k, j) => (j ? c.lineTo(S[k][0], S[k][1]) : c.moveTo(S[k][0], S[k][1])));
    c.closePath();
    c.fill();
  }

  // edges: map each edge to its faces
  const edges = new Map();
  f.forEach((face, fi) => {
    face.forEach((a, j) => {
      const b = face[(j + 1) % face.length];
      const key = a < b ? a + ',' + b : b + ',' + a;
      if (!edges.has(key)) edges.set(key, { a, b, faces: [] });
      edges.get(key).faces.push(fi);
    });
  });
  const smoothSide = item.kind === 'cylinder' || item.kind === 'cone';
  const sideCount = item.kind === 'cylinder' || item.kind === 'cone' ? 48 : 0;
  c.strokeStyle = color;
  for (const e of edges.values()) {
    const fr = e.faces.map((fi) => facing[fi].front);
    const anyFront = fr.some(Boolean);
    if (smoothSide) {
      // only draw cap rims and silhouettes, not every facet line
      const sides = e.faces.filter((fi) => fi < sideCount);
      if (sides.length === 2 && fr[0] === fr[1]) continue; // interior side seam
      if (sides.length === 2 && item.kind === 'cone' && fr[0] !== fr[1]) { /* silhouette */ }
    }
    c.setLineDash(anyFront ? [] : [lw * 2.5, lw * 2.5]);
    c.globalAlpha = (item.opacity ?? 1) * (anyFront ? 1 : 0.4);
    c.lineWidth = anyFront ? lw : lw * 0.8;
    c.beginPath(); c.moveTo(S[e.a][0], S[e.a][1]); c.lineTo(S[e.b][0], S[e.b][1]); c.stroke();
  }
  c.restore();
}

function solidLabel(c, item) {
  const { V, SA } = solidVolumeArea(item);
  const b = solidBounds(item);
  const [sx, sy] = toScreen((b.x0 + b.x1) / 2, b.y1);
  measureLabel(c, sx, sy + 18, `V = ${V.toFixed(1)}  ·  SA = ${SA.toFixed(1)}`, true);
}

function makeSolid(kind, b, from = {}) {
  const w = Math.max(b.x1 - b.x0, 8), h = Math.max(b.y1 - b.y0, 8);
  const dims = { w, h, d: kind === 'cube' ? Math.min(w, h) : w };
  if (kind === 'cube' && Math.abs(w - h) / Math.max(w, h) < 0.15) dims.w = dims.h = dims.d = (w + h) / 2;
  if (kind === 'sphere') dims.w = dims.h = dims.d = Math.min(w, h);
  return {
    t: 'solid', kind, cx: (b.x0 + b.x1) / 2, cy: (b.y0 + b.y1) / 2, dims,
    rx: kind === 'sphere' ? 0.35 : 0.42, ry: 0.62, // seen from slightly above, like a textbook
    color: from.color || state.color, size: from.size || Math.max(2, state.size / cam.z), opacity: from.opacity ?? 1,
  };
}

function guessSolidFor(shape) {
  if (shape.kind === 'ellipse') return 'sphere';
  if (shape.kind === 'triangle') return 'pyramid';
  return 'cube';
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

let dustTile = null;
function chalkDust(c) {
  if (!dustTile) {
    dustTile = document.createElement('canvas');
    dustTile.width = dustTile.height = 512;
    const g = dustTile.getContext('2d');
    let seed = 3;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 18; i++) { // old eraser smudges, wrapped so the tile has no seams
      const x = rnd() * 512, y = rnd() * 512, r = 50 + rnd() * 120;
      for (const [ox, oy] of [[0, 0], [-512, 0], [512, 0], [0, -512], [0, 512]]) {
        const grd = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
        grd.addColorStop(0, 'rgba(255,255,255,0.022)');
        grd.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = grd;
        g.fillRect(x + ox - r, y + oy - r, r * 2, r * 2);
      }
    }
    for (let i = 0; i < 0; i++) {
      const x = 0, y = 0, r = 1;
      const grd = g.createRadialGradient(x, y, 0, x, y, r);
      grd.addColorStop(0, 'rgba(255,255,255,0)');
      grd.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grd;
      g.fillRect(x - r, y - r, r * 2, r * 2);
    }
    for (let i = 0; i < 6000; i++) { // dust
      g.fillStyle = `rgba(255,255,255,${0.02 + rnd() * 0.06})`;
      g.fillRect(rnd() * 512, rnd() * 512, 1, 1);
    }
  }
  return c.createPattern(dustTile, 'repeat');
}
function drawBackground(c, w, h, camera, bg, paper, scale = 1) {
  c.fillStyle = PAPERS[paper].color;
  c.fillRect(0, 0, w, h);
  if (paper === 'chalk') {
    const pat = chalkDust(c);
    pat.setTransform(new DOMMatrix().translate(camera.x % 512, camera.y % 512));
    c.fillStyle = pat;
    c.fillRect(0, 0, w, h);
    // a soft frame, like the edge of a real board
    const v = c.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.35, w / 2, h / 2, Math.max(w, h) * 0.75);
    v.addColorStop(0, 'rgba(0,0,0,0)');
    v.addColorStop(1, 'rgba(0,0,0,0.22)');
    c.fillStyle = v;
    c.fillRect(0, 0, w, h);
  }
  if (bg === 'plain') return;
  const dark = ['dark', 'chalk', 'blueprint'].includes(paper);
  const minor = paper === 'chalk' ? 'rgba(255,255,255,0.06)' : dark ? 'rgba(255,255,255,0.13)' : 'rgba(30,40,80,0.11)';
  const major = paper === 'chalk' ? 'rgba(255,255,255,0.12)' : dark ? 'rgba(255,255,255,0.24)' : 'rgba(30,40,80,0.2)';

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
  // worksheets at the bottom, then highlighter, then everything else
  for (const it of board.items) if (it.t === 'image' && visible(it)) drawItem(ctx, it);
  for (const it of board.items) if (isHighlighter(it) && visible(it)) drawItem(ctx, it);
  for (const it of board.items) if (!isHighlighter(it) && it.t !== 'image' && visible(it)) drawItem(ctx, it);

  if (live && live.solid) drawSolid(ctx, live.solid);
  if (live && !live.solid) {
    if (live.shape) {
      drawItem(ctx, {
        t: 'shape', kind: live.shape.kind, color: live.item.color, size: live.item.size,
        opacity: live.item.opacity, pts: live.shape.pts, closed: live.shape.closed,
      });
    } else {
      const p = inkPath(live.item, false);
      if (p) fillInk(ctx, live.item, p);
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
  if (autoBusy) {
    const [ax, ay] = toScreen(autoBusy.bounds.x0, autoBusy.bounds.y0);
    const [bx, by] = toScreen(autoBusy.bounds.x1, autoBusy.bounds.y1);
    ctx.strokeStyle = 'rgba(24,24,27,0.35)';
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 4]);
    ctx.strokeRect(ax - 8, ay - 8, bx - ax + 16, by - ay + 16);
    ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(24,24,27,0.5)';
    ctx.font = 'italic 12px ' + getComputedStyle(document.body).fontFamily;
    ctx.textBaseline = 'bottom';
    ctx.fillText('reading…', ax - 8, ay - 12);
  }
  if (typeof chipItem !== 'undefined' && chipItem) placeMathChip();
  if (eraserCursor) {
    ctx.strokeStyle = isDarkPaper() ? 'rgba(255,255,255,0.6)' : 'rgba(0,0,0,0.4)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(eraserCursor[0], eraserCursor[1], eraserRadius(), 0, Math.PI * 2);
    ctx.stroke();
  }
  drawGeometryMarks(ctx);
  drawAllMeasurements(ctx);
  drawSimOverlay(ctx);
  drawRemote(ctx);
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
  ctx.strokeStyle = '#3a6ea5';
  ctx.lineWidth = 1.25;
  ctx.setLineDash([5, 4]);
  ctx.strokeRect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0);
  ctx.setLineDash([]);
  // resize handles on every corner
  ctx.fillStyle = '#fff';
  ctx.strokeStyle = '#3a6ea5';
  ctx.lineWidth = 1.5;
  for (const [x, y] of [[r.x0, r.y0], [r.x1, r.y0], [r.x1, r.y1], [r.x0, r.y1]]) {
    ctx.beginPath();
    ctx.arc(x, y, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  if (!drag || (drag.kind !== 'move' && drag.kind !== 'scale')) {
    const only = state.selection.size === 1 ? [...state.selection][0] : null;
    $('#selGraphBtn').classList.toggle('hidden', !(only && (only.t === 'math' || only.t === 'graph')));
    $('#selGraphBtn span').textContent = only && only.t === 'graph' ? 'Edit graph' : 'Graph';
    $('#sel3dBtn').classList.toggle('hidden', !selectedFor3D());
    updateDimsEditor(only && only.t === 'solid' ? only : null);
    $('#selSolveBtn').classList.toggle('hidden', !solvable());
    const physBtn = $('#selPhysBtn');
    physBtn.classList.toggle('hidden', !(only && only.t === 'shape'));
    if (only && only.t === 'shape') physBtn.querySelector('span').textContent = physRole(only) === 'free' ? 'Falls' : 'Pinned';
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
/* ---------- import worksheets (PDF / images) ---------- */
// image bytes live in IndexedDB (localStorage is too small); boards only keep a reference
const ASSET_DB = 'slatenest-assets';
let assetDbP = null;
function assetDb() {
  if (!assetDbP) assetDbP = new Promise((res, rej) => {
    const r = indexedDB.open(ASSET_DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('a');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return assetDbP;
}
async function assetPut(id, blob) {
  const d = await assetDb();
  return new Promise((res, rej) => { const t = d.transaction('a', 'readwrite'); t.objectStore('a').put(blob, id); t.oncomplete = res; t.onerror = () => rej(t.error); });
}
async function assetGet(id) {
  const d = await assetDb();
  return new Promise((res) => { const r = d.transaction('a').objectStore('a').get(id); r.onsuccess = () => res(r.result || null); r.onerror = () => res(null); });
}
const imgCache = new Map(); // asset id -> { img, ready, failed }
function loadAsset(item) {
  let e = imgCache.get(item.asset);
  if (e) return e;
  e = { img: new Image(), ready: false, failed: false };
  imgCache.set(item.asset, e);
  (async () => {
    let blob = await assetGet(item.asset).catch(() => null);
    if (!blob && item.url) {
      try {
        const r = await fetch(item.url);
        if (r.ok) { blob = await r.blob(); assetPut(item.asset, blob).catch(() => {}); }
      } catch {}
    }
    if (!blob) { e.failed = true; requestRender(); return; }
    e.img.onload = () => { e.ready = true; requestRender(); if (!$('#home').classList.contains('hidden')) renderHome(); };
    e.img.onerror = () => { e.failed = true; requestRender(); };
    e.img.src = URL.createObjectURL(blob);
  })();
  return e;
}
function drawImageItem(c, item) {
  const e = loadAsset(item);
  if (e.ready) {
    c.drawImage(e.img, item.x, item.y, item.w, item.h);
    // a soft edge so a white page still reads on white paper
    c.strokeStyle = 'rgba(0,0,0,0.12)';
    c.lineWidth = 1 / Math.max(cam.z, 0.2);
    c.strokeRect(item.x, item.y, item.w, item.h);
  } else {
    c.fillStyle = 'rgba(28,38,84,0.05)';
    c.fillRect(item.x, item.y, item.w, item.h);
    c.fillStyle = 'rgba(28,38,84,0.45)';
    c.font = `500 ${Math.max(12, item.w / 40)}px ${getComputedStyle(document.body).fontFamily}`;
    c.textBaseline = 'middle';
    c.textAlign = 'center';
    c.fillText(e.failed ? 'Page not on this device yet' : 'Loading page…', item.x + item.w / 2, item.y + item.h / 2);
    c.textAlign = 'left';
  }
}
const canvasToBlob = (cv, q = 0.86) => new Promise((res) => cv.toBlob(res, 'image/jpeg', q));
const PAGE_PX = 1700; // sharp enough to zoom into small print
let pdfjsP = null;
function loadPdfjs() {
  if (!pdfjsP) pdfjsP = import('./vendor/pdfjs/pdf.min.mjs').then((m) => {
    m.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
    return m;
  });
  return pdfjsP;
}
async function pdfPages(file) {
  const pdfjs = await loadPdfjs();
  const pdf = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
  const out = [];
  const n = Math.min(pdf.numPages, 40);
  for (let i = 1; i <= n; i++) {
    toast(`Importing page ${i} of ${n}…`);
    const page = await pdf.getPage(i);
    const v1 = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: PAGE_PX / v1.width });
    const cv = document.createElement('canvas');
    cv.width = Math.round(vp.width);
    cv.height = Math.round(vp.height);
    const g = cv.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, cv.width, cv.height);
    await page.render({ canvasContext: g, viewport: vp }).promise;
    out.push({ blob: await canvasToBlob(cv), w: cv.width, h: cv.height });
  }
  if (pdf.numPages > n) toast(`Imported the first ${n} pages`);
  return out;
}
async function imagePage(file) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, 2400 / Math.max(bmp.width, bmp.height));
  const cv = document.createElement('canvas');
  cv.width = Math.round(bmp.width * k);
  cv.height = Math.round(bmp.height * k);
  const g = cv.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, cv.width, cv.height);
  g.drawImage(bmp, 0, 0, cv.width, cv.height);
  return { blob: await canvasToBlob(cv, 0.88), w: cv.width, h: cv.height };
}
async function importFiles(files) {
  files = [...files].filter((f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name) || f.type.startsWith('image/'));
  if (!files.length) { toast('Pick a PDF or an image'); return; }
  if (state.viewOnly) { toast('This board is view-only'); return; }
  const pages = [];
  try {
    for (const f of files) {
      if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) pages.push(...(await pdfPages(f)));
      else pages.push(await imagePage(f));
    }
  } catch (e) {
    console.error(e);
    toast('Couldn’t open that file');
    return;
  }
  if (!pages.length) return;
  checkpoint();
  // a page is 24 grid squares wide; pages stack downward with a gap
  const W = GRID * 24, GAP = GRID * 2;
  const [cx, cy] = toWorld(viewW / 2, viewH / 2);
  const top = cy - Math.min(viewH * 0.4 / cam.z, (W * pages[0].h) / pages[0].w / 2);
  let y = Math.round(top / GRID) * GRID;
  const x = Math.round((cx - W / 2) / GRID) * GRID;
  const added = [];
  for (const pg of pages) {
    const asset = 'a_' + uid();
    imgCache.delete(asset);
    await assetPut(asset, pg.blob);
    const h = (W * pg.h) / pg.w;
    const item = { t: 'image', id: uid(), asset, x, y, w: W, h, color: 'ink' };
    board.items.unshift(item); // under everything already drawn
    added.push(item);
    y += h + GAP;
  }
  afterChange();
  // show the first page filling the screen
  const first = added[0];
  const z = Math.min((viewW - 140) / first.w, (viewH - 140) / first.h, 2);
  cam.z = z;
  cam.x = viewW / 2 - (first.x + first.w / 2) * z;
  cam.y = 80 - first.y * z;
  scheduleSave();
  requestRender();
  toast(added.length > 1 ? `Imported ${added.length} pages, draw away ✏️` : 'Imported, draw away ✏️');
  uploadAssets(board);
}
// put page images in cloud storage so other devices + friends can see them
async function uploadAssets(b) {
  if (!me) return;
  const s = await getSupa();
  if (!s || !me) return;
  let changed = false;
  for (const it of b.items) {
    if (it.t !== 'image' || it.url) continue;
    const blob = await assetGet(it.asset).catch(() => null);
    if (!blob) continue;
    const path = `${me.id}/${it.asset}.jpg`;
    const { error } = await s.storage.from('slatenest-assets').upload(path, blob, { contentType: 'image/jpeg', upsert: true });
    if (error) { console.warn('asset upload', error.message); return; }
    it.url = s.storage.from('slatenest-assets').getPublicUrl(path).data.publicUrl;
    changed = true;
  }
  if (changed && b === board) afterChange();
  else if (changed) queueCloudPush(b);
}
$('#importBtn').addEventListener('click', () => $('#importFile').click());
$('#importFile').addEventListener('change', (e) => {
  const files = [...e.target.files];
  e.target.value = '';
  if (files.length) importFiles(files);
});
// drag & drop and paste
window.addEventListener('dragover', (e) => {
  if (!$('#home').classList.contains('hidden') || ![...(e.dataTransfer?.types || [])].includes('Files')) return;
  e.preventDefault();
  document.body.classList.add('drop-over');
});
window.addEventListener('dragleave', (e) => { if (!e.relatedTarget) document.body.classList.remove('drop-over'); });
window.addEventListener('drop', (e) => {
  document.body.classList.remove('drop-over');
  if (!$('#home').classList.contains('hidden') || !e.dataTransfer?.files?.length) return;
  e.preventDefault();
  importFiles(e.dataTransfer.files);
});
window.addEventListener('paste', (e) => {
  if (!$('#home').classList.contains('hidden') || /INPUT|TEXTAREA/.test(document.activeElement?.tagName || '')) return;
  const files = [...(e.clipboardData?.files || [])];
  if (files.length) { e.preventDefault(); importFiles(files); }
});

/* ---------- step-by-step solver ---------- */
function solvable() {
  const sel = [...state.selection];
  if (!sel.length) return false;
  if (sel.some((it) => it.t === 'math')) return sel.every((it) => it.t === 'math' || it.t === 'ink');
  return sel.every((it) => it.t === 'ink') && sel.length <= 60;
}
let solveRun = 0;
const solvePanel = $('#solvePanel');
async function texInto(el, latex, px = 9) {
  el.textContent = '';
  if (!latex) return;
  const MJ = await loadMathJax();
  if (!MJ) { el.textContent = latex; return; }
  try {
    const { svg, wEx, hEx } = texToSvg(MJ, latex);
    const node = svg.cloneNode(true);
    node.style.width = wEx * px + 'px';
    node.style.height = hEx * px + 'px';
    el.appendChild(node);
  } catch { el.textContent = latex; }
}
// "why" text may hold tiny $math$
function richInto(el, text) {
  el.textContent = '';
  String(text || '').split(/(\$[^$]+\$)/).forEach((part) => {
    if (/^\$[^$]+\$$/.test(part)) {
      const span = document.createElement('span');
      span.style.display = 'inline-block';
      span.style.verticalAlign = 'middle';
      el.appendChild(span);
      texInto(span, part.slice(1, -1), 7);
    } else el.appendChild(document.createTextNode(part));
  });
}
function solveLatex(latex) {
  state.selection = new Set();
  openSolver(latex);
}
async function openSolver(fromLatex) {
  const sel = typeof fromLatex === 'string' ? [] : [...state.selection];
  if (!sel.length && typeof fromLatex !== 'string') return;
  lessonPanel.classList.add('hidden');
  const run = ++solveRun;
  closeHistoryIfOpen();
  solvePanel.classList.remove('hidden');
  const steps = $('#solveSteps');
  const prob = $('#solveProblem');
  $('#solveNext').disabled = $('#solveAll').disabled = true;
  steps.innerHTML = '<div class="solve-msg"><div class="solve-spin"></div>Working it out…</div>';
  const maths = sel.filter((it) => it.t === 'math');
  const inks = sel.filter((it) => it.t === 'ink');
  const body = { mode: 'solve' };
  if (typeof fromLatex === 'string') {
    body.latex = fromLatex;
    texInto(prob, fromLatex);
  } else if (maths.length && !inks.length) {
    maths.sort((a, b) => a.y - b.y || a.x - b.x);
    body.latex = maths.map((m) => m.latex).join(' \\\\ ');
    texInto(prob, body.latex);
  } else {
    body.image = rasterizeStrokes(sel.filter((it) => it.t === 'ink' || it.t === 'math'));
    prob.innerHTML = '';
    const img = new Image();
    img.src = body.image;
    img.style.maxWidth = '100%';
    img.style.maxHeight = '90px';
    prob.appendChild(img);
  }
  const res = await callMathFn(body);
  if (run !== solveRun) return;
  if (res.error) {
    steps.innerHTML = '';
    const m = document.createElement('div');
    m.className = 'solve-msg err';
    m.textContent = /POST only|Send \{|image:/i.test(res.error) ? 'The AI needs an update: redeploy the read-math function from the repo' : res.error;
    steps.appendChild(m);
    return;
  }
  if (res.problem) texInto(prob, res.problem);
  steps.innerHTML = '';
  const all = [...res.steps.map((st) => ({ ...st })), ...(res.answer ? [{ title: 'Answer', math: res.answer, why: '', answer: true }] : [])];
  all.forEach((st, i) => {
    const card = document.createElement('div');
    card.className = 'solve-step locked' + (st.answer ? ' answer' : '');
    card.innerHTML = '<span class="n"></span><div class="t"></div><div class="m"></div><div class="w"></div>';
    card.querySelector('.n').textContent = st.answer ? '✓' : i + 1;
    card.querySelector('.t').textContent = st.title;
    texInto(card.querySelector('.m'), st.math);
    richInto(card.querySelector('.w'), st.why);
    card.addEventListener('click', () => revealUpTo(i));
    steps.appendChild(card);
  });
  $('#solveNext').disabled = $('#solveAll').disabled = false;
  syncSolveButtons();
}
function revealUpTo(i) {
  [...$('#solveSteps').children].forEach((c, j) => {
    if (j <= i && c.classList.contains('locked')) {
      c.classList.remove('locked');
      c.classList.add('reveal');
      if (j === i) c.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  });
  syncSolveButtons();
}
function syncSolveButtons() {
  const cards = [...$('#solveSteps').querySelectorAll('.solve-step')];
  const next = cards.findIndex((c) => c.classList.contains('locked'));
  $('#solveNext').disabled = $('#solveAll').disabled = next < 0;
  $('#solveNext').textContent = next < 0 ? 'Done ✓' : cards[next].classList.contains('answer') ? 'Show answer' : 'Next step';
}
$('#solveNext').addEventListener('click', () => {
  const cards = [...$('#solveSteps').querySelectorAll('.solve-step')];
  const next = cards.findIndex((c) => c.classList.contains('locked'));
  if (next >= 0) revealUpTo(next);
});
$('#solveAll').addEventListener('click', () => revealUpTo(1e9));
$('#solveClose').addEventListener('click', () => { solveRun++; solvePanel.classList.add('hidden'); });
$('#selSolveBtn').addEventListener('click', () => openSolver());
function closeHistoryIfOpen() {
  const h = $('#history');
  if (h && !h.classList.contains('hidden')) $('#histClose').click();
}

/* ---------- sketch → 3D ----------
   Draw a solid the way you would on paper (two offset squares for a cube, two flat ovals for a
   cylinder, an oval + two lines to a point for a cone, a circle with an equator for a sphere,
   a base + lines to a point for a pyramid) and it becomes a real, spinnable 3D model. */
let sketchBurst = [];
let sketchTimer = null;
function noteSketch(item) {
  if (board.sketch3d !== true) return;
  const now = Date.now();
  if (sketchBurst.length && now - sketchBurst[sketchBurst.length - 1].t > 6000) sketchBurst = [];
  sketchBurst.push({ it: item, t: now });
  clearTimeout(sketchTimer);
  sketchTimer = setTimeout(detectSketch3D, 1300);
}
const bbW = (b) => b.x1 - b.x0, bbH = (b) => b.y1 - b.y0;
const bbC = (b) => [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2];
const near = (a, b, r) => a / b > 1 - r && a / b < 1 + r;
function straightness(item) {
  const pts = item.pts;
  let len = 0;
  for (let i = 1; i < pts.length; i++) len += dist(pts[i - 1], pts[i]);
  return len ? dist(pts[0], pts[pts.length - 1]) / len : 0;
}
function segOf(item) {
  if (item.t === 'shape' && (item.kind === 'line' || item.kind === 'arrow')) return [item.pts[0], item.pts[item.pts.length - 1]];
  if (item.t === 'ink' && item.pts.length > 3 && straightness(item) > 0.9) return [item.pts[0], item.pts[item.pts.length - 1]];
  return null;
}
function detectSketch3D() {
  const items = sketchBurst.map((x) => x.it).filter((it) => board.items.includes(it));
  if (items.length < 2 || board.sketch3d !== true) return;
  const closed = items.filter((it) => it.t === 'shape' && it.closed);
  const segs = items.map((it) => ({ it, s: segOf(it) })).filter((x) => x.s && dist(x.s[0], x.s[1]) * cam.z > 25);
  const quads = closed.filter((it) => it.kind === 'rect' || it.kind === 'quad');
  const tris = closed.filter((it) => it.kind === 'triangle');
  const ovals = closed.filter((it) => it.kind === 'ellipse');
  let made = null;

  // two offset squares/rectangles → box
  for (let i = 0; i < quads.length && !made; i++) for (let j = i + 1; j < quads.length && !made; j++) {
    const A = itemBounds(quads[i]), B = itemBounds(quads[j]);
    if (!near(bbW(A), bbW(B), 0.3) || !near(bbH(A), bbH(B), 0.3)) continue;
    const [ax, ay] = bbC(A), [bx, by] = bbC(B);
    const off = Math.hypot(bx - ax, by - ay), size = Math.min(bbW(A), bbH(A));
    if (off < size * 0.12 || off > size * 1.1) continue;
    const w = (bbW(A) + bbW(B)) / 2, h = (bbH(A) + bbH(B)) / 2;
    const d = clamp(off * 2, Math.min(w, h) * 0.5, Math.max(w, h) * 1.6);
    const cube = near(w, h, 0.18) && near(d, (w + h) / 2, 0.35);
    made = { kind: 'cube', parts: [quads[i], quads[j]], c: [(ax + bx) / 2, (ay + by) / 2], dims: cube ? { w: (w + h) / 2, h: (w + h) / 2, d: (w + h) / 2 } : { w, h, d } };
  }
  // two offset triangles → triangular prism
  for (let i = 0; i < tris.length && !made; i++) for (let j = i + 1; j < tris.length && !made; j++) {
    const A = itemBounds(tris[i]), B = itemBounds(tris[j]);
    if (!near(bbW(A), bbW(B), 0.3) || !near(bbH(A), bbH(B), 0.3)) continue;
    const [ax, ay] = bbC(A), [bx, by] = bbC(B);
    const off = Math.hypot(bx - ax, by - ay), size = Math.min(bbW(A), bbH(A));
    if (off < size * 0.15 || off > size * 2) continue;
    made = { kind: 'prism', parts: [tris[i], tris[j]], c: [(ax + bx) / 2, (ay + by) / 2], dims: { w: (bbW(A) + bbW(B)) / 2, h: (bbH(A) + bbH(B)) / 2, d: clamp(off * 2, 20, Math.max(bbW(A), bbH(A)) * 2.5) } };
  }
  // two flat ovals stacked → cylinder
  const flat = (b) => bbH(b) < bbW(b) * 0.7;
  for (let i = 0; i < ovals.length && !made; i++) for (let j = i + 1; j < ovals.length && !made; j++) {
    const A = itemBounds(ovals[i]), B = itemBounds(ovals[j]);
    if (!flat(A) || !flat(B) || !near(bbW(A), bbW(B), 0.3)) continue;
    const [ax, ay] = bbC(A), [bx, by] = bbC(B);
    if (Math.abs(bx - ax) > bbW(A) * 0.3 || Math.abs(by - ay) < bbH(A) * 0.8) continue;
    const r = (bbW(A) + bbW(B)) / 4;
    made = { kind: 'cylinder', parts: [ovals[i], ovals[j]], c: [(ax + bx) / 2, (ay + by) / 2], dims: { w: r * 2, d: r * 2, h: Math.abs(by - ay) } };
  }
  // a circle with a flat oval across its middle → sphere
  for (let i = 0; i < ovals.length && !made; i++) for (let j = 0; j < ovals.length && !made; j++) {
    if (i === j) continue;
    const C = itemBounds(ovals[i]), E = itemBounds(ovals[j]);
    if (!near(bbW(C), bbH(C), 0.2) || !flat(E) || !near(bbW(E), bbW(C), 0.25)) continue;
    const [cx, cy] = bbC(C), [ex, ey] = bbC(E);
    if (Math.hypot(ex - cx, ey - cy) > bbW(C) * 0.3) continue;
    const r = bbW(C) / 2;
    made = { kind: 'sphere', parts: [ovals[i], ovals[j]], c: [cx, cy], dims: { w: r * 2, h: r * 2, d: r * 2 } };
  }
  // lines meeting at one point (an apex) from the edge of a base → cone / pyramid
  if (!made && segs.length >= 2) {
    const bases = [...ovals.filter((o) => flat(itemBounds(o))), ...quads, ...tris];
    for (const base of bases) {
      if (made) break;
      const B = itemBounds(base), size = Math.max(bbW(B), bbH(B)), tol = size * 0.22;
      const corners = base.kind === 'ellipse' ? [[B.x0, (B.y0 + B.y1) / 2], [B.x1, (B.y0 + B.y1) / 2]] : base.pts;
      // each line: one end near a base corner, the other end is a candidate apex
      const legs = [];
      for (const { it, s: sg } of segs) {
        for (const [p, q] of [[sg[0], sg[1]], [sg[1], sg[0]]]) {
          if (corners.some((c) => dist(c, p) < tol) && (q[1] < B.y0 - size * 0.25 || q[1] > B.y1 + size * 0.25)) { legs.push({ it, apex: q }); break; }
        }
      }
      if (legs.length < 2) continue;
      const apex = [legs.reduce((a, l) => a + l.apex[0], 0) / legs.length, legs.reduce((a, l) => a + l.apex[1], 0) / legs.length];
      if (!legs.every((l) => dist(l.apex, apex) < size * 0.3)) continue;
      const [bx, by] = bbC(B), h = Math.abs(apex[1] - by);
      if (base.kind === 'ellipse') {
        made = { kind: 'cone', parts: [base, ...legs.map((l) => l.it)], c: [bx, (by + apex[1]) / 2], dims: { w: bbW(B), d: bbW(B), h } };
      } else {
        made = { kind: 'pyramid', parts: [base, ...legs.map((l) => l.it)], c: [bx, (by + apex[1]) / 2], dims: { w: bbW(B), d: bbW(B) * 0.8, h } };
      }
      if (apex[1] > by) made.upsideDown = true;
    }
  }
  if (!made) return;

  // also swallow the connecting edges / dashed lines drawn inside the sketch
  const parts = new Set(made.parts);
  const pb = made.parts.map(itemBounds).reduce((a, b) => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) }));
  const pad = Math.max(bbW(pb), bbH(pb)) * 0.12;
  for (const it of items) {
    if (parts.has(it) || (it.t !== 'ink' && !(it.t === 'shape' && !it.closed))) continue;
    const b = itemBounds(it);
    if (b.x0 >= pb.x0 - pad && b.x1 <= pb.x1 + pad && b.y0 >= pb.y0 - pad && b.y1 <= pb.y1 + pad) parts.add(it);
  }
  const first = made.parts[0];
  checkpoint();
  const so = makeSolid(made.kind, { x0: made.c[0] - made.dims.w / 2, x1: made.c[0] + made.dims.w / 2, y0: made.c[1] - made.dims.h / 2, y1: made.c[1] + made.dims.h / 2 }, first);
  so.dims = made.dims;
  so.id = uid();
  board.items = board.items.filter((it) => !parts.has(it));
  board.items.push(so);
  sketchBurst = [];
  afterChange();
  showMathChip(so, [...parts]);
  toast(`Made a 3D ${{ cube: 'box', prism: 'prism', cylinder: 'cylinder', sphere: 'sphere', cone: 'cone', pyramid: 'pyramid' }[made.kind]} · tap it with the arrow tool to spin or resize`);
}

/* ---------- lesson helper ---------- */
const lessonPanel = $('#lessonPanel');
let lessonData = null, lessonTab = 'summary', lessonRun = 0;
function boardSnapshot() {
  const items = board.items.filter((it) => it.t !== 'image' || imgCache.get(it.asset)?.ready);
  if (!items.length) return null;
  const cv = thumbnail({ ...board, items }, 900, 640);
  return cv.toDataURL('image/jpeg', 0.82);
}
async function openLesson(force = false) {
  for (const id of ['#solvePanel', '#history']) if (!$(id).classList.contains('hidden')) (id === '#history' ? $('#histClose') : $('#solveClose')).click();
  lessonPanel.classList.remove('hidden');
  if (lessonData && !force) return renderLesson();
  const run = ++lessonRun;
  const body = $('#lessonBody');
  $('#lessonTopic').classList.add('hidden');
  const image = boardSnapshot();
  if (!image) {
    body.innerHTML = '<div class="solve-msg">Write or draw something on your board first, then I’ll explain it, show examples and give you practice.</div>';
    return;
  }
  body.innerHTML = '<div class="solve-msg"><div class="solve-spin"></div>Looking at your board…</div>';
  const latex = board.items.filter((it) => it.t === 'math').map((m) => m.latex).join(' ;\\; ');
  const res = await callAI({ mode: 'lesson', image, latex: latex || undefined }, (d) => d.lesson);
  if (run !== lessonRun) return;
  if (res.error) {
    body.innerHTML = '';
    const m = document.createElement('div');
    m.className = 'solve-msg err';
    m.textContent = res.error;
    body.appendChild(m);
    return;
  }
  lessonData = res;
  renderLesson();
}
function renderLesson() {
  const d = lessonData;
  const body = $('#lessonBody');
  body.innerHTML = '';
  $('#lessonTopic').textContent = d.topic;
  $('#lessonTopic').classList.remove('hidden');
  $$('#lessonTabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === lessonTab));
  if (lessonTab === 'summary') {
    const ul = document.createElement('ul');
    ul.className = 'lesson-sum';
    for (const pt of d.summary) { const li = document.createElement('li'); richInto(li, pt); ul.appendChild(li); }
    body.appendChild(ul);
  } else if (lessonTab === 'examples') {
    for (const ex of d.examples) {
      const card = lessonCard(ex.title, ex.math, ex.why);
      card.querySelector('.row').append(lessonBtn('Add to board', () => addLessonMath(ex.math)), lessonBtn('Solve it', () => solveLatex(ex.math)));
      body.appendChild(card);
    }
  } else {
    d.practice.forEach((q, i) => {
      const card = lessonCard(`Problem ${i + 1}`, '', q.question);
      const ans = document.createElement('div');
      ans.className = 'lesson-ans locked';
      ans.title = 'Tap to check your answer';
      texInto(ans, q.answer, 7.5);
      ans.addEventListener('click', () => ans.classList.remove('locked'));
      card.insertBefore(ans, card.querySelector('.row'));
      const row = card.querySelector('.row');
      if (q.math) row.append(lessonBtn('Add to board', () => addLessonMath(q.math)), lessonBtn('Show steps', () => solveLatex(q.math)));
      else row.append(lessonBtn('Add to board', () => addLessonText(q.question)));
      body.appendChild(card);
    });
  }
}
function lessonCard(title, math, why) {
  const card = document.createElement('div');
  card.className = 'lesson-card';
  card.innerHTML = '<div class="t"></div><div class="m"></div><div class="w"></div><div class="row"></div>';
  card.querySelector('.t').textContent = title;
  if (math) texInto(card.querySelector('.m'), math); else card.querySelector('.m').remove();
  richInto(card.querySelector('.w'), why);
  return card;
}
function lessonBtn(label, fn) {
  const b = document.createElement('button');
  b.textContent = label;
  b.addEventListener('click', fn);
  return b;
}
// drop new stuff just below what's already on the board, in view
function freeSpot() {
  const [cx, cy] = toWorld(viewW / 2 - 120, viewH / 2);
  const near = board.items.filter((it) => it.t !== 'image').map(itemBounds);
  let y = cy;
  for (const b of near) if (b.x1 > cx - 200 && b.x0 < cx + 400 && b.y1 > y - 30 && b.y0 < y + 60) y = b.y1 + 40;
  return [cx, y];
}
function addLessonMath(latex) {
  if (!latex) return;
  checkpoint();
  const [x, y] = freeSpot();
  const item = { t: 'math', latex, x, y, size: 36 / cam.z, color: 'ink', id: uid() };
  board.items.push(item);
  touch(item);
  afterChange();
  toast('Added to your board');
}
function addLessonText(text) {
  checkpoint();
  const [x, y] = freeSpot();
  const item = { t: 'text', text: text.replace(/\$/g, ''), x, y, size: 22 / cam.z, color: 'ink', id: uid() };
  board.items.push(item);
  touch(item);
  afterChange();
  toast('Added to your board');
}
$('#lessonBtn').addEventListener('click', () => (lessonPanel.classList.contains('hidden') ? openLesson() : lessonPanel.classList.add('hidden')));
$('#lessonRefresh').addEventListener('click', () => openLesson(true));
$('#lessonClose').addEventListener('click', () => { lessonRun++; lessonPanel.classList.add('hidden'); });
$$('#lessonTabs button').forEach((b) => b.addEventListener('click', () => { lessonTab = b.dataset.tab; if (lessonData) renderLesson(); }));

// type exact sizes for a selected 3D solid (1 grid square = 1 unit)
const DIM_FIELDS = {
  cube: [['L', 'w'], ['W', 'd'], ['H', 'h']],
  pyramid: [['L', 'w'], ['W', 'd'], ['H', 'h']],
  prism: [['B', 'w'], ['H', 'h'], ['L', 'd']],
  cylinder: [['r', 'r'], ['H', 'h']],
  cone: [['r', 'r'], ['H', 'h']],
  sphere: [['r', 'r']],
};
let dimsFor = null;
function updateDimsEditor(item) {
  const box = $('#selDims');
  if (!item || !DIM_FIELDS[item.kind]) {
    box.classList.add('hidden');
    dimsFor = null;
    return;
  }
  box.classList.remove('hidden');
  const key = item.kind + ':' + (item.id || '');
  if (dimsFor && dimsFor.item === item && dimsFor.key === key) {
    // refresh numbers (e.g. after a corner resize) unless you're typing
    if (!box.contains(document.activeElement)) box.querySelectorAll('input').forEach((inp) => (inp.value = dimValue(item, inp.dataset.dim)));
    return;
  }
  dimsFor = { item, key };
  box.innerHTML = '';
  for (const [label, dim] of DIM_FIELDS[item.kind]) {
    const l = document.createElement('label');
    l.title = { L: 'Length', W: 'Width', H: 'Height', B: 'Base', r: 'Radius' }[label];
    const inp = document.createElement('input');
    inp.type = 'number'; inp.inputMode = 'decimal'; inp.step = '0.5'; inp.min = '0.5';
    inp.dataset.dim = dim;
    inp.value = dimValue(item, dim);
    inp.addEventListener('focus', () => { checkpoint(); inp.select(); });
    inp.addEventListener('input', () => setDim(item, dim, parseFloat(inp.value)));
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === 'Escape') inp.blur(); });
    l.append(label, inp);
    box.appendChild(l);
  }
}
const roundDim = (v) => +(+v).toFixed(2);
function dimValue(item, dim) {
  return roundDim(dim === 'r' ? item.dims.w / 2 / GRID : item.dims[dim] / GRID);
}
function setDim(item, dim, val) {
  if (!(val > 0) || val > 500) return;
  const u = val * GRID;
  if (dim === 'r') {
    item.dims.w = item.dims.d = u * 2;
    if (item.kind === 'sphere') item.dims.h = u * 2;
  } else item.dims[dim] = u;
  touch(item);
  afterChange();
  requestRender();
}

// which corner handle (0 TL, 1 TR, 2 BR, 3 BL) is under the pointer, or -1
function onResizeHandle(sx, sy) {
  const r = selectionScreenRect();
  if (!r) return -1;
  const corners = [[r.x0, r.y0], [r.x1, r.y0], [r.x1, r.y1], [r.x0, r.y1]];
  let best = -1, bd = 22;
  corners.forEach(([x, y], i) => {
    const d = Math.hypot(sx - x, sy - y);
    if (d < bd) { bd = d; best = i; }
  });
  return best;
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
  if (sim && simPointerDown(e)) return; // during a sim you grab objects instead of drawing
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
  if (e.pointerType !== 'touch' || effectiveInput() !== 'pencil') sendCursor(e.clientX, e.clientY);
  if (sim && simPointerMove(e)) return;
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
  if (sim && simPointerUp(e)) return;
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
  if (board.shared && board.linkAccess !== 'edit') {
    toast('This shared board is view only');
    return;
  }
  const wp = toWorld(sp[0], sp[1]);
  const tool = state.tool;
  closeMathPanel();
  closeStylePop();
  $('#solidPick').classList.add('hidden');
  hideMathChip();
  if (!graphPinned) closeGraph();
  clearTimeout(autoTimer);
  closeStylePop();

  // Resize handle wins for any tool except eraser
  const corner = state.selection.size && tool !== 'eraser' ? onResizeHandle(sp[0], sp[1]) : -1;
  if (corner >= 0) {
    const b = selectionBounds();
    // the opposite corner stays put
    const anchor = [[b.x1, b.y1], [b.x0, b.y1], [b.x0, b.y0], [b.x1, b.y0]][corner];
    checkpoint();
    drag = {
      kind: 'scale', id: e.pointerId,
      anchor,
      startDist: Math.max(dist(wp, anchor), 1),
      orig: [...state.selection].map((it) => [it, JSON.parse(JSON.stringify(it))]),
    };
    return;
  }

  if (tool === 'pen') {
    state.selection.clear();
    const hl = state.brush === 'highlighter';
    const item = {
      t: 'ink',
      tool: hl ? 'highlighter' : 'pen',
      brush: state.brush,
      color: state.color,
      size: state.size / cam.z, // looks the same on screen at any zoom
      opacity: state.opacity,
      pen: e.pointerType === 'pen',
      pts: [[wp[0], wp[1], pressureOf(e)]],
    };
    live = { item, shape: null };
    drag = { kind: 'draw', id: e.pointerId, holdAnchor: sp, holdTimer: null, start: sp, moved: false };
    // long-press (without moving) = type text right there
    const myDrag = drag;
    drag.pressTimer = setTimeout(() => {
      if (drag !== myDrag || myDrag.moved) return;
      clearTimeout(myDrag.holdTimer);
      live = null;
      drag = null;
      if (navigator.vibrate) navigator.vibrate(10);
      openTextEditor(wp, null);
    }, 520);
    armHold();
  } else if (tool === 'shape') {
    state.selection.clear();
    const item = { t: 'ink', color: state.color, size: state.size / cam.z, opacity: state.opacity, pts: [] };
    live = { item, shape: null };
    drag = { kind: 'shapeDraw', id: e.pointerId, a: wp };
  } else if (tool === 'eraser') {
    state.selection.clear();
    drag = { kind: 'erase', id: e.pointerId, removed: false };
    eraseAt(sp);
  } else if (tool === 'select') {
    const hit = topItemAt(wp, 8 / cam.z);
    const onlySel = state.selection.size === 1 ? [...state.selection][0] : null;
    if (onlySel && onlySel.t === 'solid' && hit === onlySel) {
      // drag a selected 3D shape to spin it
      checkpoint();
      drag = { kind: 'spin', id: e.pointerId, start: sp, rx0: onlySel.rx, ry0: onlySel.ry, item: onlySel, moved: false };
    } else if (state.selection.size && insideSelection(sp[0], sp[1])) {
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
  if (board.snap === 'off' || live.item.tool !== 'pen') return;
  drag.holdTimer = setTimeout(() => {
    if (!drag || drag.kind !== 'draw' || !live || live.shape) return;
    const hb = boundsOf(live.item.pts);
    if (Math.hypot(hb.x1 - hb.x0, hb.y1 - hb.y0) * cam.z < 70) return; // writing, not a shape
    const shape = recognize(live.item.pts);
    if (shape) {
      live.shape = gridSnapShape(shape);
      requestRender();
    }
  }, board.snap === 'auto' ? 850 : 550); // a natural pause while writing shouldn't straighten a line
}

function moveDrag(e, events, sp) {
  const wp = toWorld(sp[0], sp[1]);
  switch (drag.kind) {
    case 'draw': {
      if (!drag.moved && dist(sp, drag.start) > 6) {
        drag.moved = true;
        clearTimeout(drag.pressTimer);
      }
      if (live.shape) return; // snapped — wait for lift
      for (const ce of events) {
        const p = toWorld(ce.clientX, ce.clientY);
        live.item.pts.push([p[0], p[1], pressureOf(ce)]);
      }
      sendLive(live.item);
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
    case 'spin': {
      const it = drag.item;
      it.ry = drag.ry0 + (sp[0] - drag.start[0]) * 0.012;
      it.rx = clamp(drag.rx0 - (sp[1] - drag.start[1]) * 0.012, -Math.PI / 2, Math.PI / 2);
      drag.moved = true;
      touch(it);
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
    case 'shapeDraw': {
      if (state.shapeKind.startsWith('solid:')) {
        const a = drag.a;
        let bx = wp[0], by = wp[1];
        if (e.shiftKey || state.shapeKind === 'solid:sphere') {
          const s = Math.max(Math.abs(bx - a[0]), Math.abs(by - a[1]));
          bx = a[0] + Math.sign(bx - a[0] || 1) * s;
          by = a[1] + Math.sign(by - a[1] || 1) * s;
        }
        live.solid = makeSolid(state.shapeKind.slice(6), { x0: Math.min(a[0], bx), y0: Math.min(a[1], by), x1: Math.max(a[0], bx), y1: Math.max(a[1], by) }, live.item);
        requestRender();
        break;
      }
      let b = wp;
      if (e.shiftKey && state.shapeKind !== 'line' && state.shapeKind !== 'arrow') {
        // Shift = perfect square / circle
        const s = Math.max(Math.abs(wp[0] - drag.a[0]), Math.abs(wp[1] - drag.a[1]));
        b = [drag.a[0] + Math.sign(wp[0] - drag.a[0] || 1) * s, drag.a[1] + Math.sign(wp[1] - drag.a[1] || 1) * s];
      } else if (state.shapeKind === 'line' || state.shapeKind === 'arrow') {
        b = snapAngle(drag.a, wp);
      }
      live.shape = snapShapeToBoard(gridSnapShape({ kind: state.shapeKind, ...shapePoints(state.shapeKind, drag.a, b) }));
      requestRender();
      break;
    }
  }
}

function endDrag() {
  const d = drag;
  drag = null;
  canvas.style.cursor = '';
  switch (d.kind) {
    case 'draw': {
      clearTimeout(d.holdTimer);
      clearTimeout(d.pressTimer);
      sendLive(null);
      let shape = live.shape;
      // scribble over something to erase it
      if (!shape && prefs.scribbleErase !== false && !isHighlighter(live.item) && isScribble(live.item.pts)) {
        const victims = scribbleTargets(live.item.pts);
        if (victims.length) {
          checkpoint();
          board.items = board.items.filter((it) => !victims.includes(it));
          state.selection.clear();
          live = null;
          afterChange();
          toast(victims.length === 1 ? 'Erased · Ctrl+Z / two-finger tap to undo' : `Erased ${victims.length} things · undo with two-finger tap`);
          break;
        }
      }
      // a little "V" at the end of a line turns it into an arrow
      if (!shape && board.snap !== 'off' && !isHighlighter(live.item)) {
        const apex = isCaret(live.item.pts);
        if (apex) {
          const tol = 26 / cam.z;
          const target = board.items.find((it) => isLineLike(it) && (dist(it.pts[1], apex) < tol || dist(it.pts[0], apex) < tol));
          if (target) {
            checkpoint();
            if (dist(target.pts[0], apex) < dist(target.pts[1], apex)) target.pts.reverse();
            target.kind = 'arrow';
            touch(target);
            live = null;
            afterChange();
            break;
          }
        }
      }
      if (!shape && board.snap === 'auto' && live.item.tool === 'pen' && live.item.pts.length > 10) {
        const r = recognize(live.item.pts, true);
        const bb = boundsOf(live.item.pts);
        const size = Math.hypot(bb.x1 - bb.x0, bb.y1 - bb.y0) * cam.z;
        // auto only perfects closed shapes; lines stay as you drew them (hold still to straighten)
        if (r && r.closed && size > 60) shape = gridSnapShape(r);
        else if ((!r || !r.closed) && size > 110) {
          // wobbly but big closed shapes (a hand-drawn circle) still count
          const loose = recognize(live.item.pts);
          if (loose && loose.closed) shape = gridSnapShape(loose);
        }
      }
      if (shape) shape = snapShapeToBoard(shape);
      checkpoint();
      if (shape) {
        const item = { t: 'shape', kind: shape.kind, color: live.item.color, size: live.item.brush === 'marker' ? live.item.size * 1.6 : live.item.size, opacity: live.item.opacity, pts: shape.pts, closed: shape.closed };
        board.items.push(item);
        state.selection.clear(); // keep drawing; the select tool resizes it
        noteSketch(item);
      } else {
        const it = live.item;
        it.pts = it.pts.map((p) => [+p[0].toFixed(2), +p[1].toFixed(2), +p[2].toFixed(3)]);
        board.items.push(it);
        queueAutoMath(it);
        noteSketch(it);
      }
      live = null;
      afterChange();
      break;
    }
    case 'erase':
      eraserCursor = null;
      afterChange();
      break;
    case 'spin':
    case 'move':
    case 'scale':
      if ((d.kind === 'move' || d.kind === 'spin') && !d.moved) undoStack.pop();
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
    case 'shapeDraw': {
      if (live && live.solid) {
        const so = live.solid;
        live = null;
        if (so.dims.w * cam.z > 12 && so.dims.h * cam.z > 12) {
          checkpoint();
          board.items.push(so);
          state.selection = new Set([so]);
          setTool('select');
          state.selection = new Set([so]);
          afterChange();
          if (!prefs.spinTipShown) {
            prefs.spinTipShown = true;
            savePrefs();
            toast('Drag the 3D shape to spin it 🧊 (select tool)');
          }
        }
        requestRender();
        break;
      }
      const shape = live && live.shape;
      const it = live && live.item;
      live = null;
      if (shape) {
        const bb = boundsOf(shape.pts);
        if (Math.hypot(bb.x1 - bb.x0, bb.y1 - bb.y0) * cam.z > 6) {
          checkpoint();
          const snapped = snapShapeToBoard(shape);
          const item = { t: 'shape', kind: shape.kind, color: it.color, size: it.size, opacity: it.opacity, pts: snapped.pts, closed: shape.closed };
          board.items.push(item);
          afterChange();
        }
      }
      requestRender();
      break;
    }
    case 'pan':
      scheduleSave();
      break;
  }
}

function cancelDrag() {
  if (!drag) return;
  clearTimeout(drag.holdTimer);
  clearTimeout(drag.pressTimer);
  if (drag.kind === 'draw' || drag.kind === 'shapeDraw') live = null;
  drag = null;
  requestRender();
}

function eraseAt(sp) {
  const wp = toWorld(sp[0], sp[1]);
  const tol = eraserRadius() / cam.z;
  for (let i = board.items.length - 1; i >= 0; i--) {
    if (board.items[i].t !== 'image' && hitItem(board.items[i], wp, tol)) {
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
  const size = existing ? existing.size : (16 + state.size * 1.4) / cam.z;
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
    const map = { p: 'pen', s: 'shape', e: 'eraser', v: 'select', t: 'text' };
    if (board.mathMode) map.m = 'math';
    if (e.key.toLowerCase() === 'h') {
      state.brush = 'highlighter';
      setTool('pen');
      refreshStyleUI();
    } else if (map[e.key.toLowerCase()]) setTool(map[e.key.toLowerCase()]);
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
document.querySelectorAll('.tool').forEach((b) =>
  b.addEventListener('click', () => {
    const t = b.dataset.tool;
    // tapping the active draw/shape tool again opens the style panel (Ziteboard-style)
    if (state.tool === t && (t === 'pen' || t === 'shape')) toggleStylePop();
    else {
      setTool(t);
      closeStylePop();
    }
  }),
);

/* =========================================================
   Style panel: brushes, size, opacity, color, shapes
   ========================================================= */
const stylePop = $('#stylePop');
const sizeRange = $('#sizeRange');
const opRange = $('#opRange');

function swatchCss(c) {
  return c === 'ink' ? 'conic-gradient(#18181b 0 50%, #f4f4f6 50% 100%)' : c;
}

function setColor(c) {
  state.color = c;
  if (state.selection.size) {
    checkpoint();
    for (const it of state.selection) {
      it.color = c;
      touch(it);
    }
    afterChange();
  } else if (!['pen', 'shape', 'text'].includes(state.tool)) {
    setTool('pen');
  }
  saveStyle();
  refreshStyleUI();
}

function buildStylePop() {
  const brushRow = $('#brushRow');
  for (const [key, label] of BRUSHES) {
    const b = document.createElement('button');
    b.className = 'icon-opt';
    b.dataset.brush = key;
    b.title = label;
    b.innerHTML = svgIcon(key) + `<span>${label}</span>`;
    b.addEventListener('click', () => {
      state.brush = key;
      setTool('pen');
      saveStyle();
      refreshStyleUI();
      closeStylePop();
    });
    brushRow.appendChild(b);
  }
  const solidRow = $('#solidRow');
  for (const [key, label] of SOLIDS) {
    const b = document.createElement('button');
    b.className = 'icon-opt';
    b.dataset.shape = 'solid:' + key;
    b.title = label + ' (drag to draw)';
    b.innerHTML = svgIcon(key) + `<span>${label}</span>`;
    b.addEventListener('click', () => {
      state.shapeKind = 'solid:' + key;
      setTool('shape');
      saveStyle();
      refreshStyleUI();
      closeStylePop();
    });
    solidRow.appendChild(b);
  }
  const shapeRow = $('#shapeRow');
  for (const [key, label] of SHAPES) {
    const b = document.createElement('button');
    b.className = 'icon-opt';
    b.dataset.shape = key;
    b.title = label;
    b.innerHTML = svgIcon(key) + `<span>${label}</span>`;
    b.addEventListener('click', () => {
      state.shapeKind = key;
      setTool('shape');
      saveStyle();
      refreshStyleUI();
      closeStylePop();
    });
    shapeRow.appendChild(b);
  }
  const grid = $('#swatchGrid');
  for (const c of PALETTE) {
    const b = document.createElement('button');
    b.className = 'sw';
    b.dataset.color = c;
    b.title = c === 'ink' ? 'Ink: black on light boards, white on dark' : c;
    b.style.background = swatchCss(c);
    b.addEventListener('click', () => setColor(c));
    grid.appendChild(b);
  }
  // custom color picker
  const custom = document.createElement('label');
  custom.className = 'sw custom';
  custom.title = 'Custom color';
  const input = document.createElement('input');
  input.type = 'color';
  input.value = '#3a6ea5';
  input.addEventListener('change', () => {
    const c = input.value;
    state.recents = [c, ...state.recents.filter((x) => x !== c)].slice(0, 6);
    setColor(c);
  });
  custom.appendChild(input);
  grid.appendChild(custom);

  sizeRange.addEventListener('input', () => {
    state.size = parseFloat(sizeRange.value);
    if (state.selection.size) {
      for (const it of state.selection) if (it.t === 'shape') { it.size = state.size / cam.z; touch(it); }
      scheduleSave();
      requestRender();
    }
    saveStyle();
    refreshStyleUI();
  });
  opRange.addEventListener('input', () => {
    state.opacity = parseInt(opRange.value, 10) / 100;
    if (state.selection.size) {
      for (const it of state.selection) if (it.t === 'ink' || it.t === 'shape') it.opacity = state.opacity;
      scheduleSave();
      requestRender();
    }
    saveStyle();
    refreshStyleUI();
  });
  $('#styleBtn').addEventListener('click', toggleStylePop);
  document.querySelectorAll('[data-conv]').forEach((b) =>
    b.addEventListener('click', () => {
      const k = CONV_KEY[b.dataset.conv];
      board[k] = board[k] !== true;
      if (k === 'mathAuto' && board[k]) board.mathMode = true;
      afterChange();
      refreshStyleUI();
      toast(`${b.textContent} ${board[k] ? 'on' : 'off'} for this board`);
    }));
  document.querySelectorAll('[data-measure]').forEach((b) =>
    b.addEventListener('click', () => {
      const m = measureOpts();
      m[b.dataset.measure] = !m[b.dataset.measure];
      board.measure = m;
      scheduleSave();
      refreshStyleUI();
      requestRender();
    }));
}

const CONV_KEY = { math: 'mathAuto', text: 'neatText', sketch: 'sketch3d' };
function refreshStyleUI() {
  // toolbar buttons mirror the current brush / shape
  $('#penTool').innerHTML = svgIcon(state.brush);
  $('#shapeTool').innerHTML = svgIcon(state.shapeKind.replace('solid:', ''));
  const dot = $('#styleBtn .style-dot');
  const d = clamp(6 + state.size * 0.55, 8, 24);
  dot.style.width = dot.style.height = d + 'px';
  dot.style.background = swatchCss(state.color);
  dot.style.opacity = Math.max(0.25, state.opacity);

  document.querySelectorAll('#brushRow .icon-opt').forEach((b) =>
    b.classList.toggle('active', b.dataset.brush === state.brush && state.tool !== 'shape'));
  document.querySelectorAll('#solidRow .icon-opt').forEach((b) =>
    b.classList.toggle('active', b.dataset.shape === state.shapeKind && state.tool === 'shape'));
  document.querySelectorAll('#shapeRow .icon-opt').forEach((b) =>
    b.classList.toggle('active', b.dataset.shape === state.shapeKind && state.tool === 'shape'));
  document.querySelectorAll('#swatchGrid .sw[data-color]').forEach((b) =>
    b.classList.toggle('active', b.dataset.color === state.color));

  const recent = $('#recentRow');
  recent.innerHTML = '';
  if (state.recents.length) {
    const lab = document.createElement('span');
    lab.textContent = 'Recent';
    recent.appendChild(lab);
    for (const c of state.recents) {
      const b = document.createElement('button');
      b.className = 'sw small' + (c === state.color ? ' active' : '');
      b.style.background = c;
      b.title = c;
      b.addEventListener('click', () => setColor(c));
      recent.appendChild(b);
    }
  }

  document.querySelectorAll('[data-measure]').forEach((b) => b.classList.toggle('on', !!measureOpts()[b.dataset.measure]));
  document.querySelectorAll('[data-conv]').forEach((b) => b.classList.toggle('on', board[CONV_KEY[b.dataset.conv]] === true));
  sizeRange.value = state.size;
  opRange.value = Math.round(state.opacity * 100);
  $('#sizeOut').textContent = (+state.size).toFixed(state.size % 1 ? 1 : 0);
  $('#opOut').textContent = Math.round(state.opacity * 100) + '%';
  drawBrushPreview();
}

function drawBrushPreview() {
  const c = $('#brushPreview');
  if (stylePop.classList.contains('hidden')) return;
  const w = c.clientWidth || 280;
  const h = c.clientHeight || 64;
  const r = window.devicePixelRatio || 1;
  c.width = w * r;
  c.height = h * r;
  const g = c.getContext('2d');
  g.setTransform(r, 0, 0, r, 0, 0);
  g.fillStyle = PAPERS[board.paper].color;
  g.fillRect(0, 0, w, h);
  const sample = { t: 'ink', brush: state.brush, color: state.color, size: state.size, opacity: state.opacity, pen: false, pts: [] };
  if (state.tool === 'shape' && state.shapeKind.startsWith('solid:')) {
    const so = makeSolid(state.shapeKind.slice(6), { x0: w / 2 - 26, y0: h / 2 - 22, x1: w / 2 + 26, y1: h / 2 + 22 }, { color: state.color, size: 2 });
    drawSolid(g, so);
    return;
  }
  if (state.tool === 'shape') {
    const s = shapePoints(state.shapeKind, [w / 2 - 50, h / 2 - 20], [w / 2 + 50, h / 2 + 20]);
    drawItem(g, { t: 'shape', kind: state.shapeKind, color: state.color, size: Math.min(state.size, 14), opacity: state.opacity, ...s });
    return;
  }
  for (let i = 0; i <= 60; i++) {
    const t = i / 60;
    const x = 24 + t * (w - 48);
    const y = h / 2 + Math.sin(t * Math.PI * 2) * (h * 0.22);
    sample.pts.push([x, y, 0.5]);
  }
  sample.size = Math.min(state.size, 16);
  const p = outlinePath(getStroke(sample.pts, strokeOptions(sample, true)));
  if (p) fillInk(g, sample, p);
}

// the panel opens beside the toolbar, on whichever side has room
function positionStylePop() {
  const tb = $('#toolbar').getBoundingClientRect();
  const btn = $('#styleBtn').getBoundingClientRect();
  const pw = stylePop.offsetWidth || 300;
  const ph = stylePop.offsetHeight || 440;
  const right = tb.right + 12 + pw < viewW - 10;
  stylePop.style.left = (right ? tb.right + 12 : Math.max(10, tb.left - pw - 12)) + 'px';
  stylePop.style.top = clamp(btn.top + btn.height / 2 - ph / 2, 10, viewH - ph - 10) + 'px';
}

// drag the toolbar anywhere; it remembers where you put it
(() => {
  const tb = $('#toolbar');
  const grip = $('#toolbarGrip');
  const place = (x, y) => {
    const r = tb.getBoundingClientRect();
    tb.classList.add('placed');
    tb.style.left = clamp(x, 6, window.innerWidth - r.width - 6) + 'px';
    tb.style.top = clamp(y, 6, window.innerHeight - r.height - 6) + 'px';
  };
  if (prefs.toolbarPos) requestAnimationFrame(() => place(prefs.toolbarPos[0], prefs.toolbarPos[1]));
  let start = null;
  grip.addEventListener('pointerdown', (e) => {
    const r = tb.getBoundingClientRect();
    start = { x: e.clientX, y: e.clientY, left: r.left, top: r.top };
    grip.setPointerCapture(e.pointerId);
    closeStylePop();
  });
  grip.addEventListener('pointermove', (e) => {
    if (!start) return;
    place(start.left + e.clientX - start.x, start.top + e.clientY - start.y);
  });
  grip.addEventListener('pointerup', () => {
    if (!start) return;
    start = null;
    const r = tb.getBoundingClientRect();
    prefs.toolbarPos = [r.left, r.top];
    savePrefs();
  });
  grip.addEventListener('dblclick', () => {
    // double-tap the grip to snap back to the left edge
    tb.classList.remove('placed');
    tb.style.left = tb.style.top = '';
    delete prefs.toolbarPos;
    savePrefs();
  });
  window.addEventListener('resize', () => {
    if (prefs.toolbarPos) place(prefs.toolbarPos[0], prefs.toolbarPos[1]);
  });
})();
function toggleStylePop() {
  if (stylePop.classList.contains('hidden')) {
    stylePop.classList.remove('hidden');
    positionStylePop();
    refreshStyleUI();
  } else closeStylePop();
}
function closeStylePop() {
  stylePop.classList.add('hidden');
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
  for (const it of b.items) if (it.t === 'image') drawItem(g, it);
  for (const it of b.items) if (it.t !== 'image') drawItem(g, it);
  board = prevBoard;
  return c;
}

const HOME_ICONS = {
  rename: '<path d="M4 20h4L19 9l-4-4L4 16z"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 00-1-1H5a1 1 0 00-1 1v10a1 1 0 001 1h3"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
};
function timeAgo(t) {
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return 'Just now';
  if (s < 3600) return Math.floor(s / 60) + 'm ago';
  if (s < 86400) return Math.floor(s / 3600) + 'h ago';
  if (s < 86400 * 7) return Math.floor(s / 86400) + 'd ago';
  return new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function renderHome() {
  const grid = $('#homeGrid');
  const q = $('#homeSearch').value.trim().toLowerCase();
  grid.innerHTML = '';
  const sorted = [...db.boards].sort((a, b) => b.updated - a.updated).filter((b) => !q || b.name.toLowerCase().includes(q));
  $('#homeCount').textContent = db.boards.length ? db.boards.length + (db.boards.length === 1 ? ' board' : ' boards') : '';

  if (!q) {
    const add = document.createElement('button');
    add.className = 'card card-new';
    add.innerHTML = '<span class="plus">+</span><span>New board</span>';
    add.addEventListener('click', () => openBoardDialog(null));
    grid.appendChild(add);
  }
  for (const b of sorted) {
    const card = document.createElement('div');
    card.className = 'card';
    const th = document.createElement('div');
    th.className = 'card-thumb';
    th.appendChild(thumbnail(b, 320, 200));
    const foot = document.createElement('div');
    foot.className = 'card-foot';
    const meta = document.createElement('div');
    meta.className = 'card-meta';
    const name = document.createElement('b');
    name.textContent = b.name;
    const when = document.createElement('small');
    when.textContent = timeAgo(b.updated);
    meta.append(name, when);
    const acts = document.createElement('div');
    acts.className = 'card-acts';
    const mk = (icon, title, fn) => {
      const btn = document.createElement('button');
      btn.title = title;
      btn.innerHTML = `<svg viewBox="0 0 24 24">${HOME_ICONS[icon]}</svg>`;
      btn.addEventListener('click', (e) => { e.stopPropagation(); fn(); });
      acts.appendChild(btn);
    };
    mk('rename', 'Rename', () => {
      const input = document.createElement('input');
      input.className = 'card-rename';
      input.value = b.name;
      name.replaceWith(input);
      input.focus();
      input.select();
      const done = () => {
        b.name = input.value.trim() || b.name;
        b.updated = Date.now();
        queueCloudPush(b);
        dirty = true;
        saveNow();
        if (b.id === board.id) applyBoardChrome();
        renderHome();
      };
      input.addEventListener('click', (e) => e.stopPropagation());
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') input.blur(); if (e.key === 'Escape') { input.value = b.name; input.blur(); } });
      input.addEventListener('blur', done);
    });
    mk('copy', 'Duplicate', () => {
      const c = JSON.parse(JSON.stringify(b));
      c.id = uid();
      c.name = b.name + ' copy';
      c.updated = Date.now();
      db.boards.push(c);
      dirty = true;
      saveNow();
      renderHome();
    });
    mk('trash', 'Delete', () => {
      if (!confirm(`Delete “${b.name}”? This can’t be undone.`)) return;
      try { localStorage.removeItem(HIST_PREFIX + b.id); } catch { /* ignore */ }
      deleteCloudBoard(b);
      db.boards = db.boards.filter((x) => x.id !== b.id);
      if (b.id === board.id) {
        if (db.boards.length) switchBoard(db.boards[0].id);
        else { board = newBoard(); cam = board.cam; db.current = null; }
      }
      dirty = true;
      saveNow();
      renderHome();
    });
    foot.append(meta, acts);
    card.append(th, foot);
    card.addEventListener('click', () => {
      switchBoard(b.id);
      closeHome();
    });
    grid.appendChild(card);
  }
  if (q && !sorted.length) {
    const none = document.createElement('p');
    none.className = 'home-empty';
    none.textContent = 'No boards match “' + q + '”';
    grid.appendChild(none);
  }
}

function switchBoard(id) {
  if (sim) stopSim(false);
  closeTextEditor();
  closeMathPanel();
  dirty = true;
  saveNow();
  snapshot(board, '', true);
  closeHistory();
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
  board.opened = true;
  if (board.needsFit) { delete board.needsFit; fitAll(); }
  requestRender();
  store(LS_BOARDS, db);
  joinRoom();
}

function applyBoardChrome() {
  $('#boardName').textContent = board.name;
  document.title = board.name + ' · Slatenest';
  const dark = isDarkPaper();
  document.querySelector('meta[name="theme-color"]').content = PAPERS[board.paper].color;
  document.body.style.background = PAPERS[board.paper].color;
  document.body.classList.toggle('dark-paper', dark);
  $('#mathTool').classList.toggle('hidden', !board.mathMode);
  if (typeof warmLocalReader === 'function') warmLocalReader();
  if (!board.mathMode && state.tool === 'math') setTool('pen');
  if (!board.mathMode) closeMathPanel();
}

function openHome() {
  if (typeof leaveRoom === 'function') leaveRoom();
  if (sim) stopSim(false);
  closeHistory();
  snapshot(board, '', true);
  closeTextEditor();
  closeMathPanel();
  closeStylePop();
  dirty = true;
  saveNow();
  $('#homeSearch').value = '';
  renderHome();
  document.body.classList.add('on-home');
  $('#home').classList.remove('hidden');
}
function closeHome() {
  $('#home').classList.add('hidden');
  document.body.classList.remove('on-home');
  requestRender();
  if (!prefs.tourDone) setTimeout(showTour, 250);
}
$('#boardsBtn').addEventListener('click', openHome);
$('#homeSearch').addEventListener('input', renderHome);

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
  const src = target || { name: '', bg: 'grid', paper: 'white', snap: 'auto', infinite: true, gridSnap: false, mathMode: true, mathAuto: false, neatText: false, sketch3d: false, geoMarks: true };
  draft = { bg: src.bg, paper: src.paper };
  $('#boardDialogTitle').textContent = target ? 'Board settings' : 'New board';
  $('#boardOkBtn').textContent = target ? 'Save' : 'Create';
  boardForm.name.value = target ? target.name : '';
  boardForm.snap.value = src.snap;
  boardForm.infinite.checked = src.infinite;
  boardForm.gridSnap.checked = src.gridSnap;
  boardForm.mathMode.checked = !!src.mathMode;
  boardForm.mathAuto.checked = src.mathAuto === true;
  boardForm.neatText.checked = src.neatText === true;
  boardForm.sketch3d.checked = src.sketch3d === true;
  boardForm.geoMarks.checked = src.geoMarks !== false;
  buildBoardChips();
  boardDialog.showModal();
}

boardDialog.addEventListener('close', () => {
  if (boardDialog.returnValue !== 'ok') return;
  const values = {
    name: boardForm.name.value.trim() || 'Untitled board',
    bg: draft.bg,
    paper: draft.paper,
    snap: boardForm.snap.value || 'auto',
    infinite: boardForm.infinite.checked,
    gridSnap: boardForm.gridSnap.checked,
    mathMode: boardForm.mathMode.checked,
    mathAuto: boardForm.mathAuto.checked,
    neatText: boardForm.neatText.checked,
    sketch3d: boardForm.sketch3d.checked,
    geoMarks: boardForm.geoMarks.checked,
  };
  if (editingBoard) {
    Object.assign(editingBoard, values);
    if (!editingBoard.infinite) {
      const [lo, hi] = zoomLimits();
      cam.z = clamp(cam.z, lo, hi);
    }
    applyBoardChrome();
    scheduleSave();
    queueCloudPush(board);
    requestRender();
  } else {
    const b = newBoard(values);
    b.cam = { x: viewW / 2, y: viewH / 2, z: 1 };
    db.boards.push(b);
    switchBoard(b.id);
    closeHome();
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
  getSupa().then(updateAccountUI);
  settingsForm.input.value = prefs.input;
  settingsForm.smoothing.value = prefs.smoothing;
  settingsForm.mathUrl.value = prefs.mathUrl;
  settingsForm.reader.value = prefs.reader || 'hybrid';
  settingsForm.scribbleErase.checked = prefs.scribbleErase !== false;
  settingsForm.mathKey.value = prefs.mathKey;
  syncSmoothLabel();
  settingsDialog.showModal();
});
settingsForm.smoothing.addEventListener('input', syncSmoothLabel);
settingsDialog.addEventListener('close', () => {
  prefs.input = settingsForm.input.value || 'auto';
  prefs.smoothing = parseFloat(settingsForm.smoothing.value);
  prefs.mathUrl = settingsForm.mathUrl.value.trim();
  prefs.reader = settingsForm.reader.value || 'hybrid';
  prefs.scribbleErase = settingsForm.scribbleErase.checked;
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
  const s = Math.min(900 / w, 400 / h, 2); // small image = faster read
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

async function callAI(payload, ok) {
  const custom = (prefs.mathUrl || '').trim();
  const url = custom || DEFAULT_MATH_URL;
  const key = custom ? (prefs.mathKey || '').trim() : DEFAULT_MATH_KEY;
  try {
    const headers = { 'Content-Type': 'application/json' };
    if (key) { headers.Authorization = 'Bearer ' + key; headers.apikey = key; }
    const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(payload) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.error) throw new Error(/POST only|Send \{/.test(data.error || '') ? 'The AI needs an update: redeploy the read-math function from the repo' : data.error || 'HTTP ' + res.status);
    if (!ok(data)) throw new Error('The AI needs an update: redeploy the read-math function from the repo');
    return data;
  } catch (e) {
    return { error: e.message === 'Failed to fetch' ? 'Couldn’t reach the AI, check your internet' : e.message || String(e) };
  }
}
async function callMathFn(payload) {
  const custom = (prefs.mathUrl || '').trim();
  const url = custom || DEFAULT_MATH_URL;
  const key = custom ? (prefs.mathKey || '').trim() : DEFAULT_MATH_KEY;
  try {
    const headers = { 'Content-Type': 'application/json' };
    if (key) { headers.Authorization = 'Bearer ' + key; headers.apikey = key; }
    const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(payload) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.error) throw new Error(data.error || 'HTTP ' + res.status);
    if (!Array.isArray(data.steps)) throw new Error('The AI needs an update: redeploy the read-math function from the repo');
    return data;
  } catch (e) {
    return { error: e.message === 'Failed to fetch' ? 'Couldn’t reach the AI, check your internet' : e.message || String(e) };
  }
}

async function readHandwriting(image, mode = 'lasso') {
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
    const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify({ image, mode, reference: handReference() || undefined }) });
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
  const mode = prefs.reader || 'hybrid';
  setMathStatus('Reading your handwriting…');
  $('#mpRetry').disabled = true;
  let typedByUser = false;
  const onType = () => (typedByUser = true);
  mpLatex.addEventListener('input', onType, { once: true });
  const alive = () => mathSession === session;

  // 1) instant on-device read
  let local = null;
  if (mode !== 'ai') {
    local = await readLocal(session.strokes);
    if (!alive()) return;
    if (local && !typedByUser) {
      mpLatex.value = local;
      updateMathPreview();
      setMathStatus(mode === 'local' ? 'Check it, fix anything, then Convert ✨' : 'Instant read ⚡ AI is double-checking…');
    }
  }
  // 2) AI read (the accurate one)
  if (mode !== 'local') {
    const res = await readHandwriting(rasterizeStrokes(session.strokes));
    if (!alive()) return;
    if (res.latex && !/^none$/i.test(res.latex.trim())) {
      const ai = res.latex.trim();
      if (!typedByUser) {
        const changed = local && ai !== local;
        mpLatex.value = ai;
        setMathStatus(local ? (changed ? 'AI double-checked ✓ and fixed it' : 'AI double-checked ✓') : 'Check it, fix anything, then Convert ✨');
      }
    } else if (!local) {
      if (res.error === 'nourl') {
        setMathStatus('Type the math below.');
        mpLatex.focus();
      } else {
        setMathStatus('Couldn’t read it' + (res.error ? ' (' + res.error + ')' : '') + '. Type it below or tap Read again.', true);
      }
    } else if (!typedByUser) {
      setMathStatus('Instant read ⚡ (AI check unavailable). Fix anything, then Convert');
    }
  } else if (!local) {
    setMathStatus('Couldn’t read it on this device. Type it below or tap Read again.', true);
  }
  mpLatex.removeEventListener('input', onType);
  $('#mpRetry').disabled = false;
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
   On-device math reader (ink-on / CoMER, runs in the browser)
   ========================================================= */
const LOCAL_MODEL_DIR = 'models/comer/';
const ORT_DIST = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.24.2/dist/';
let localReader = null;
let localLoading = null;
let localFailed = false;

function loadLocalReader() {
  if (localReader) return Promise.resolve(localReader);
  if (localFailed) return Promise.resolve(null);
  if (!localLoading) {
    localLoading = (async () => {
      try {
        const ink = await import('./vendor/ink-on/core.js');
        const ort = await import('onnxruntime-web');
        // GitHub Pages can't enable multi-threading, so use 1 thread unless the page is isolated
        ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 2) : 1;
        ort.env.wasm.wasmPaths = ORT_DIST;
        const vocab = await ink.loadVocab(LOCAL_MODEL_DIR + 'vocab.json');
        const engine = new ink.InferenceEngine({
          encoderUrl: LOCAL_MODEL_DIR + 'encoder_int8.onnx',
          decoderUrl: LOCAL_MODEL_DIR + 'decoder_int8.onnx',
          beamWidth: 3,
          executionProvider: 'wasm',
        });
        await engine.init();
        localReader = { ink, engine, vocab };
        return localReader;
      } catch (e) {
        console.warn('On-device math reader unavailable:', e);
        localFailed = true;
        return null;
      }
    })();
  }
  return localLoading;
}

// strokes → LaTeX on this device (≈1s), or null
async function readLocal(items) {
  const r = await loadLocalReader();
  if (!r) return null;
  const inks = items.filter((it) => it.t === 'ink' && it.pts.length);
  if (!inks.length) return null;
  const bb = strokesBounds(inks);
  // normalize so the writing is ~120px tall, matching the model's training data
  const s = 120 / Math.max(bb.y1 - bb.y0, 1);
  const strokes = inks.map((it) => ({
    points: it.pts.map((p) => ({ x: (p[0] - bb.x0) * s + 10, y: (p[1] - bb.y0) * s + 10 })),
    lineWidth: 3,
  }));
  try {
    if (!r.ink.isStrokeMeaningful(strokes)) return null;
    const res = await r.engine.recognize(r.ink.preprocessStrokes(strokes), r.vocab, 'auto');
    const latex = (res.latex || '').trim();
    return latex || null;
  } catch (e) {
    console.warn('On-device read failed:', e);
    return null;
  }
}

// warm the model up in the background when math mode is in use
function warmLocalReader() {
  if (!board.mathMode || prefs.reader === 'ai') return;
  const go = () => loadLocalReader();
  if ('requestIdleCallback' in window) requestIdleCallback(go, { timeout: 4000 });
  else setTimeout(go, 1500);
}

/* =========================================================
   Auto math: pause after writing → handwriting becomes math
   ========================================================= */
let pendingInk = [];
let autoTimer = null;
let autoBusy = null; // { bounds } while the reader works

const autoMathOn = () => board.mathAuto === true;
const neatOn = () => board.neatText === true;
function queueAutoMath(item) {
  if (!autoMathOn() && !neatOn()) return;
  if (item.t !== 'ink' || isHighlighter(item)) return;
  if (looksLikeShape(item) || isDiagramStroke(item)) return;
  // a stroke far away from the current group starts a new group
  if (pendingInk.length) {
    const g = strokesBounds(pendingInk);
    const b = itemBounds(item);
    const lineH = Math.max(g.y1 - g.y0, 40 / cam.z);
    const far = b.x0 > g.x1 + lineH * 2.5 || b.x1 < g.x0 - lineH * 2.5 || b.y0 > g.y1 + lineH * 1.2 || b.y1 < g.y0 - lineH * 1.2;
    if (far) {
      const prev = pendingInk;
      pendingInk = [];
      autoConvert(prev);
    }
  }
  pendingInk.push(item);
  clearTimeout(autoTimer);
  autoTimer = setTimeout(() => {
    const group = pendingInk;
    pendingInk = [];
    autoConvert(group);
  }, 1000);
}

// long straight strokes touching a shape are part of a drawing (cube edges, a cone's sides…)
function isDiagramStroke(item) {
  const pts = item.pts;
  if (pts.length < 2) return false;
  const a = pts[0], b = pts[pts.length - 1];
  const chord = dist(a, b);
  let len = 0;
  for (let i = 1; i < pts.length; i++) len += dist(pts[i - 1], pts[i]);
  if (chord * cam.z < 55 || chord / Math.max(len, 1) < 0.9) return false;
  const ib = itemBounds(item);
  const pad = 14 / cam.z;
  return board.items.some((it) => (it.t === 'shape' || it.t === 'solid') && (() => {
    const b2 = itemBounds(it);
    return !(ib.x1 < b2.x0 - pad || ib.x0 > b2.x1 + pad || ib.y1 < b2.y0 - pad || ib.y0 > b2.y1 + pad);
  })());
}
// the instant (on-device) read only counts as math if it looks like math;
// plain letters wait for the AI to say whether they're words
function looksMathy(latex) {
  return /[0-9=+\-^_<>/|()\[\]]|\\(frac|sqrt|int|sum|pi|theta|cdot|times|div|le|ge|neq|alpha|beta|infty|lim|log|sin|cos|tan)/.test(latex);
}
function placeText(group, text) {
  const b = strokesBounds(group);
  const lines = text.split(/\n|\\\\/).map((l) => l.trim()).filter(Boolean);
  const lineH = (b.y1 - b.y0) / Math.max(lines.length, 1);
  const item = {
    t: 'text', text: lines.join('\n'), x: b.x0, y: b.y0,
    size: clamp(lineH * 0.62, 12 / cam.z, 400), color: group[0].color || 'ink', id: uid(),
  };
  checkpoint();
  board.items = board.items.filter((it) => !group.includes(it));
  board.items.push(item);
  touch(item);
  item.y = (b.y0 + b.y1) / 2 - (lines.length * item.size * 1.25) / 2;
  touch(item);
  afterChange();
  return item;
}

function looksLikeShape(item) {
  const bb = boundsOf(item.pts);
  if (Math.max(bb.x1 - bb.x0, bb.y1 - bb.y0) * cam.z < 90) return false;
  const r = recognize(item.pts);
  return !!(r && r.closed);
}
// a single big loop read as 0 / o is a circle, not math
const isLoneLoop = (group, latex) => group.length === 1 && /^\s*(0|o|O|\\circ|\\bigcirc)\s*$/.test(latex) &&
  Math.max(...(() => { const b = strokesBounds(group); return [b.x1 - b.x0, b.y1 - b.y0]; })()) * cam.z > 50;

async function isRenderable(latex) {
  const MJ = await loadMathJax();
  if (!MJ) return true;
  try { texToSvg(MJ, latex); return true; } catch { return false; }
}

function placeMath(group, latex) {
  const bounds = strokesBounds(group);
  checkpoint();
  const ink = group[0];
  const item = {
    t: 'math', latex, x: bounds.x0, y: bounds.y0,
    size: clamp((bounds.y1 - bounds.y0) / 1.6, 14 / cam.z, 600),
    color: ink.color || 'ink',
  };
  board.items = board.items.filter((it) => !group.includes(it));
  board.items.push(item);
  const [, h] = mathSize(item);
  item.y = (bounds.y0 + bounds.y1) / 2 - h / 2;
  touch(item);
  afterChange();
  return item;
}

async function autoConvert(group) {
  group = group.filter((it) => board.items.includes(it));
  if (!group.length) return;
  const mode = prefs.reader || 'hybrid';
  const boardAtStart = board;
  const stillThere = () => board === boardAtStart && group.every((it) => board.items.includes(it));
  autoBusy = { bounds: strokesBounds(group) };
  requestRender();

  // start the AI read right away (in parallel with the instant one)
  const aiPromise = mode === 'local' ? null : readHandwriting(rasterizeStrokes(group), 'auto');

  // 1) instant on-device read: convert right away only if it clearly looks like math
  let item = null;
  if (mode !== 'ai' && autoMathOn()) {
    const local = await readLocal(group);
    const sure = local && (looksMathy(local) || (mode === 'local' && /^[a-zA-Z]{1,2}$/.test(local.trim())));
    if (sure && !isLoneLoop(group, local) && stillThere() && (await isRenderable(local)) && stillThere()) {
      item = placeMath(group, local);
      autoBusy = null;
      requestRender();
      showMathChip(item, group);
    }
  }
  if (!aiPromise) {
    autoBusy = null;
    requestRender();
    return;
  }

  // 2) the AI decides: math, words, or a drawing
  const res = await aiPromise;
  autoBusy = null;
  requestRender();
  if (board !== boardAtStart) return;
  const ai = res.latex ? res.latex.trim() : '';
  if (!ai) {
    if (!item && res.error && !autoConvert.warned) {
      autoConvert.warned = true;
      toast('Handwriting reader unavailable (' + res.error + ')');
    }
    return;
  }
  const words = ai.match(/^TEXT:\s*([\s\S]*)$/i);
  const drawing = /^none$/i.test(ai);
  const putInkBack = () => {
    board.items = board.items.filter((it) => it !== item);
    board.items.push(...group);
    afterChange();
    hideMathChip();
  };
  if (item) {
    if (!board.items.includes(item)) return; // user already deleted/changed it
    if (words) {
      putInkBack();
      if (neatOn() && words[1].trim() && stillThere()) showMathChip(placeText(group, words[1].trim()), group);
      return;
    }
    if (drawing) return putInkBack();
    if (ai !== item.latex && (await isRenderable(ai))) {
      item.latex = ai;
      touch(item);
      afterChange();
    }
    return;
  }
  if (!stillThere()) return;
  if (words) {
    if (neatOn() && words[1].trim()) showMathChip(placeText(group, words[1].trim()), group);
    return;
  }
  if (drawing || !autoMathOn() || isLoneLoop(group, ai) || !(await isRenderable(ai)) || !stillThere()) return;
  showMathChip(placeMath(group, ai), group);
}

const mathChip = $('#mathChip');
let chipItem = null;
let chipTimer = null;
let chipGroup = null;
function showMathChip(item, group = null) {
  chipItem = item;
  chipGroup = group;
  $('#chipGraph').classList.toggle('hidden', item.t !== 'math');
  $('#chipUndo').classList.toggle('hidden', !group);
  placeMathChip();
  mathChip.classList.remove('hidden');
  clearTimeout(chipTimer);
  chipTimer = setTimeout(hideMathChip, 6000);
}
function placeMathChip() {
  if (!chipItem) return;
  const b = itemBounds(chipItem);
  const [x, y] = toScreen(b.x1, b.y0);
  mathChip.style.left = clamp(x + 10, 8, viewW - 190) + 'px';
  mathChip.style.top = clamp(y - 6, 70, viewH - 120) + 'px';
}
function hideMathChip() {
  chipItem = null;
  chipGroup = null;
  mathChip.classList.add('hidden');
}
$('#chipGraph').addEventListener('click', () => {
  if (chipItem && chipItem.t === 'math') { setGraphLink(null); openGraph(chipItem.latex); }
  hideMathChip();
});
$('#chipUndo').addEventListener('click', () => {
  if (chipItem && chipGroup && board.items.includes(chipItem)) {
    checkpoint();
    const at = board.items.indexOf(chipItem);
    board.items.splice(at, 1, ...chipGroup.filter((g) => !board.items.includes(g)));
    state.selection.clear();
    afterChange();
  }
  hideMathChip();
});
// "3D" in the selection menu: turn a flat shape into a solid (or switch solid type)
function selectedFor3D() {
  const only = state.selection.size === 1 ? [...state.selection][0] : null;
  if (!only) return null;
  if (only.t === 'solid') return only;
  if (only.t === 'shape' && only.closed) return only;
  return null;
}
$('#sel3dBtn').addEventListener('click', () => {
  const it = selectedFor3D();
  if (!it) return;
  const pick = $('#solidPick');
  pick.innerHTML = '';
  for (const [key, label] of SOLIDS) {
    const b = document.createElement('button');
    b.className = 'icon-opt' + ((it.t === 'solid' ? it.kind : guessSolidFor(it)) === key ? ' active' : '');
    b.innerHTML = svgIcon(key) + `<span>${label}</span>`;
    b.addEventListener('click', () => {
      checkpoint();
      let so;
      if (it.t === 'solid') {
        it.kind = key;
        if (key === 'sphere') it.dims = { w: it.dims.w, h: it.dims.w, d: it.dims.w };
        touch(it);
        so = it;
      } else {
        so = makeSolid(key, boundsOf(it.pts), it);
        board.items[board.items.indexOf(it)] = so;
      }
      state.selection = new Set([so]);
      if (state.tool !== 'select') setTool('select');
      state.selection = new Set([so]);
      pick.classList.add('hidden');
      afterChange();
    });
    pick.appendChild(b);
  }
  const r = $('#selMenu').getBoundingClientRect();
  pick.classList.remove('hidden');
  pick.style.left = clamp(r.left + r.width / 2 - pick.offsetWidth / 2, 8, viewW - pick.offsetWidth - 8) + 'px';
  pick.style.top = (r.bottom + 8) + 'px';
});

$('#selGraphBtn').addEventListener('click', () => {
  const only = [...state.selection][0];
  if (only && only.t === 'math') { setGraphLink(null); openGraph(only.latex); }
  else if (only && only.t === 'graph') openGraphForItem(only);
});

/* =========================================================
   Graphing calculator (floating, pin-able)
   ========================================================= */
const graphEl = $('#graph');
const gCanvas = $('#graphCanvas');
const GRAPH_COLORS = ['#3a6ea5', '#c8553d', '#6a994e', '#5e548e', '#e08e45', '#2a9d8f'];
let graphPinned = false;
let gView = { cx: 0, cy: 0, scale: 40 }; // px per unit
let gExprs = [];

// LaTeX (or plain typing) → math.js syntax
function latexToMath(src) {
  let t = String(src)
    .replace(/\\left|\\right|\\displaystyle/g, '')
    .replace(/\\[,;:! ]|\\quad|\\qquad/g, ' ')
    .replace(/\\cdot|\\times/g, '*')
    .replace(/\\div/g, '/')
    .replace(/\\pi/g, 'pi')
    .replace(/\\theta/g, 'theta')
    .replace(/\\infty/g, 'Infinity')
    .replace(/\\ln/g, 'log')
    .replace(/\\log/g, 'log10')
    .replace(/\\(arcsin|arccos|arctan)/g, (m, f) => 'a' + f.slice(3))
    .replace(/\\(sin|cos|tan|sec|csc|cot|exp|abs)/g, '$1')
    .replace(/\\operatorname\{([^}]*)\}/g, '$1')
    .replace(/_\{[^{}]*\}|_[A-Za-z0-9]/g, '');
  for (let i = 0; i < 20; i++) {
    const before = t;
    t = t
      .replace(/\\[dt]?frac\{([^{}]*)\}\{([^{}]*)\}/g, '(($1)/($2))')
      .replace(/\\sqrt\[([^\]]*)\]\{([^{}]*)\}/g, 'nthRoot(($2),($1))')
      .replace(/\\sqrt\{([^{}]*)\}/g, 'sqrt($1)')
      .replace(/\^\{([^{}]*)\}/g, '^($1)')
      .replace(/\|([^|]*)\|/g, 'abs($1)');
    if (t === before) break;
  }
  t = t.replace(/[{}]/g, (b) => (b === '{' ? '(' : ')')).replace(/\\/g, '');
  // "sin x" → "sin(x)"
  t = t.replace(/\b(asin|acos|atan|sin|cos|tan|sec|csc|cot|log10|log|sqrt|exp|abs)\s+([a-z0-9.]+)/g, '$1($2)');
  return t.trim();
}

// one source line → curves to draw
function compileExpr(src) {
  const m = window.math;
  const s = latexToMath(src);
  if (!s) return [];
  const parts = s.split('=');
  const mk = (e) => {
    const code = m.compile(e);
    return (x) => {
      const v = code.evaluate({ x });
      return typeof v === 'number' ? v : NaN;
    };
  };
  if (parts.length === 1) return [{ f: mk(s) }];
  if (parts.length !== 2) throw new Error('Too many = signs');
  const [l, r] = parts.map((p) => p.trim());
  if (/^y$/.test(l) || /^[a-z]\(x\)$/.test(l)) return [{ f: mk(r) }];
  if (/^y$/.test(r)) return [{ f: mk(l) }];
  // an equation in x: plot both sides, where they cross = the solutions
  return [{ f: mk(l) }, { f: mk(r), dashed: true }];
}

function niceStep(raw) {
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const n = raw / p;
  return (n < 1.5 ? 1 : n < 3.5 ? 2 : n < 7.5 ? 5 : 10) * p;
}
const fmtNum = (v) => +v.toPrecision(10) + '';

function drawGraph() {
  if (graphEl.classList.contains('hidden')) return;
  const w = gCanvas.clientWidth;
  const h = gCanvas.clientHeight;
  const r = window.devicePixelRatio || 1;
  if (gCanvas.width !== Math.round(w * r) || gCanvas.height !== Math.round(h * r)) {
    gCanvas.width = Math.round(w * r);
    gCanvas.height = Math.round(h * r);
  }
  const g = gCanvas.getContext('2d');
  g.setTransform(r, 0, 0, r, 0, 0);
  renderGraph(g, w, h, gView, gExprs);
  syncLinkedGraph();
}

// draws a graph into any context: (0,0)-(w,h) in that context's units
function renderGraph(g, w, h, view, exprs) {
  g.fillStyle = '#fff';
  g.fillRect(0, 0, w, h);
  const { cx, cy, scale } = view;
  const sx = (x) => w / 2 + (x - cx) * scale;
  const sy = (y) => h / 2 - (y - cy) * scale;
  const xMin = cx - w / 2 / scale, xMax = cx + w / 2 / scale;
  const yMin = cy - h / 2 / scale, yMax = cy + h / 2 / scale;

  // grid
  const step = niceStep(70 / scale);
  g.lineWidth = 1;
  g.font = '10.5px ' + getComputedStyle(document.body).fontFamily;
  for (let x = Math.ceil(xMin / (step / 5)) * (step / 5); x <= xMax; x += step / 5) {
    const major = Math.abs(x / step - Math.round(x / step)) < 1e-6;
    g.strokeStyle = major ? 'rgba(24,24,27,0.1)' : 'rgba(24,24,27,0.04)';
    g.beginPath(); g.moveTo(Math.round(sx(x)) + 0.5, 0); g.lineTo(Math.round(sx(x)) + 0.5, h); g.stroke();
  }
  for (let y = Math.ceil(yMin / (step / 5)) * (step / 5); y <= yMax; y += step / 5) {
    const major = Math.abs(y / step - Math.round(y / step)) < 1e-6;
    g.strokeStyle = major ? 'rgba(24,24,27,0.1)' : 'rgba(24,24,27,0.04)';
    g.beginPath(); g.moveTo(0, Math.round(sy(y)) + 0.5); g.lineTo(w, Math.round(sy(y)) + 0.5); g.stroke();
  }
  // axes + labels
  g.strokeStyle = 'rgba(24,24,27,0.55)';
  g.lineWidth = 1.2;
  g.beginPath();
  g.moveTo(sx(0), 0); g.lineTo(sx(0), h);
  g.moveTo(0, sy(0)); g.lineTo(w, sy(0));
  g.stroke();
  g.fillStyle = 'rgba(24,24,27,0.5)';
  g.textAlign = 'center';
  g.textBaseline = 'top';
  const ly = clamp(sy(0) + 4, 4, h - 14);
  for (let x = Math.ceil(xMin / step) * step; x <= xMax; x += step) {
    if (Math.abs(x) > step / 2) g.fillText(fmtNum(x), sx(x), ly);
  }
  g.textAlign = 'right';
  g.textBaseline = 'middle';
  const lx = clamp(sx(0) - 4, 22, w - 4);
  for (let y = Math.ceil(yMin / step) * step; y <= yMax; y += step) {
    if (Math.abs(y) > step / 2) g.fillText(fmtNum(y), lx, sy(y));
  }

  // curves
  const n = Math.ceil(w * 1.5);
  for (const ex of exprs) {
    ex.dots = [];
    if (!ex.curves) continue;
    ex.curves.forEach((cv, ci) => {
      g.strokeStyle = ex.color;
      g.lineWidth = 2.2;
      g.setLineDash(cv.dashed ? [6, 5] : []);
      g.beginPath();
      let pen = false;
      let prevY = null;
      const ys = [];
      for (let i = 0; i <= n; i++) {
        const x = xMin + ((xMax - xMin) * i) / n;
        let y;
        try { y = cv.f(x); } catch { y = NaN; }
        ys.push(y);
        const py = sy(y);
        const ok = isFinite(y) && Math.abs(py) < h * 20;
        const jump = prevY !== null && Math.abs(py - prevY) > h * 2;
        if (ok && pen && !jump) g.lineTo(sx(x), py);
        else if (ok) g.moveTo(sx(x), py);
        pen = ok;
        prevY = ok ? py : null;
      }
      g.stroke();
      g.setLineDash([]);
      cv.samples = ys;
      // x-intercepts of single curves
      if (ex.curves.length === 1) {
        for (let i = 1; i <= n; i++) {
          const a = ys[i - 1], b = ys[i];
          if (isFinite(a) && isFinite(b) && (a === 0 || a * b < 0) && Math.abs(a - b) < (yMax - yMin)) {
            const x = xMin + ((xMax - xMin) * (i - 1 + a / (a - b))) / n;
            ex.dots.push([x, 0]);
          }
        }
      }
      void ci;
    });
    // both sides of an equation: mark where they meet (the solutions)
    if (ex.curves && ex.curves.length === 2 && ex.curves[0].samples && ex.curves[1].samples) {
      const A = ex.curves[0].samples, B = ex.curves[1].samples;
      for (let i = 1; i <= n; i++) {
        const d0 = A[i - 1] - B[i - 1], d1 = A[i] - B[i];
        if (isFinite(d0) && isFinite(d1) && (d0 === 0 || d0 * d1 < 0)) {
          const t = d0 / (d0 - d1);
          const x = xMin + ((xMax - xMin) * (i - 1 + t)) / n;
          const y = A[i - 1] + (A[i] - A[i - 1]) * t;
          ex.dots.push([x, y]);
        }
      }
    }
    g.textAlign = 'left';
    g.textBaseline = 'bottom';
    for (const [x, y] of ex.dots.slice(0, 12)) {
      g.fillStyle = '#fff';
      g.strokeStyle = ex.color;
      g.lineWidth = 2;
      g.beginPath(); g.arc(sx(x), sy(y), 4.5, 0, Math.PI * 2); g.fill(); g.stroke();
      g.fillStyle = 'rgba(24,24,27,0.75)';
      g.fillText(`(${+x.toFixed(3)}, ${+y.toFixed(3)})`, sx(x) + 7, sy(y) - 5);
    }
  }
}


// ---------- graphs placed on the board ----------
const GRAPH_BASE = [360, 240];
const graphCompileCache = new WeakMap();
function compiledFor(item) {
  const key = JSON.stringify(item.exprs);
  let c = graphCompileCache.get(item);
  if (c && c.key === key) return c.exprs;
  const exprs = item.exprs.map((e) => {
    const ex = { src: e.src, color: e.color };
    compileOne(ex);
    return ex;
  });
  graphCompileCache.set(item, { key, exprs });
  return exprs;
}
function drawGraphItem(c, item) {
  const [bw, bh] = item.base || GRAPH_BASE;
  const k = item.w / bw;
  c.save();
  c.translate(item.x, item.y);
  c.scale(k, k);
  c.beginPath();
  if (c.roundRect) c.roundRect(0, 0, bw, bh, 12); else c.rect(0, 0, bw, bh);
  c.save();
  c.clip();
  if (window.math) {
    renderGraph(c, bw, bh, item.view, compiledFor(item));
  } else {
    c.fillStyle = '#fff';
    c.fillRect(0, 0, bw, bh);
    loadMath().then(() => requestRender());
  }
  c.restore();
  c.strokeStyle = 'rgba(24,24,27,0.18)';
  c.lineWidth = 1;
  c.stroke();
  c.restore();
}

let gLinked = null; // a board graph the panel is editing
function syncLinkedGraph() {
  if (!gLinked) return;
  if (!board.items.includes(gLinked)) { setGraphLink(null); return; }
  gLinked.view = { ...gView };
  gLinked.exprs = gExprs.filter((e) => e.src.trim()).map((e) => ({ src: e.src, color: e.color }));
  touch(gLinked);
  scheduleSave();
  requestRender();
}
function setGraphLink(item) {
  gLinked = item;
  $('#graphAddBoard').textContent = item ? 'On the board ✓ edits sync live' : 'Add to board';
  $('#graphAddBoard').classList.toggle('linked', !!item);
}
function addGraphToBoard() {
  const exprs = gExprs.filter((e) => e.src.trim() && !e.error);
  if (!exprs.length) { toast('Add an equation first'); return; }
  if (gLinked) return;
  const [bw, bh] = GRAPH_BASE;
  const w = bw / cam.z, h = bh / cam.z;
  const [cx, cy] = toWorld(viewW / 2, viewH / 2);
  checkpoint();
  const item = {
    t: 'graph', x: cx - w / 2, y: cy - h / 2, w, h, base: [bw, bh],
    view: { ...gView }, exprs: exprs.map((e) => ({ src: e.src, color: e.color })),
  };
  board.items.push(item);
  afterChange();
  setGraphLink(item);
  toast('Graph added ✨ move and resize it like anything else');
}
function openGraphForItem(item) {
  gExprs = item.exprs.map((e) => ({ src: e.src, color: e.color }));
  gView = { ...item.view };
  setGraphLink(item);
  openGraph();
}

function renderGraphList() {
  const list = $('#graphList');
  list.innerHTML = '';
  gExprs.forEach((ex, i) => {
    const row = document.createElement('div');
    row.className = 'g-row' + (ex.error ? ' bad' : '');
    const dot = document.createElement('span');
    dot.className = 'g-dot';
    dot.style.background = ex.color;
    const input = document.createElement('input');
    input.value = ex.src;
    input.placeholder = 'y = x^2 - 4';
    input.spellcheck = false;
    input.autocomplete = 'off';
    input.addEventListener('input', () => {
      ex.src = input.value;
      compileOne(ex);
      row.classList.toggle('bad', !!ex.error);
      row.title = ex.error || '';
      drawGraph();
    });
    input.addEventListener('keydown', (e) => e.stopPropagation());
    const del = document.createElement('button');
    del.className = 'mini';
    del.title = 'Remove';
    del.innerHTML = '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>';
    del.addEventListener('click', () => {
      gExprs.splice(i, 1);
      renderGraphList();
      drawGraph();
    });
    row.title = ex.error || '';
    row.append(dot, input, del);
    list.appendChild(row);
  });
}

function compileOne(ex) {
  ex.error = null;
  ex.curves = null;
  if (!ex.src.trim()) return;
  try {
    ex.curves = compileExpr(ex.src);
    ex.curves.forEach((c) => c.f(0.123)); // surface undefined-variable errors now
  } catch (e) {
    ex.curves = null;
    ex.error = (e && e.message) || 'Can’t graph that';
  }
}

async function openGraph(src) {
  graphEl.classList.remove('hidden');
  if (!graphEl.style.left) {
    graphEl.style.left = Math.max(12, viewW - 380 - 20) + 'px';
    graphEl.style.top = '84px';
  }
  const m = await loadMath();
  if (!m) {
    toast('The graphing calculator needs internet the first time');
    return;
  }
  if (src !== undefined && src !== null) {
    const ex = { src, color: GRAPH_COLORS[gExprs.length % GRAPH_COLORS.length] };
    gExprs.push(ex);
    compileOne(ex);
    if (ex.error) toast('Couldn’t graph that one: ' + ex.error);
    fitGraphTo(ex);
  } else if (!gExprs.length) {
    gExprs.push({ src: '', color: GRAPH_COLORS[0] });
  }
  renderGraphList();
  drawGraph();
}

// zoom to show the interesting part (roots / intersections)
function fitGraphTo(ex) {
  gView = { cx: 0, cy: 0, scale: 40 };
  if (!ex.curves) return;
  const w = gCanvas.clientWidth || 340;
  const h = gCanvas.clientHeight || 240;
  const xs = [];
  const f = ex.curves[0].f;
  const g2 = ex.curves[1] && ex.curves[1].f;
  let prev = null;
  for (let x = -50; x <= 50; x += 0.05) {
    let v;
    try { v = g2 ? f(x) - g2(x) : f(x); } catch { v = NaN; }
    if (prev !== null && isFinite(v) && isFinite(prev) && prev * v <= 0) xs.push(x);
    prev = v;
  }
  if (!xs.length) return;
  const lo = Math.min(...xs, 0), hi = Math.max(...xs, 0);
  const span = Math.max(hi - lo, 4) * 1.6;
  const cx = (lo + hi) / 2;
  let ys = [];
  for (let x = cx - span / 2; x <= cx + span / 2; x += span / 60) {
    try { const y = f(x); if (isFinite(y)) ys.push(y); } catch { /* skip */ }
  }
  ys = ys.sort((a, b) => a - b).slice(Math.floor(ys.length * 0.1), Math.ceil(ys.length * 0.9));
  const ylo = Math.min(...ys, 0), yhi = Math.max(...ys, 0);
  const scale = clamp(Math.min(w / span, h / Math.max((yhi - ylo) * 1.3, 2)), 2, 400);
  gView = { cx, cy: (ylo + yhi) / 2, scale };
}

function closeGraph() {
  graphEl.classList.add('hidden');
  if (typeof gLinked !== 'undefined' && gLinked) setGraphLink(null);
}
function setGraphPinned(on) {
  graphPinned = on;
  $('#graphPin').classList.toggle('on', on);
  $('#graphPin').title = on ? 'Pinned: stays open while you draw' : 'Pin to screen (stays open while you draw)';
}

$('#graphBtn').addEventListener('click', () => {
  if (graphEl.classList.contains('hidden')) { setGraphLink(null); openGraph(); }
  else closeGraph();
});
$('#graphClose').addEventListener('click', closeGraph);
$('#graphAddBoard').addEventListener('click', addGraphToBoard);
$('#graphPin').addEventListener('click', () => {
  setGraphPinned(!graphPinned);
  toast(graphPinned ? '📌 Pinned: the graph stays open while you draw' : 'Unpinned: it hides when you go back to the board');
});
$('#graphHome').addEventListener('click', () => {
  const ex = gExprs.find((e) => e.curves);
  if (ex) fitGraphTo(ex);
  else gView = { cx: 0, cy: 0, scale: 40 };
  drawGraph();
});
$('#graphAdd').addEventListener('click', () => {
  gExprs.push({ src: '', color: GRAPH_COLORS[gExprs.length % GRAPH_COLORS.length] });
  renderGraphList();
  const inputs = $('#graphList').querySelectorAll('input');
  inputs[inputs.length - 1].focus();
});

// pan + zoom inside the graph
(() => {
  const pts = new Map();
  let last = null;
  gCanvas.addEventListener('pointerdown', (e) => {
    gCanvas.setPointerCapture(e.pointerId);
    pts.set(e.pointerId, [e.clientX, e.clientY]);
    last = null;
  });
  gCanvas.addEventListener('pointermove', (e) => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, [e.clientX, e.clientY]);
    const p = [...pts.values()];
    const c = p.length > 1 ? [(p[0][0] + p[1][0]) / 2, (p[0][1] + p[1][1]) / 2] : p[0];
    const d = p.length > 1 ? dist(p[0], p[1]) : 0;
    if (last && last.n === p.length) {
      gView.cx -= (c[0] - last.c[0]) / gView.scale;
      gView.cy += (c[1] - last.c[1]) / gView.scale;
      if (p.length > 1 && last.d > 0) gView.scale = clamp(gView.scale * (d / last.d), 0.5, 5000);
      drawGraph();
    }
    last = { c, d, n: p.length };
  });
  const up = (e) => { pts.delete(e.pointerId); last = null; };
  gCanvas.addEventListener('pointerup', up);
  gCanvas.addEventListener('pointercancel', up);
  gCanvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const k = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0025));
    gView.scale = clamp(gView.scale * k, 0.5, 5000);
    drawGraph();
  }, { passive: false });
  if (window.ResizeObserver) new ResizeObserver(() => drawGraph()).observe(gCanvas);
})();

// drag the panel by its header
(() => {
  const head = $('#graphHead');
  let start = null;
  head.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    const r = graphEl.getBoundingClientRect();
    start = { x: e.clientX, y: e.clientY, left: r.left, top: r.top };
    head.setPointerCapture(e.pointerId);
  });
  head.addEventListener('pointermove', (e) => {
    if (!start) return;
    graphEl.style.left = clamp(start.left + e.clientX - start.x, 4, window.innerWidth - graphEl.offsetWidth - 4) + 'px';
    graphEl.style.top = clamp(start.top + e.clientY - start.y, 4, window.innerHeight - 60) + 'px';
  });
  head.addEventListener('pointerup', () => (start = null));
})();

/* =========================================================
   Version history: automatic snapshots + restore
   ========================================================= */
const HIST_PREFIX = 'slatenest.history.v1.';
const HIST_EVERY = 2 * 60 * 1000; // snapshot at most every 2 minutes of editing
const HIST_MAX = 40;

function loadHistory(id) {
  return load(HIST_PREFIX + id, []);
}
function storeHistory(id, list) {
  // drop the oldest versions if storage is full
  while (list.length) {
    try {
      localStorage.setItem(HIST_PREFIX + id, JSON.stringify(list));
      return true;
    } catch {
      list.shift();
    }
  }
  return false;
}

function snapshot(b = board, label = '', force = false) {
  const list = loadHistory(b.id);
  const items = JSON.stringify(b.items);
  const last = list[list.length - 1];
  if (last && last.items === items) return false; // nothing changed
  if (!force && last && Date.now() - last.t < HIST_EVERY) return false;
  if (!b.items.length && label !== 'Before restore') return false; // skip empty boards
  list.push({ t: Date.now(), label, n: b.items.length, items });
  while (list.length > HIST_MAX) list.shift();
  return storeHistory(b.id, list);
}

const histEl = $('#history');
let histPick = null; // index into the list, or null = current

function dayLabel(t) {
  const d = new Date(t);
  const today = new Date();
  const yest = new Date(Date.now() - 86400000);
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (d.toDateString() === today.toDateString()) return 'Today, ' + time;
  if (d.toDateString() === yest.toDateString()) return 'Yesterday, ' + time;
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ', ' + time;
}

function previewItems(items) {
  const c = $('#histCanvas');
  const w = c.clientWidth || 300;
  const h = c.clientHeight || 180;
  const big = thumbnail({ ...board, items }, w, h);
  c.width = big.width;
  c.height = big.height;
  c.getContext('2d').drawImage(big, 0, 0);
}

function renderHistory() {
  const list = loadHistory(board.id);
  const wrap = $('#histList');
  wrap.innerHTML = '';
  const mkRow = (title, sub, active, onClick) => {
    const r = document.createElement('button');
    r.className = 'hist-row' + (active ? ' active' : '');
    const b = document.createElement('b');
    b.textContent = title;
    const s = document.createElement('small');
    s.textContent = sub;
    r.append(b, s);
    r.addEventListener('click', onClick);
    wrap.appendChild(r);
  };
  mkRow('Current version', board.items.length + ' items', histPick === null, () => {
    histPick = null;
    renderHistory();
  });
  for (let i = list.length - 1; i >= 0; i--) {
    const v = list[i];
    mkRow(dayLabel(v.t), (v.label ? v.label + ' · ' : '') + v.n + ' items', histPick === i, () => {
      histPick = i;
      renderHistory();
    });
  }
  if (!list.length) {
    const p = document.createElement('p');
    p.className = 'hist-empty';
    p.textContent = 'No saved versions yet. Keep working and they’ll show up here.';
    wrap.appendChild(p);
  }
  const picked = histPick !== null ? list[histPick] : null;
  $('#histPreviewLabel').textContent = picked ? dayLabel(picked.t) : 'Current version';
  $('#histRestore').disabled = !picked;
  previewItems(picked ? JSON.parse(picked.items) : board.items);
}

function openHistory() {
  closeStylePop();
  closeMathPanel();
  histPick = null;
  histEl.classList.remove('hidden');
  renderHistory();
}
function closeHistory() {
  histEl.classList.add('hidden');
}

$('#historyBtn').addEventListener('click', () => (histEl.classList.contains('hidden') ? openHistory() : closeHistory()));
$('#histClose').addEventListener('click', closeHistory);
$('#histSaveNow').addEventListener('click', () => {
  if (snapshot(board, 'Saved by you', true)) toast('Version saved');
  else toast('No changes since the last version');
  histPick = null;
  renderHistory();
});
$('#histRestore').addEventListener('click', () => {
  const list = loadHistory(board.id);
  const v = histPick !== null ? list[histPick] : null;
  if (!v) return;
  snapshot(board, 'Before restore', true); // so restoring can be undone later too
  checkpoint();
  board.items = JSON.parse(v.items);
  state.selection.clear();
  afterChange();
  histPick = null;
  renderHistory();
  toast('Restored the version from ' + dayLabel(v.t));
});

/* =========================================================
   Handwriting sample ("teach Slatenest your handwriting")
   ========================================================= */
const LS_HAND = 'slatenest.hand.v1';
const TEACH_CHARS = [
  '0', '1', '2', '3', '4', '5', '6', '7', '8', '9',
  'x', 'y', 'z', 'a', 'b', 'c', 'n', 't', 'e', 'f',
  '+', '−', '×', '÷', '=', '(', ')', '<', '>', '^',
  '√', 'π', 'θ', '∫', 'Σ', 'Δ',
];
let hand = load(LS_HAND, null); // { strokes: { char: [[[x,y],...], ...] }, ref: dataURL }
let teachDraft = {};

function handReference() {
  return hand && hand.ref ? hand.ref : null;
}

function buildTeachGrid() {
  const grid = $('#teachGrid');
  grid.innerHTML = '';
  for (const ch of TEACH_CHARS) {
    const cell = document.createElement('div');
    cell.className = 'teach-cell';
    const lab = document.createElement('span');
    lab.className = 'teach-label';
    lab.textContent = ch;
    const c = document.createElement('canvas');
    const clr = document.createElement('button');
    clr.type = 'button';
    clr.className = 'teach-clear';
    clr.title = 'Clear';
    clr.textContent = '×';
    cell.append(lab, c, clr);
    grid.appendChild(cell);

    const S = 90; // logical cell size
    const paint = () => {
      const r = window.devicePixelRatio || 1;
      c.width = S * r;
      c.height = S * r;
      const g = c.getContext('2d');
      g.setTransform(r, 0, 0, r, 0, 0);
      g.clearRect(0, 0, S, S);
      g.strokeStyle = '#18181b';
      g.lineWidth = 3;
      g.lineCap = 'round';
      g.lineJoin = 'round';
      for (const st of teachDraft[ch] || []) {
        g.beginPath();
        st.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])));
        if (st.length === 1) g.lineTo(st[0][0] + 0.1, st[0][1]);
        g.stroke();
      }
      cell.classList.toggle('done', !!(teachDraft[ch] && teachDraft[ch].length));
    };
    let cur = null;
    const pos = (e) => {
      const b = c.getBoundingClientRect();
      return [((e.clientX - b.left) / b.width) * S, ((e.clientY - b.top) / b.height) * S];
    };
    c.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch' && prefs.sawPen) return; // palm rejection
      c.setPointerCapture(e.pointerId);
      cur = [pos(e)];
      (teachDraft[ch] = teachDraft[ch] || []).push(cur);
      paint();
    });
    c.addEventListener('pointermove', (e) => {
      if (!cur) return;
      for (const ce of e.getCoalescedEvents ? e.getCoalescedEvents() : [e]) cur.push(pos(ce));
      paint();
    });
    const end = () => (cur = null);
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', end);
    clr.addEventListener('click', () => {
      delete teachDraft[ch];
      paint();
    });
    requestAnimationFrame(paint);
  }
}

// one compact image: typed label + their handwriting, for the AI to compare against
function buildReferenceSheet(strokes) {
  const chars = TEACH_CHARS.filter((ch) => strokes[ch] && strokes[ch].length);
  if (!chars.length) return null;
  const COLS = 9, CELL = 76;
  const rows = Math.ceil(chars.length / COLS);
  const c = document.createElement('canvas');
  c.width = COLS * CELL;
  c.height = rows * CELL;
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  chars.forEach((ch, i) => {
    const x = (i % COLS) * CELL;
    const y = Math.floor(i / COLS) * CELL;
    g.strokeStyle = '#d4d4d8';
    g.lineWidth = 1;
    g.strokeRect(x + 0.5, y + 0.5, CELL - 1, CELL - 1);
    g.fillStyle = '#71717a';
    g.font = '13px Helvetica, Arial, sans-serif';
    g.textBaseline = 'top';
    g.fillText(ch, x + 4, y + 3);
    g.save();
    g.translate(x + 8, y + 10);
    g.scale((CELL - 12) / 90, (CELL - 12) / 90);
    g.strokeStyle = '#000';
    g.lineWidth = 3.2;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    for (const st of strokes[ch]) {
      g.beginPath();
      st.forEach((p, j) => (j ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])));
      g.stroke();
    }
    g.restore();
  });
  return c.toDataURL('image/png');
}

function updateTeachStatus() {
  const n = hand ? Object.keys(hand.strokes || {}).length : 0;
  $('#teachStatus').textContent = n
    ? `✓ Using your handwriting sample (${n} characters). Tap to update it.`
    : 'Write each number, letter and symbol once so it reads your math more accurately.';
  $('#teachBtn').textContent = n ? 'Update my handwriting sample' : 'Teach Slatenest your handwriting';
}

const teachDialog = $('#teachDialog');
$('#teachBtn').addEventListener('click', () => {
  teachDraft = JSON.parse(JSON.stringify((hand && hand.strokes) || {}));
  buildTeachGrid();
  teachDialog.showModal();
});
$('#teachCancel').addEventListener('click', () => teachDialog.close());
$('#teachClearAll').addEventListener('click', () => {
  teachDraft = {};
  buildTeachGrid();
});
$('#teachForget').addEventListener('click', () => {
  hand = null;
  try { localStorage.removeItem(LS_HAND); } catch { /* ignore */ }
  updateTeachStatus();
  teachDialog.close();
  toast('Handwriting sample removed');
});
$('#teachSave').addEventListener('click', () => {
  const strokes = {};
  for (const [ch, st] of Object.entries(teachDraft)) {
    if (st && st.length) strokes[ch] = st.map((s) => s.map((p) => [+p[0].toFixed(1), +p[1].toFixed(1)]));
  }
  hand = Object.keys(strokes).length ? { strokes, ref: buildReferenceSheet(strokes) } : null;
  if (hand) store(LS_HAND, hand);
  else try { localStorage.removeItem(LS_HAND); } catch { /* ignore */ }
  updateTeachStatus();
  teachDialog.close();
  toast(hand ? 'Got it ✍️ Slatenest will use your handwriting from now on' : 'No sample saved');
});
updateTeachStatus();

/* =========================================================
   Physics sims (matter-js): draw it, hit play
   ========================================================= */
const PX_PER_M = GRID; // 1 grid square = 1 meter
const GRAVITY = { earth: 9.8, moon: 1.62, mars: 3.71, zero: 0 };
let Matter = null;
let sim = null; // { engine, links: [{item, body, local, free}], saved, running, ... }

function loadMatter() {
  if (window.Matter) return Promise.resolve((Matter = window.Matter));
  return new Promise((resolve) => {
    const s = document.createElement('script');
    s.src = 'js/vendor/matter.min.js';
    s.onload = () => resolve((Matter = window.Matter));
    s.onerror = () => resolve(null);
    document.head.appendChild(s);
  });
}

// default role: round things and boxes fall, ramps/lines/ground stay put
function physRole(it) {
  if (it.phys) return it.phys;
  if (it.t !== 'shape') return 'pinned';
  if (it.kind === 'line' || it.kind === 'arrow' || it.kind === 'triangle') return 'pinned';
  const b = boundsOf(it.pts);
  if ((b.x1 - b.x0) * cam.z > viewW * 0.45) return 'pinned'; // huge boxes are probably the ground
  return 'free';
}

function buildWorld() {
  const { Engine, Bodies, Composite, Body } = Matter;
  const engine = Engine.create({ positionIterations: 10, velocityIterations: 8 });
  engine.gravity.scale = 0.001;
  const links = [];
  const mu = sim ? sim.mu : 0.3;

  for (const it of board.items) {
    if (it.t === 'shape') {
      const role = physRole(it);
      const free = role === 'free';
      let body = null;
      if (it.kind === 'line' || it.kind === 'arrow' || !it.closed) {
        const [a, b] = [it.pts[0], it.pts[it.pts.length - 1]];
        const len = Math.max(dist(a, b), 1);
        body = Bodies.rectangle((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, len, Math.max(it.size, 3), {
          isStatic: !free, angle: dirOf(a, b),
        });
      } else if (it.kind === 'ellipse') {
        const bb = boundsOf(it.pts);
        const r = ((bb.x1 - bb.x0) + (bb.y1 - bb.y0)) / 4;
        body = Bodies.circle((bb.x0 + bb.x1) / 2, (bb.y0 + bb.y1) / 2, r, { isStatic: !free, restitution: 0.45 });
      } else {
        const c = centroid(it.pts);
        body = Bodies.fromVertices(c[0], c[1], [it.pts.map((p) => ({ x: p[0], y: p[1] }))], { isStatic: !free, restitution: 0.08 });
        if (body) Body.setPosition(body, { x: c[0], y: c[1] });
      }
      if (!body) continue;
      if (free) {
        // real moments of inertia so rolling follows a = g·sinθ / (1 + I/mr²)
        if (it.kind === 'ellipse') Body.setInertia(body, 0.5 * body.mass * body.circleRadius ** 2);
        else Body.setInertia(body, body.inertia / 4);
        body.roundR = it.kind === 'ellipse' ? body.circleRadius : 0;
      }
      body.friction = mu;
      body.frictionStatic = mu * 1.4;
      body.frictionAir = 0;
      const p0 = { x: body.position.x, y: body.position.y };
      links.push({ item: it, body, free, local: it.pts.map((p) => [p[0] - p0.x, p[1] - p0.y]) });
      Composite.add(engine.world, body);
    } else if (it.t === 'ink' && !isHighlighter(it) && it.pts.length > 1) {
      // hand-drawn lines become solid ground / ramps
      const simp = rdp(it.pts.map((p) => [p[0], p[1]]), Math.max(2 / cam.z, 1));
      const thick = Math.max(it.size * 1.6, 3);
      for (let i = 1; i < simp.length; i++) {
        const a = simp[i - 1], b = simp[i];
        const len = dist(a, b);
        if (len < 1) continue;
        Composite.add(engine.world, Bodies.rectangle((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, len + thick * 0.5, thick, {
          isStatic: true, angle: dirOf(a, b), friction: mu, frictionStatic: mu * 1.4,
        }));
      }
    }
  }
  // invisible floor at the bottom of the screen so nothing falls forever
  if (!sim || sim.floor) {
    const [fx0, fy] = toWorld(-viewW, viewH - 90);
    const [fx1] = toWorld(viewW * 2, viewH - 90);
    const floor = Bodies.rectangle((fx0 + fx1) / 2, fy + 20 / cam.z, fx1 - fx0, 40 / cam.z, { isStatic: true, friction: mu });
    floor.isFloor = true;
    Composite.add(engine.world, floor);
  }
  for (const l of links) l.y0 = l.body.position.y;
  // height is measured from the lowest ground (floor, ramps, your lines)
  let groundY = -Infinity;
  for (const bd of Composite.allBodies(engine.world)) if (bd.isStatic) groundY = Math.max(groundY, bd.bounds.min.y);
  if (!isFinite(groundY)) groundY = Math.max(...links.map((l) => l.body.bounds.max.y));
  return { engine, links, E0: null, groundY };
}

function setGravity() {
  if (!sim) return;
  // real-world scale: g (m/s²) → px/ms² with 1 m = 1 grid square
  sim.engine.gravity.y = (GRAVITY[sim.g] * PX_PER_M) / 1e6 / sim.engine.gravity.scale;
}

async function startSim() {
  if (sim) return;
  const M = await loadMatter();
  if (!M) { toast('Couldn’t load the physics engine'); return; }
  const free = board.items.filter((it) => it.t === 'shape' && physRole(it) === 'free');
  if (!free.length) {
    toast('Draw a ball or a box first. Circles and boxes fall; lines, triangles and your ink become ramps & ground');
    return;
  }
  closeStylePop();
  closeMathPanel();
  state.selection.clear();
  sim = {
    saved: board.items.map((it) => (it.t === 'shape' ? { it, pts: JSON.parse(JSON.stringify(it.pts)) } : null)).filter(Boolean),
    running: true, speed: 1, g: 'earth', mu: 0.3, forces: true, data: true, floor: true, grab: null, last: performance.now(), time: 0,
  };
  Object.assign(sim, buildWorld());
  setGravity();
  document.body.classList.add('simming');
  $('#simBar').classList.remove('hidden');
  syncSimBar();
  requestAnimationFrame(simTick);
}

function restoreSimShapes() {
  if (!sim) return;
  for (const { it, pts } of sim.saved) {
    it.pts = pts;
    touch(it);
  }
}

function stopSim(keep = false) {
  if (!sim) return;
  if (keep) {
    checkpoint();
    // keep the final positions as a normal edit (undo-able)
    const finalPts = sim.links.map((l) => [l.item, JSON.parse(JSON.stringify(l.item.pts))]);
    restoreSimShapes();
    undoStack[undoStack.length - 1] = JSON.stringify(board.items);
    for (const [it, pts] of finalPts) { it.pts = pts; touch(it); }
  } else {
    restoreSimShapes();
  }
  sim = null;
  document.body.classList.remove('simming');
  $('#simBar').classList.add('hidden');
  if (keep) afterChange(); else requestRender();
}

function resetSim() {
  if (!sim) return;
  restoreSimShapes();
  const keep = { running: sim.running, speed: sim.speed, g: sim.g, mu: sim.mu, forces: sim.forces, data: sim.data, floor: sim.floor, saved: sim.saved };
  Object.assign(sim, buildWorld(), keep, { grab: null, time: 0 });
  setGravity();
  requestRender();
}

function simTick(now) {
  if (!sim) return;
  const dt = Math.min(now - sim.last, 50);
  sim.last = now;
  if (sim.running) {
    const steps = 2;
    for (let i = 0; i < steps; i++) Matter.Engine.update(sim.engine, (dt * sim.speed) / steps);
    sim.time += (dt * sim.speed) / 1000;
    for (const l of sim.links) {
      if (!l.free) continue;
      const { x, y } = l.body.position, a = l.body.angle;
      const ca = Math.cos(a), sa = Math.sin(a);
      l.item.pts = l.local.map(([px, py]) => [x + px * ca - py * sa, y + px * sa + py * ca]);
      touch(l.item);
    }
  }
  requestRender();
  requestAnimationFrame(simTick);
}

// ---------- force arrows ----------
function arrow(c, x, y, dx, dy, color, label) {
  const len = Math.hypot(dx, dy);
  if (len < 3) return;
  const ux = dx / len, uy = dy / len;
  c.save();
  c.strokeStyle = color;
  c.fillStyle = color;
  c.lineWidth = 2.4;
  c.lineCap = 'round';
  c.beginPath(); c.moveTo(x, y); c.lineTo(x + dx - ux * 6, y + dy - uy * 6); c.stroke();
  c.beginPath();
  c.moveTo(x + dx, y + dy);
  c.lineTo(x + dx - ux * 11 - uy * 5.5, y + dy - uy * 11 + ux * 5.5);
  c.lineTo(x + dx - ux * 11 + uy * 5.5, y + dy - uy * 11 - ux * 5.5);
  c.closePath(); c.fill();
  if (label) {
    c.font = `italic 600 13px ${getComputedStyle(document.body).fontFamily}`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(label, x + dx + ux * 14, y + dy + uy * 14);
  }
  c.restore();
}

function drawSimOverlay(c) {
  if (!sim) return;
  // floor hint
  if (sim.floor) {
    const fy = viewH - 90;
    c.save();
    c.strokeStyle = 'rgba(24,24,27,0.25)';
    c.setLineDash([2, 6]);
    c.beginPath(); c.moveTo(0, fy); c.lineTo(viewW, fy); c.stroke();
    c.restore();
  }
  const g = GRAVITY[sim.g];
  const ARROW = 46; // screen px for a force of size mg
  for (const l of sim.links) {
    if (!l.free) continue;
    const b = l.body;
    const [cx, cy] = toScreen(b.position.x, b.position.y);
    const v = Math.hypot(b.velocity.x, b.velocity.y) * (1000 / 16.67) / PX_PER_M; // m/s
    if (sim.forces) {
      if (g > 0) arrow(c, cx, cy, 0, ARROW, '#c8553d', 'mg');
      // contacts → normal force + friction
      const seen = new Set();
      for (const pair of sim.engine.pairs.list) {
        if (!pair.isActive) continue;
        if (pair.bodyA.parent !== b && pair.bodyB.parent !== b && pair.bodyA !== b && pair.bodyB !== b) continue;
        const other = pair.bodyA === b || pair.bodyA.parent === b ? pair.bodyB : pair.bodyA;
        if (seen.has(other.id)) continue;
        seen.add(other.id);
        const sup = pair.collision.supports.filter(Boolean);
        if (!sup.length) continue;
        const px = sup.reduce((s, p) => s + p.x, 0) / sup.length, py = sup.reduce((s, p) => s + p.y, 0) / sup.length;
        let n = { x: pair.collision.normal.x, y: pair.collision.normal.y };
        if (n.x * (b.position.x - px) + n.y * (b.position.y - py) < 0) n = { x: -n.x, y: -n.y }; // point into the body
        const up = Math.max(0, -n.y); // cos of the surface angle
        if (up < 0.05 && g > 0) continue; // walls: skip
        const N = up; // in units of mg
        const [sx, sy] = toScreen(px, py);
        arrow(c, sx, sy, n.x * ARROW * N, n.y * ARROW * N, '#3a6ea5', 'N');
        // friction along the surface, against the motion (or against sliding)
        const t = { x: -n.y, y: n.x };
        const vt = b.velocity.x * t.x + b.velocity.y * t.y;
        const gt = t.y; // component of "down" along the surface
        const dir = Math.abs(vt) > 0.02 ? -Math.sign(vt) : -Math.sign(gt);
        const fMag = Math.abs(vt) > 0.02 ? sim.mu * N : Math.min(sim.mu * 1.4 * N, Math.abs(gt));
        if (dir && fMag > 0.02) arrow(c, sx, sy, t.x * dir * ARROW * fMag, t.y * dir * ARROW * fMag, '#6a994e', 'f');
      }
    }
    // spin marker so you can SEE it roll
    if (b.roundR) {
      const r = b.roundR * cam.z, a = b.angle;
      c.save();
      c.strokeStyle = 'rgba(28,38,84,0.55)';
      c.lineWidth = 1.6;
      c.beginPath();
      for (const k of [0, Math.PI / 2, Math.PI, Math.PI * 1.5]) { c.moveTo(cx, cy); c.lineTo(cx + Math.cos(a + k) * r * 0.86, cy + Math.sin(a + k) * r * 0.86); }
      c.stroke();
      c.fillStyle = '#4d8ef6';
      c.beginPath(); c.arc(cx + Math.cos(a) * r * 0.86, cy + Math.sin(a) * r * 0.86, Math.max(3, r * 0.09), 0, Math.PI * 2); c.fill();
      c.restore();
    }
    const [, topY] = toScreen(b.position.x, b.bounds.min.y);
    if (!sim.data) {
      measureLabel(c, cx, topY - 22, `v = ${v.toFixed(1)} m/s`);
      continue;
    }
    const k = physOf(l, g);
    const lines = [`v = ${k.v.toFixed(2)} m/s   ω = ${k.w.toFixed(2)} rad/s`];
    if (b.roundR) {
      if (k.touching && k.v > 0.05) {
        lines.push(k.slip < 0.06 ? `rolling without slipping · v = ωr (${(k.w * k.r).toFixed(2)})` : `slipping · v ≠ ωr (ωr = ${(k.w * k.r).toFixed(2)})`);
      }
      if (k.touching && k.slope > 0.03) {
        const s = Math.sin(k.slope);
        const rollA = (g * s) / 1.5; // solid disk: I = ½mr²
        lines.push(`a(roll) = g·sinθ/(1 + I/mr²) = ${rollA.toFixed(2)} m/s²   θ = ${(k.slope * 180 / Math.PI).toFixed(0)}°`);
        lines.push(`needs μ ≥ tanθ/3 = ${(Math.tan(k.slope) / 3).toFixed(2)} to roll (μ = ${sim.mu.toFixed(2)})`);
      }
    }
    lines.push(`p = ${(k.m * k.v).toFixed(2)} kg·m/s   L = Iω = ${(k.I * k.w).toFixed(2)}`);
    lines.forEach((t, i) => measureLabel(c, cx, topY - 22 - (lines.length - 1 - i) * 19, t));
  }
  // time
  measureLabel(c, viewW / 2, 96, `t = ${sim.time.toFixed(1)} s`, true);
  if (sim.data) drawEnergyBar(c, g);
}

// kinematics + dynamics of one body, in SI (1 grid square = 1 m, 1 kg per m² of shape)
function physOf(l, g) {
  const b = l.body;
  const PER_S = 1000 / 16.67;
  const m = b.area / (PX_PER_M * PX_PER_M);
  const I = (b.inertia / b.mass) * m / (PX_PER_M * PX_PER_M);
  const vx = (b.velocity.x * PER_S) / PX_PER_M, vy = (b.velocity.y * PER_S) / PX_PER_M;
  const v = Math.hypot(vx, vy);
  const w = Math.abs(b.angularVelocity * PER_S);
  const r = b.roundR / PX_PER_M;
  const h = Math.max(0, (sim.groundY - b.bounds.max.y) / PX_PER_M);
  // the surface it's sitting on
  let touching = false, slope = 0;
  for (const pair of sim.engine.pairs.list) {
    if (!pair.isActive) continue;
    const mine = pair.bodyA === b || pair.bodyB === b || pair.bodyA.parent === b || pair.bodyB.parent === b;
    if (!mine) continue;
    const n = pair.collision.normal;
    const up = Math.abs(n.y);
    if (up < 0.2) continue;
    touching = true;
    slope = Math.max(slope, Math.acos(Math.min(1, up)));
  }
  const slip = r ? Math.abs(v - w * r) / Math.max(v, 0.3) : 0;
  return { m, I, v, w, r, h, touching, slope, slip, KEt: 0.5 * m * v * v, KEr: 0.5 * I * w * w, U: m * g * h };
}

// energy bookkeeping: K(translational) + K(rotational) + U = E₀ − heat
function drawEnergyBar(c, g) {
  const free = sim.links.filter((l) => l.free);
  if (!free.length) return;
  let Kt = 0, Kr = 0, U = 0;
  for (const l of free) { const k = physOf(l, g); Kt += k.KEt; Kr += k.KEr; U += k.U; }
  // U is measured from the start, so E₀ = starting K = 0 when dropped from rest
  const E = Kt + Kr + U;
  if (sim.E0 == null || sim.time < 0.05) sim.E0 = E;
  if (sim.grab) sim.E0 = Math.max(sim.E0, E); // your hand adds energy
  const lost = Math.max(0, sim.E0 - E);
  const parts = [
    ['K trans', Kt, '#4d8ef6'],
    ['K rot', Kr, '#2a9d8f'],
    ['U = mgh', U, '#e9a23b'],
    ['lost (friction, bumps)', lost, '#b8b8c2'],
  ];
  const total = parts.reduce((s, p) => s + Math.max(0, p[1]), 0) || 1;
  c.save();
  c.font = `500 10.5px ${getComputedStyle(document.body).fontFamily}`;
  const legendW = parts.reduce((s, [name, val]) => s + c.measureText(`${name} ${Math.max(0, val).toFixed(1)} J`).width + 20, -10);
  const W = Math.min(Math.max(360, legendW), viewW - 40), H = 10, x0 = (viewW - W) / 2, y0 = 118;
  c.fillStyle = 'rgba(255,255,255,0.92)';
  c.strokeStyle = 'rgba(0,0,0,0.06)';
  const pad = 10;
  c.beginPath(); c.roundRect(x0 - pad, y0 - pad, W + pad * 2, H + 40, 12); c.fill(); c.stroke();
  let x = x0;
  for (const [, val, col] of parts) {
    const w = (Math.max(0, val) / total) * W;
    c.fillStyle = col;
    c.fillRect(x, y0, w, H);
    x += w;
  }
  c.font = `500 10.5px ${getComputedStyle(document.body).fontFamily}`;
  c.textBaseline = 'top';
  let lx = x0;
  for (const [name, val, col] of parts) {
    c.fillStyle = col;
    c.fillRect(lx, y0 + H + 9, 7, 7);
    c.fillStyle = '#3f3f46';
    const t = `${name} ${Math.max(0, val).toFixed(1)} J`;
    c.fillText(t, lx + 10, y0 + H + 7);
    lx += c.measureText(t).width + 20;
  }
  c.restore();
}

// ---------- grabbing objects while it runs ----------
function simPointerDown(e) {
  if (!sim) return false;
  if (e.pointerType === 'touch' && (effectiveInput() === 'pencil' || touches.size > 0)) return false; // fingers still pan
  const [wx, wy] = toWorld(e.clientX, e.clientY);
  const bodies = sim.links.filter((l) => l.free).map((l) => l.body);
  const hit = Matter.Query.point(bodies, { x: wx, y: wy })[0];
  if (!hit) return true; // swallow (no drawing during a sim)
  const body = hit.parent || hit;
  const local = { x: wx - body.position.x, y: wy - body.position.y };
  const ca = Math.cos(-body.angle), sa = Math.sin(-body.angle);
  const c = Matter.Constraint.create({
    pointA: { x: wx, y: wy }, bodyB: body,
    pointB: { x: local.x * ca - local.y * sa, y: local.x * sa + local.y * ca },
    stiffness: 0.08, damping: 0.1, length: 0,
  });
  Matter.Composite.add(sim.engine.world, c);
  sim.grab = { c, id: e.pointerId };
  canvas.setPointerCapture(e.pointerId);
  return true;
}
function simPointerMove(e) {
  if (!sim || !sim.grab || sim.grab.id !== e.pointerId) return false;
  const [wx, wy] = toWorld(e.clientX, e.clientY);
  sim.grab.c.pointA = { x: wx, y: wy };
  return true;
}
function simPointerUp(e) {
  if (!sim || !sim.grab || sim.grab.id !== e.pointerId) return false;
  Matter.Composite.remove(sim.engine.world, sim.grab.c);
  sim.grab = null;
  return true;
}

// ---------- sim bar ----------
function syncSimBar() {
  if (!sim) return;
  $('#simPlay').innerHTML = sim.running
    ? '<svg viewBox="0 0 24 24"><path d="M8 5v14M16 5v14"/></svg>'
    : '<svg viewBox="0 0 24 24"><path d="M7 5l12 7-12 7z"/></svg>';
  $('#simPlay').title = sim.running ? 'Pause' : 'Play';
  $('#simForces').classList.toggle('on', sim.forces);
  $('#simData').classList.toggle('on', sim.data);
  $('#simFloor').classList.toggle('on', sim.floor);
  $('#simGravity').value = sim.g;
  $('#simMu').value = sim.mu;
  $('#simMuOut').textContent = 'μ ' + sim.mu.toFixed(2);
  $('#simSpeed').textContent = sim.speed === 1 ? '1×' : sim.speed + '×';
}
$('#simPlay').addEventListener('click', () => { sim.running = !sim.running; syncSimBar(); });
$('#simReset').addEventListener('click', () => { resetSim(); syncSimBar(); });
$('#simForces').addEventListener('click', () => { sim.forces = !sim.forces; syncSimBar(); });
$('#simData').addEventListener('click', () => { sim.data = !sim.data; syncSimBar(); });
$('#simFloor').addEventListener('click', () => { sim.floor = !sim.floor; resetSim(); syncSimBar(); });
$('#simSpeed').addEventListener('click', () => {
  sim.speed = sim.speed === 1 ? 0.25 : sim.speed === 0.25 ? 0.5 : 1;
  syncSimBar();
});
$('#simGravity').addEventListener('change', (e) => { sim.g = e.target.value; setGravity(); syncSimBar(); });
$('#simMu').addEventListener('input', (e) => {
  sim.mu = parseFloat(e.target.value);
  for (const b of Matter.Composite.allBodies(sim.engine.world)) {
    b.friction = sim.mu;
    b.frictionStatic = sim.mu * 1.4;
  }
  syncSimBar();
});
$('#simDone').addEventListener('click', () => stopSim(false));
$('#simKeep').addEventListener('click', () => { stopSim(true); toast('Kept where everything landed (undo to go back)'); });
$('#physicsBtn').addEventListener('click', () => (sim ? stopSim(false) : startSim()));

// pin / free a shape for sims (selection menu)
$('#selPhysBtn').addEventListener('click', () => {
  const only = state.selection.size === 1 ? [...state.selection][0] : null;
  if (!only || only.t !== 'shape') return;
  checkpoint();
  only.phys = physRole(only) === 'free' ? 'pinned' : 'free';
  afterChange();
  toast(only.phys === 'free' ? 'This will fall and move in sims' : 'Pinned: this stays put in sims (a ramp, wall or ground)');
});

/* =========================================================
   Quick tour
   ========================================================= */
const tourDialog = $('#tourDialog');
function showTour() {
  tourDialog.showModal();
}
$('#tourDone').addEventListener('click', () => {
  tourDialog.close();
  prefs.tourDone = true;
  savePrefs();
});
tourDialog.addEventListener('close', () => { prefs.tourDone = true; savePrefs(); });
$('#helpBtn').addEventListener('click', showTour);

/* =========================================================
   Cloud: accounts, sync, sharing, live collaboration (Supabase)
   ========================================================= */
const SUPA_URL = 'https://eocxwmapxzpodifcbndz.supabase.co';
const SUPA_KEY = DEFAULT_MATH_KEY; // the project's publishable key (safe to be public)
const SUPA_JS = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
const PEER_COLORS = ['#c8553d', '#3a6ea5', '#6a994e', '#5e548e', '#e08e45', '#2a9d8f', '#d4729b'];

let supa = null;
let supaLoading = null;
let me = null; // { id, email, name, color }
let pendingShare = new URLSearchParams(location.search).get('board');

function colorFor(id) {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return PEER_COLORS[h % PEER_COLORS.length];
}

function getSupa() {
  if (supa) return Promise.resolve(supa);
  if (!supaLoading) {
    supaLoading = (async () => {
      try {
        const mod = await import(SUPA_JS);
        supa = mod.createClient(SUPA_URL, SUPA_KEY, {
          auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
        });
        supa.auth.onAuthStateChange((_ev, session) => setTimeout(() => onAuth(session), 0));
        const { data } = await supa.auth.getSession();
        await onAuth(data.session);
        return supa;
      } catch (e) {
        console.warn('Cloud unavailable:', e);
        supaLoading = null;
        return null;
      }
    })();
  }
  return supaLoading;
}

async function onAuth(session) {
  const was = me && me.id;
  me = session && session.user
    ? { id: session.user.id, email: session.user.email, name: (session.user.email || 'friend').split('@')[0], color: colorFor(session.user.id) }
    : null;
  updateAccountUI();
  if (me && me.id !== was) {
    await syncAll();
    if (pendingShare) openSharedBoard(pendingShare);
    else joinRoom();
  }
  if (!me) {
    leaveRoom();
    if (pendingShare && !promptedShare) {
      // opened a friend's link while signed out → ask to sign in, then open it
      promptedShare = true;
      toast('Sign in to open the board your friend shared');
      $('#settingsBtn').click();
    }
  }
}
let promptedShare = false;

// ---------- account UI (inside Settings) ----------
function updateAccountUI() {
  const box = $('#accountBox');
  if (!box) return;
  box.querySelector('.acct-in').classList.toggle('hidden', !me);
  box.querySelector('.acct-out').classList.toggle('hidden', !!me);
  if (me) {
    $('#acctEmail').textContent = me.email;
    $('#acctAvatar').textContent = me.name.slice(0, 1).toUpperCase();
    $('#acctAvatar').style.background = me.color;
  }
  $('#settingsBtn').classList.toggle('signed-in', !!me);
  if (me) $('#settingsBtn').innerHTML = `<span class="me-dot" style="background:${me.color}">${me.name.slice(0, 1).toUpperCase()}</span>`;
  if (me) $('#homeAcct').innerHTML = $('#settingsBtn').innerHTML;
}

async function authAction(kind) {
  const email = $('#acctEmailInput').value.trim();
  const password = $('#acctPassInput').value;
  const msg = $('#acctMsg');
  msg.classList.remove('err');
  if (!email || (kind !== 'magic' && password.length < 6)) {
    msg.textContent = kind === 'magic' ? 'Type your email first' : 'Email + a password with at least 6 characters';
    msg.classList.add('err');
    return;
  }
  msg.textContent = 'One sec…';
  const s = await getSupa();
  if (!s) { msg.textContent = 'Can’t reach the server, check your internet'; msg.classList.add('err'); return; }
  const redirect = location.origin + location.pathname;
  let res;
  if (kind === 'signin') res = await s.auth.signInWithPassword({ email, password });
  else if (kind === 'signup') res = await s.auth.signUp({ email, password, options: { emailRedirectTo: redirect } });
  else res = await s.auth.signInWithOtp({ email, options: { emailRedirectTo: redirect } });
  if (res.error) {
    msg.textContent = res.error.message;
    msg.classList.add('err');
    return;
  }
  if (kind === 'signup' && !res.data.session) msg.textContent = '📬 Check your email to confirm, then sign in.';
  else if (kind === 'magic') msg.textContent = '📬 Check your email for a sign-in link.';
  else msg.textContent = '';
}

// ---------- syncing boards ----------
const boardData = (b) => ({
  bg: b.bg, paper: b.paper, snap: b.snap, infinite: b.infinite, gridSnap: b.gridSnap,
  mathMode: b.mathMode, mathAuto: b.mathAuto, neatText: b.neatText, sketch3d: b.sketch3d, geoMarks: b.geoMarks, measure: b.measure, items: b.items,
});
function applyCloudRow(local, row) {
  Object.assign(local, row.data || {}, {
    name: row.name, cloudId: row.id, owner: row.owner, linkAccess: row.link_access,
    cloudUpdated: Date.parse(row.updated_at), updated: Date.parse(row.updated_at),
  });
  local.shared = !!me && row.owner !== me.id;
  local.items = Array.isArray(local.items) ? local.items : [];
  if (!local.opened) local.needsFit = true; // first open on this device: zoom to what's there
  ensureIds(local);
}

async function syncAll() {
  const s = await getSupa();
  if (!s || !me) return;
  const { data: rows, error } = await s.from('slatenest_boards').select('id, owner, name, data, link_access, updated_at').eq('owner', me.id);
  if (error) {
    if (/does not exist|schema cache/i.test(error.message)) toast('Cloud sync isn’t set up yet: run supabase/schema.sql once (see README)');
    else toast('Sync failed: ' + error.message);
    return;
  }
  for (const row of rows) {
    let local = db.boards.find((b) => b.cloudId === row.id);
    if (!local) {
      local = newBoard({ name: row.name });
      db.boards.push(local);
      applyCloudRow(local, row);
    } else if (Date.parse(row.updated_at) > (local.cloudUpdated || 0) && !local.cloudDirty) {
      applyCloudRow(local, row);
      if (local === board) { touchAll(); afterRemoteChange(); }
    }
  }
  // upload boards that only exist on this device
  for (const b of db.boards) if (!b.cloudId && !b.shared) await pushBoard(b);
  store(LS_BOARDS, db);
  if (!$('#home').classList.contains('hidden')) renderHome();
}

const pushTimers = new Map();
function queueCloudPush(b) {
  if (!me || !supa) return;
  if (b.shared && b.linkAccess !== 'edit') return; // view-only
  b.cloudDirty = true;
  clearTimeout(pushTimers.get(b.id));
  pushTimers.set(b.id, setTimeout(() => pushBoard(b), 1500));
}

async function pushBoard(b) {
  const s = await getSupa();
  if (!s || !me) return;
  if (!db.boards.includes(b)) return; // scratch / deleted
  if (b.items.some((it) => it.t === 'image' && !it.url)) await uploadAssets(b);
  try {
    if (!b.cloudId) {
      const { data, error } = await s.from('slatenest_boards').insert({ name: b.name, data: boardData(b) }).select('id, owner, updated_at, link_access').single();
      if (error) throw error;
      Object.assign(b, { cloudId: data.id, owner: data.owner, linkAccess: data.link_access, cloudUpdated: Date.parse(data.updated_at), shared: false });
      if (b === board) joinRoom();
    } else if (!b.shared) {
      const { data, error } = await s.from('slatenest_boards').update({ name: b.name, data: boardData(b), updated_at: new Date().toISOString() }).eq('id', b.cloudId).select('updated_at').single();
      if (error) throw error;
      b.cloudUpdated = Date.parse(data.updated_at);
    } else {
      const { data, error } = await s.rpc('slatenest_save_shared', { p_id: b.cloudId, p_data: boardData(b) });
      if (error) throw error;
      b.cloudUpdated = Date.parse(data);
    }
    b.cloudDirty = false;
    store(LS_BOARDS, db);
  } catch (e) {
    console.warn('Cloud save failed', e);
    pushBoard.lastError = e?.message || String(e);
  }
}

async function deleteCloudBoard(b) {
  if (!b.cloudId || b.shared) return;
  const s = await getSupa();
  if (s && me) await s.from('slatenest_boards').delete().eq('id', b.cloudId);
}

// ---------- opening a friend's share link ----------
async function openSharedBoard(id) {
  const s = await getSupa();
  if (!s) return;
  if (!me) {
    toast('Sign in to open this shared board');
    $('#settingsBtn').click();
    return;
  }
  pendingShare = null;
  history.replaceState(null, '', location.pathname);
  const { data, error } = await s.rpc('slatenest_get_board', { p_id: id });
  if (error || !data || !data.length) {
    toast(error ? 'Couldn’t open it: ' + error.message : 'That board isn’t shared (or the link is wrong)');
    return;
  }
  const row = data[0];
  let local = db.boards.find((b) => b.cloudId === row.id);
  if (!local) {
    local = newBoard({ name: row.name });
    db.boards.push(local);
  }
  applyCloudRow(local, row);
  store(LS_BOARDS, db);
  switchBoard(local.id);
  closeHome();
  if (local.shared) toast(local.linkAccess === 'edit' ? 'Shared board: you can draw together ✨' : 'Shared board: view only');
}

// ---------- share dialog ----------
const shareDialog = $('#shareDialog');
function shareLink(b) {
  return location.origin + location.pathname + '?board=' + b.cloudId;
}
async function openShare() {
  shareDialog.showModal();
  const body = $('#shareBody');
  const s = await getSupa();
  if (!s || !me) {
    body.innerHTML = '<p class="share-note">Sign in to share boards and draw with friends.</p>';
    const b = document.createElement('button');
    b.className = 'primary';
    b.textContent = 'Sign in';
    b.addEventListener('click', () => { shareDialog.close(); $('#settingsBtn').click(); });
    body.appendChild(b);
    return;
  }
  if (!board.cloudId) {
    body.innerHTML = '<p class="share-note">Uploading this board…</p>';
    await pushBoard(board);
    if (!board.cloudId) {
      const why = pushBoard.lastError || '';
      const hint = /slatenest_boards|relation|schema cache|does not exist/i.test(why)
        ? 'The Slatenest table isn’t set up yet: run supabase/schema.sql in Supabase → SQL Editor.'
        : 'Couldn’t upload this board.';
      body.innerHTML = '<p class="share-note err"></p>';
      body.firstChild.textContent = hint + (why ? ' (' + why + ')' : '');
      return;
    }
  }
  renderShareBody();
}
function renderShareBody() {
  const body = $('#shareBody');
  body.innerHTML = '';
  if (board.shared) {
    const p = document.createElement('p');
    p.className = 'share-note';
    p.textContent = board.linkAccess === 'edit' ? 'A friend shared this board with you. You can edit it.' : 'A friend shared this board with you (view only).';
    body.appendChild(p);
  } else {
    const seg = document.createElement('div');
    seg.className = 'seg';
    for (const [val, label] of [['private', 'Only me'], ['view', 'Anyone with link can view'], ['edit', 'Anyone with link can edit']]) {
      const l = document.createElement('label');
      l.innerHTML = `<input type="radio" name="linkAccess" value="${val}"><span>${label}</span>`;
      const input = l.querySelector('input');
      input.checked = (board.linkAccess || 'private') === val;
      input.addEventListener('change', async () => {
        board.linkAccess = val;
        const { error } = await supa.from('slatenest_boards').update({ link_access: val }).eq('id', board.cloudId);
        if (error) toast('Couldn’t change sharing: ' + error.message);
        renderShareBody();
      });
      seg.appendChild(l);
    }
    body.appendChild(seg);
  }
  if (board.shared || (board.linkAccess && board.linkAccess !== 'private')) {
    const row = document.createElement('div');
    row.className = 'share-link';
    const input = document.createElement('input');
    input.readOnly = true;
    input.value = shareLink(board);
    const copy = document.createElement('button');
    copy.className = 'primary small';
    copy.textContent = 'Copy link';
    copy.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(input.value); copy.textContent = 'Copied ✓'; } catch { input.select(); }
    });
    row.append(input, copy);
    body.appendChild(row);
    const tip = document.createElement('p');
    tip.className = 'share-note';
    tip.textContent = 'Friends sign in (free) and land right on this board. You’ll see each other’s cursors live.';
    body.appendChild(tip);
  }
  // who's here now
  const here = Object.values(peers);
  if (here.length) {
    const h = document.createElement('div');
    h.className = 'share-here';
    h.innerHTML = '<b>Here now</b>';
    for (const p of here) {
      const d = document.createElement('span');
      d.className = 'peer';
      d.style.background = p.color;
      d.textContent = (p.name || '?').slice(0, 1).toUpperCase();
      d.title = p.name;
      h.appendChild(d);
    }
    body.appendChild(h);
  }
}
$('#shareBtn').addEventListener('click', openShare);

// ---------- live collaboration ----------
let room = null;
let peers = {}; // uid → { name, color }
const remoteCursors = new Map(); // uid → { x, y, name, color, t }
const remoteLive = new Map(); // uid → in-progress item
let lastSent = new Map(); // item id → JSON we last broadcast / received

function ensureIds(b) {
  for (const it of b.items) if (!it.id) it.id = uid();
}
function touchAll() {
  for (const it of board.items) touch(it);
}
function resetLastSent() {
  lastSent = new Map(board.items.map((it) => [it.id, JSON.stringify(it)]));
}

async function joinRoom() {
  leaveRoom();
  if (!me || !board.cloudId || !db.boards.includes(board)) return;
  const s = await getSupa();
  if (!s) return;
  ensureIds(board);
  resetLastSent();
  const ch = s.channel('slatenest:' + board.cloudId, { config: { presence: { key: me.id }, broadcast: { self: false } } });
  ch.on('broadcast', { event: 'cursor' }, ({ payload }) => {
    remoteCursors.set(payload.uid, { ...payload, t: Date.now() });
    requestRender();
  });
  ch.on('broadcast', { event: 'live' }, ({ payload }) => {
    if (payload.item) remoteLive.set(payload.uid, payload.item);
    else remoteLive.delete(payload.uid);
    requestRender();
  });
  ch.on('broadcast', { event: 'ops' }, ({ payload }) => applyRemoteOps(payload));
  ch.on('presence', { event: 'sync' }, () => {
    const st = ch.presenceState();
    peers = {};
    for (const [key, metas] of Object.entries(st)) if (key !== me.id && metas[0]) peers[key] = metas[0];
    for (const id of [...remoteCursors.keys()]) if (!peers[id]) remoteCursors.delete(id);
    renderPeers();
  });
  ch.subscribe((status) => {
    if (status === 'SUBSCRIBED') ch.track({ name: me.name, color: me.color });
  });
  room = { ch, boardId: board.id };
}
function leaveRoom() {
  if (room && supa) supa.removeChannel(room.ch);
  room = null;
  peers = {};
  remoteCursors.clear();
  remoteLive.clear();
  renderPeers();
}

function renderPeers() {
  const el = $('#peers');
  el.innerHTML = '';
  for (const p of Object.values(peers).slice(0, 5)) {
    const d = document.createElement('span');
    d.className = 'peer';
    d.style.background = p.color;
    d.textContent = (p.name || '?').slice(0, 1).toUpperCase();
    d.title = p.name + ' is here';
    el.appendChild(d);
  }
  el.classList.toggle('hidden', !Object.keys(peers).length);
}

let lastCursorSend = 0;
function sendCursor(sx, sy) {
  if (!room || !me) return;
  const now = performance.now();
  if (now - lastCursorSend < 45) return;
  lastCursorSend = now;
  const [x, y] = toWorld(sx, sy);
  room.ch.send({ type: 'broadcast', event: 'cursor', payload: { uid: me.id, name: me.name, color: me.color, x, y } });
}
let lastLiveSend = 0;
function sendLive(item) {
  if (!room || !me) return;
  const now = performance.now();
  if (item && now - lastLiveSend < 80) return;
  lastLiveSend = now;
  room.ch.send({ type: 'broadcast', event: 'live', payload: { uid: me.id, item: item ? JSON.parse(JSON.stringify(item)) : null } });
}

// after any local change: send just what changed
function broadcastOps() {
  if (!room || !me || board.shared && board.linkAccess !== 'edit') return;
  ensureIds(board);
  const upserts = [];
  const now = new Map();
  for (const it of board.items) {
    const j = JSON.stringify(it);
    now.set(it.id, j);
    if (lastSent.get(it.id) !== j) upserts.push(it);
  }
  const deletes = [...lastSent.keys()].filter((id) => !now.has(id));
  lastSent = now;
  if (!upserts.length && !deletes.length) return;
  room.ch.send({ type: 'broadcast', event: 'ops', payload: { upserts, deletes, order: board.items.map((it) => it.id) } });
}

function applyRemoteOps({ upserts = [], deletes = [], order = null }) {
  const del = new Set(deletes);
  board.items = board.items.filter((it) => !del.has(it.id));
  for (const u of upserts) {
    const i = board.items.findIndex((it) => it.id === u.id);
    if (i >= 0) board.items[i] = u;
    else board.items.push(u);
  }
  if (order) {
    const pos = new Map(order.map((id, i) => [id, i]));
    board.items.sort((a, b) => (pos.get(a.id) ?? 1e9) - (pos.get(b.id) ?? 1e9));
  }
  for (const id of deletes) lastSent.delete(id);
  for (const u of upserts) lastSent.set(u.id, JSON.stringify(u));
  for (const it of state.selection) if (!board.items.includes(it)) state.selection.delete(it);
  afterRemoteChange();
}
function afterRemoteChange() {
  board.updated = Date.now();
  dirty = true;
  queueCloudPush(board);
  requestRender();
}

function drawRemote(c) {
  if (!remoteCursors.size && !remoteLive.size) return;
  // friends' in-progress strokes
  c.save();
  c.setTransform(dpr * cam.z, 0, 0, dpr * cam.z, dpr * cam.x, dpr * cam.y);
  for (const it of remoteLive.values()) {
    try { drawItem(c, it); } catch { /* ignore */ }
  }
  c.restore();
  // cursors
  const now = Date.now();
  for (const [id, cur] of remoteCursors) {
    if (now - cur.t > 8000) { remoteCursors.delete(id); continue; }
    const [sx, sy] = toScreen(cur.x, cur.y);
    c.save();
    c.translate(sx, sy);
    c.fillStyle = cur.color;
    c.strokeStyle = '#fff';
    c.lineWidth = 1.5;
    c.beginPath();
    c.moveTo(0, 0); c.lineTo(0, 17); c.lineTo(4.5, 13); c.lineTo(8, 20); c.lineTo(10.5, 19); c.lineTo(7, 12); c.lineTo(13, 12);
    c.closePath(); c.fill(); c.stroke();
    c.font = `600 11.5px ${getComputedStyle(document.body).fontFamily}`;
    const w = c.measureText(cur.name).width + 12;
    c.fillStyle = cur.color;
    c.beginPath();
    if (c.roundRect) c.roundRect(12, 20, w, 19, 9.5); else c.rect(12, 20, w, 19);
    c.fill();
    c.fillStyle = '#fff';
    c.textBaseline = 'middle';
    c.fillText(cur.name, 18, 30);
    c.restore();
  }
}

// account buttons
$('#homeAcct').addEventListener('click', () => $('#settingsBtn').click());
$('#acctSignIn').addEventListener('click', () => authAction('signin'));
$('#acctSignUp').addEventListener('click', () => authAction('signup'));
$('#acctMagic').addEventListener('click', () => authAction('magic'));
$('#acctSignOut').addEventListener('click', async () => {
  const s = await getSupa();
  if (s) await s.auth.signOut();
  toast('Signed out. Your boards stay on this device');
});
$('#acctSync').addEventListener('click', async () => {
  $('#acctSync').textContent = 'Syncing…';
  await syncAll();
  $('#acctSync').textContent = 'Synced ✓';
  setTimeout(() => ($('#acctSync').textContent = 'Sync now'), 1500);
});

/* =========================================================
   Era app switcher (Citenest · Tasknest · Slatenest)
   ========================================================= */
const appsMenu = $('#appsMenu');
document.querySelectorAll('[data-apps]').forEach((btn) =>
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!appsMenu.classList.contains('hidden')) { appsMenu.classList.add('hidden'); return; }
    appsMenu.classList.remove('hidden');
    const r = btn.getBoundingClientRect();
    appsMenu.style.top = r.bottom + 10 + 'px';
    appsMenu.style.left = clamp(r.right - appsMenu.offsetWidth, 8, window.innerWidth - appsMenu.offsetWidth - 8) + 'px';
  }));
document.addEventListener('pointerdown', (e) => {
  if (!appsMenu.classList.contains('hidden') && !e.target.closest('#appsMenu, [data-apps]')) appsMenu.classList.add('hidden');
});

/* =========================================================
   Boot
   ========================================================= */
buildStylePop();
refreshStyleUI();
buildCalc();
updateUndoButtons();
resize();
if (cam.x === 0 && cam.y === 0 && cam.z === 1 && !board.items.length) {
  cam.x = viewW / 2;
  cam.y = viewH / 2;
}
applyBoardChrome();
setTool('pen');
openHome(); // start on the home screen
ensureIds(board);
try {
  const hasSession = Object.keys(localStorage).some((k) => k.startsWith('sb-') && k.endsWith('-auth-token'));
  if (hasSession || pendingShare) getSupa();
} catch { /* storage blocked */ }

// for quick testing in the console
window.slatenest = { get board() { return board; }, recognize, prefs };
