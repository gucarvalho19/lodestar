// Whole tree in grey with the stage's points on top: white = taken before, orange = new in this stage. Pure, no Angular.
import { LINE_WIDTH, NODE_RADIUS, connector, nodeKind, nodePosition, visibleIn, type GeoNode, type GeoTree, type Point, type Segment } from '../../passive-tree/tree-geometry';

export interface TreeStagePaint {
  tree: GeoTree;
  nodes: ReadonlySet<number>;
  before: ReadonlySet<number>;
  startNode: number | null;
  // Points that only count with weapon set 1 or 2.
  set1?: ReadonlySet<number>;
  set2?: ReadonlySet<number>;
}

const GREY_LINE = '#2e2a24';
const GREY_NODE = '#3a342c';
const KEPT = '#e4ded3';
const ADDED = '#ff9b4a';
const START = '#e8b04a';
// Weapon set 1 red and set 2 green, as in the game and in Path of Building.
const SET1 = '#e5484d';
const SET2 = '#45d483';
// Tree units around the stage's points, so a small stage is not zoomed in too far.
const MIN_SPAN = 5000;
const PAD = 0.12;

function addSegment(ctx: CanvasPath, s: Segment): void {
  if (s.kind === 'line') {
    ctx.moveTo(s.x1, s.y1);
    ctx.lineTo(s.x2, s.y2);
    return;
  }
  ctx.moveTo(s.cx + s.r * Math.cos(s.start), s.cy + s.r * Math.sin(s.start));
  ctx.arc(s.cx, s.cy, s.r, s.start, s.end, s.ccw);
}

const mainTree = (n: GeoNode | undefined): n is GeoNode => !!n && visibleIn(n, null);

// Main-tree points of the stage (the ascendancy sits elsewhere on the tree and is only counted).
export function stagePoints(tree: GeoTree, nodes: ReadonlySet<number>): { main: number; ascendancy: number } {
  let main = 0;
  let ascendancy = 0;
  for (const id of nodes) {
    const n = tree.nodes[String(id)];
    if (!n || n.onlyImage || n.classesStart?.length || n.ascendancyStart) continue;
    if (n.ascendancy) ascendancy++;
    else main++;
  }
  return { main, ascendancy };
}

function frame(tree: GeoTree, ids: Iterable<number>): { cx: number; cy: number; span: number } | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const id of ids) {
    const n = tree.nodes[String(id)];
    const p = mainTree(n) ? nodePosition(tree, n) : null;
    if (!p) continue;
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  if (!Number.isFinite(minX)) return null;
  return { cx: (minX + maxX) / 2, cy: (minY + maxY) / 2, span: Math.max(MIN_SPAN, maxX - minX, maxY - minY) * (1 + PAD * 2) };
}

// Zoom chosen by the player: scale 1 = whole tree, centre in tree units. null = fit the stage's points.
export interface TreeView {
  scale: number;
  cx: number;
  cy: number;
}

export interface TreeFrame {
  unit: number;
  // Pixels per tree unit at scale 1 (whole tree).
  base: number;
  scale: number;
  cx: number;
  cy: number;
  // Scale that fits the stage's points (the default view) and the zoom limits.
  fitScale: number;
  minScale: number;
  maxScale: number;
}

const MAX_ZOOM_OVER_FIT = 8;
const wholeFrames = new WeakMap<GeoTree, ReturnType<typeof frame>>();
function wholeFrame(tree: GeoTree): ReturnType<typeof frame> {
  if (!wholeFrames.has(tree)) wholeFrames.set(tree, frame(tree, Object.values(tree.nodes).map((n) => n.id)));
  return wholeFrames.get(tree) ?? null;
}

// Scale is relative to the whole tree, so a zoomed view stays the same when the stage changes.
function treeFrame(tree: GeoTree, taken: Iterable<number>, width: number, height: number, view: TreeView | null): TreeFrame | null {
  const whole = wholeFrame(tree);
  const fit = frame(tree, taken);
  if (!whole || !fit || width <= 0 || height <= 0) return null;
  const fitScale = whole.span / fit.span;
  const v = view ?? { scale: fitScale, cx: fit.cx, cy: fit.cy };
  const base = Math.min(width, height) / whole.span;
  return {
    unit: base * v.scale,
    base,
    scale: v.scale,
    cx: v.cx,
    cy: v.cy,
    fitScale,
    minScale: 1,
    maxScale: Math.max(MAX_ZOOM_OVER_FIT, fitScale * MAX_ZOOM_OVER_FIT),
  };
}

export function paintStageTree(canvas: HTMLCanvasElement, width: number, height: number, p: TreeStagePaint, view: TreeView | null = null): TreeFrame | null {
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.max(1, Math.round(width * dpr));
  canvas.height = Math.max(1, Math.round(height * dpr));
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const taken = new Set(p.nodes);
  if (p.startNode != null) taken.add(p.startNode);
  const f = treeFrame(p.tree, taken, width, height, view);
  if (!f) return null;
  const unit = f.unit;
  ctx.setTransform(unit * dpr, 0, 0, unit * dpr, (width / 2 - f.cx * unit) * dpr, (height / 2 - f.cy * unit) * dpr);
  ctx.lineCap = 'round';
  const px = (n: number) => n / unit;

  const grey = new Path2D();
  const kept = new Path2D();
  const added = new Path2D();
  const set1 = new Path2D();
  const set2 = new Path2D();
  const setOf = (id: number) => (p.set1?.has(id) ? 1 : p.set2?.has(id) ? 2 : 0);
  const nodes = Object.values(p.tree.nodes);
  const pos = new Map<number, Point>();
  // The class start counts as taken before: its first line is new only when the point it reaches is.
  const wasBefore = (id: number) => id === p.startNode || p.before.has(id);
  for (const n of nodes) {
    if (!mainTree(n)) continue;
    const at = nodePosition(p.tree, n);
    if (at) pos.set(n.id, at);
  }
  const drawn = new Set<string>();
  for (const n of nodes) {
    if (!pos.has(n.id)) continue;
    for (const c of n.connections) {
      const to = p.tree.nodes[String(c.id)];
      const key = n.id < c.id ? `${n.id}-${c.id}` : `${c.id}-${n.id}`;
      if (!pos.has(c.id) || !to || drawn.has(key)) continue;
      drawn.add(key);
      const seg = connector(p.tree, n, to, c.orbit);
      if (!seg) continue;
      const both = taken.has(n.id) && taken.has(c.id);
      const set = both ? setOf(n.id) || setOf(c.id) : 0;
      addSegment(!both ? grey : set === 1 ? set1 : set === 2 ? set2 : wasBefore(n.id) && wasBefore(c.id) ? kept : added, seg);
    }
  }
  ctx.strokeStyle = GREY_LINE;
  ctx.lineWidth = Math.max(px(1), LINE_WIDTH);
  ctx.stroke(grey);
  for (const [path, color] of [
    [kept, KEPT],
    [added, ADDED],
    [set1, SET1],
    [set2, SET2],
  ] as const) {
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.7)';
    ctx.lineWidth = Math.max(px(4.5), LINE_WIDTH * 2);
    ctx.stroke(path);
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(px(2.5), LINE_WIDTH);
    ctx.stroke(path);
  }

  for (const n of nodes) {
    const at = pos.get(n.id);
    if (!at) continue;
    const kind = nodeKind(n);
    const r = NODE_RADIUS[kind];
    ctx.beginPath();
    if (n.id === p.startNode) {
      ctx.arc(at.x, at.y, Math.max(px(5), r), 0, Math.PI * 2);
      ctx.strokeStyle = START;
      ctx.lineWidth = px(2);
      ctx.stroke();
      continue;
    }
    if (!taken.has(n.id)) {
      if (kind === 'start') continue;
      ctx.arc(at.x, at.y, Math.max(px(1.2), r * 0.8), 0, Math.PI * 2);
      ctx.fillStyle = GREY_NODE;
      ctx.fill();
      continue;
    }
    ctx.arc(at.x, at.y, Math.max(px(kind === 'normal' ? 3 : 4.5), r), 0, Math.PI * 2);
    const set = setOf(n.id);
    ctx.fillStyle = set === 1 ? SET1 : set === 2 ? SET2 : p.before.has(n.id) ? KEPT : ADDED;
    ctx.fill();
    // A weapon set point new in this stage keeps the orange "new" ring.
    const freshSet = set && !p.before.has(n.id);
    ctx.strokeStyle = freshSet ? ADDED : 'rgba(0, 0, 0, 0.75)';
    ctx.lineWidth = px(freshSet ? 2 : 1);
    ctx.stroke();
  }
  return f;
}
