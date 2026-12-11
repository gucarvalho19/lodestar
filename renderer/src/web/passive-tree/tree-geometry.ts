// Same math as PoB2 (PassiveTree.lua): a node sits on an orbit around its group, angle 0 = straight up, clockwise.

export interface GeoNode {
  id: number;
  group: number | null;
  orbit: number;
  orbitIndex: number;
  connections: readonly { id: number; orbit: number }[];
  notable?: boolean;
  keystone?: boolean;
  jewel?: boolean;
  onlyImage?: boolean;
  ascendancy?: string;
  ascendancyStart?: boolean;
  classesStart?: readonly string[];
}

export interface GeoTree {
  constants: { orbitRadii: readonly number[]; skillsPerOrbit: readonly number[]; orbitAnglesByOrbit?: readonly (readonly number[])[] };
  groups: Readonly<Record<string, { x: number; y: number }>>;
  nodes: Readonly<Record<string, GeoNode>>;
}

export interface Point {
  x: number;
  y: number;
}

// Canvas convention: angles from +x, y down, `ccw` = anticlockwise.
export type Segment =
  | { kind: 'line'; x1: number; y1: number; x2: number; y2: number }
  | { kind: 'arc'; cx: number; cy: number; r: number; start: number; end: number; ccw: boolean };

// Orbits with 16 and 40 slots are not evenly spaced.
const ANGLES_16 = [0, 30, 45, 60, 90, 120, 135, 150, 180, 210, 225, 240, 270, 300, 315, 330];
const ANGLES_40 = [
  0, 10, 20, 30, 40, 45, 50, 60, 70, 80, 90, 100, 110, 120, 130, 135, 140, 150, 160, 170, 180, 190, 200, 210, 220, 225, 230, 240, 250, 260,
  270, 280, 290, 300, 310, 315, 320, 330, 340, 350,
];
const DEG = Math.PI / 180;

// 0 = up, clockwise; `table` = tree.json's orbitAnglesByOrbit row when it has one.
function orbitAngle(skillsPerOrbit: number, index: number, table?: readonly number[]): number {
  if (table && Number.isFinite(table[index])) return table[index];
  if (skillsPerOrbit === 16) return (ANGLES_16[index] ?? 0) * DEG;
  if (skillsPerOrbit === 40) return (ANGLES_40[index] ?? 0) * DEG;
  return skillsPerOrbit > 0 ? ((2 * Math.PI) / skillsPerOrbit) * index : 0;
}

export function nodePosition(tree: GeoTree, node: GeoNode | undefined): Point | null {
  if (!node || node.group == null) return null;
  const g = tree.groups[String(node.group)];
  if (!g) return null;
  const k = tree.constants;
  const r = k.orbitRadii[node.orbit] ?? 0;
  const a = orbitAngle(k.skillsPerOrbit[node.orbit] ?? 0, node.orbitIndex, k.orbitAnglesByOrbit?.[node.orbit]);
  // x = group.x + sin(angle)·r, y = group.y − cos(angle)·r.
  return { x: g.x + Math.sin(a) * r, y: g.y - Math.cos(a) * r };
}

// Shortest signed turn, in (−π, π].
function turn(a: number, b: number): number {
  let d = (b - a) % (2 * Math.PI);
  if (d > Math.PI) d -= 2 * Math.PI;
  if (d <= -Math.PI) d += 2 * Math.PI;
  return d;
}

function arcBetween(cx: number, cy: number, r: number, p1: Point, p2: Point): Segment {
  const start = Math.atan2(p1.y - cy, p1.x - cx);
  const d = turn(start, Math.atan2(p2.y - cy, p2.x - cx));
  return { kind: 'arc', cx, cy, r, start, end: start + d, ccw: d < 0 };
}

// PoB2 rules: an arc of the connection's orbit (sign = side), same-orbit nodes follow the orbit, else a line; arcs ≤ 180°.
export function connector(tree: GeoTree, from: GeoNode, to: GeoNode, connOrbit: number): Segment | null {
  const p1 = nodePosition(tree, from);
  const p2 = nodePosition(tree, to);
  if (!p1 || !p2) return null;
  const radii = tree.constants.orbitRadii;
  const line: Segment = { kind: 'line', x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y };
  if (connOrbit !== 0 && radii[Math.abs(connOrbit)]) {
    const r = radii[Math.abs(connOrbit)];
    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    const dist = Math.hypot(dx, dy);
    if (dist === 0 || dist >= r * 2) return line;
    const perp = Math.sqrt(r * r - (dist * dist) / 4) * (connOrbit > 0 ? 1 : -1);
    const cx = p1.x + dx / 2 + perp * (dy / dist);
    const cy = p1.y + dy / 2 - perp * (dx / dist);
    return arcBetween(cx, cy, r, p1, p2);
  }
  if (connOrbit === 0 && from.group === to.group && from.orbit === to.orbit && from.orbit > 0) {
    const g = tree.groups[String(from.group)];
    if (g) return arcBetween(g.x, g.y, radii[from.orbit] ?? 0, p1, p2);
  }
  return line;
}

export type NodeKind = 'normal' | 'notable' | 'keystone' | 'start' | 'jewel';

// Tree units.
export const NODE_RADIUS: Readonly<Record<NodeKind, number>> = { normal: 40, notable: 60, jewel: 60, keystone: 100, start: 100 };
export const LINE_WIDTH = 10;

export function nodeKind(node: GeoNode): NodeKind {
  if (node.classesStart?.length || node.ascendancyStart) return 'start';
  if (node.keystone) return 'keystone';
  if (node.jewel) return 'jewel';
  if (node.notable) return 'notable';
  return 'normal';
}

export function visibleIn(node: GeoNode, ascendancy: string | null): boolean {
  if (node.onlyImage) return false;
  return ascendancy ? node.ascendancy === ascendancy : !node.ascendancy;
}
