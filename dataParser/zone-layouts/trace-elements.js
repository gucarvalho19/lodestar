'use strict';

(function (ZL) {
  const { SIZE, N, F } = ZL;

  // What survives an opening is "thick"; walls (1-2 px) vanish.
  function thickParts(fam, blocked) {
    const solid = new Uint8Array(N);
    for (let i = 0; i < N; i++) solid[i] = !blocked[i] && fam[i] !== F.BG ? 1 : 0;
    const opened = ZL.dilate(ZL.erode(solid, 1), 1);
    for (let i = 0; i < N; i++) opened[i] &= solid[i];
    return ZL.components(i => opened[i] === 1, 6);
  }

  function histogram(fam, px) {
    const h = new Array(ZL.FAMILIES).fill(0);
    for (const i of px) h[fam[i]]++;
    return h;
  }
  const modeOf = (h, skip = []) => h.reduce((best, v, k) => (!skip.includes(k) && v > h[best] ? k : best), skip.includes(0) ? 1 : 0);

  const neutral = (d, i) => Math.max(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]) - Math.min(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]) < 22;
  const FILLS = [
    { tone: 'main', fill: F.PURPLE, pick: (fam) => fam === F.PURPLE },
    { tone: 'alt', fill: F.GREEN, pick: (fam, d, i) => d[i * 4 + 1] > d[i * 4] + 25 && d[i * 4 + 1] > d[i * 4 + 2] + 15 && d[i * 4 + 1] >= 45 && d[i * 4 + 1] < 175 },
    { tone: 'optional', fill: F.GREY, pick: (fam, d, i) => neutral(d, i) && ZL.lumAt(d, i) >= 42 && ZL.lumAt(d, i) <= 115 },
    { tone: 'optional', fill: F.WHITE, pick: (fam, d, i) => neutral(d, i) && ZL.lumAt(d, i) > 175 },
    { tone: 'shared', fill: F.YELLOW, pick: (fam, d, i) => d[i * 4] >= 28 && d[i * 4] <= 80 && Math.abs(d[i * 4] - d[i * 4 + 1]) < 14 && d[i * 4 + 2] < d[i * 4] * 0.4 },
    { tone: 'blue', fill: F.BLUE, pick: (fam, d, i) => d[i * 4 + 2] >= 70 && d[i * 4 + 2] <= 190 && d[i * 4 + 2] > d[i * 4] + 40 && d[i * 4] < 90 && d[i * 4 + 1] < 100 },
  ];
  const TONE_OF_FILL = { [F.PURPLE]: 'main', [F.GREEN]: 'alt', [F.GREY]: 'optional', [F.BLUE]: 'blue' };
  const validBox = b => b.w >= 14 && b.h >= 14 && b.w <= 80 && b.h <= 80 && b.w / b.h >= 0.7 && b.w / b.h <= 1.4;
  const union = (a, b) => {
    const x0 = Math.min(a.x0, b.x0), y0 = Math.min(a.y0, b.y0), x1 = Math.max(a.x1, b.x1), y1 = Math.max(a.y1, b.y1);
    return { x0, y0, x1, y1, w: x1 - x0 + 1, h: y1 - y0 + 1, px: a.px.concat(b.px) };
  };
  const gap = (a, b) => Math.max(0, Math.max(a.x0, b.x0) - Math.min(a.x1, b.x1), Math.max(a.y0, b.y0) - Math.min(a.y1, b.y1));

  function fillPieces(fill) {
    const core = ZL.dilate(ZL.erode(fill, 1), 1);
    const pieces = ZL.components(i => core[i] === 1 && fill[i] === 1, 40);
    for (let merged = true; merged;) {
      merged = false;
      for (let a = 0; a < pieces.length && !merged; a++) for (let b = a + 1; b < pieces.length; b++) {
        if (gap(pieces[a], pieces[b]) > 30) continue;
        const u = union(pieces[a], pieces[b]);
        const touching = gap(pieces[a], pieces[b]) <= 3;
        if (!validBox(u) || (!touching && (validBox(pieces[a]) || validBox(pieces[b])))) continue;
        pieces.splice(b, 1); pieces[a] = u; merged = true; break;
      }
    }
    return pieces;
  }

  const boxDist = (shape, u, v) => (shape === 'diamond' ? Math.abs(u - 0.5) + Math.abs(v - 0.5) : Math.max(Math.abs(u - 0.5), Math.abs(v - 0.5)));

  function boxBands(c, shape) {
    const inner = [], centre = [];
    for (let y = c.y0; y <= c.y1; y++) for (let x = c.x0; x <= c.x1; x++) {
      const dd = boxDist(shape, (x - c.x0) / c.w, (y - c.y0) / c.h), i = y * SIZE + x;
      if (dd < 0.34) centre.push(i); else if (dd >= 0.39 && dd < 0.47) inner.push(i);
    }
    return { inner, centre };
  }

  function frameShare(c, fam, data, shape) {
    let light = 0, total = 0;
    for (let y = c.y0 - 4; y <= c.y1 + 4; y++) for (let x = c.x0 - 4; x <= c.x1 + 4; x++) {
      if (x < 0 || y < 0 || x >= SIZE || y >= SIZE) continue;
      const out = shape === 'diamond'
        ? (dd => dd > 0.5 && dd < 0.58)(boxDist('diamond', (x - c.x0) / c.w, (y - c.y0) / c.h))
        : x < c.x0 || x > c.x1 || y < c.y0 || y > c.y1;
      if (!out) continue;
      const i = y * SIZE + x;
      total++;
      if (ZL.lumAt(data, i) > 140 || fam[i] === F.YELLOW) light++;
    }
    return light / Math.max(total, 1);
  }

  // Found by fill first, so a dotted line touching a box does not hide it.
  function findBoxes(fam, data, blocked) {
    const boxes = [];
    const taken = new Uint8Array(N);
    for (const kind of FILLS) {
      const fill = new Uint8Array(N);
      for (let i = 0; i < N; i++) if (!blocked[i] && !taken[i] && kind.pick(fam[i], data, i)) fill[i] = 1;
      for (const c of fillPieces(fill)) {
        if (!validBox(c)) continue;
        const ix = Math.round(c.w * 0.12), iy = Math.round(c.h * 0.12);
        const corners = [[c.x0 + ix, c.y0 + iy], [c.x1 - ix, c.y0 + iy], [c.x0 + ix, c.y1 - iy], [c.x1 - ix, c.y1 - iy]];
        const shape = corners.filter(([x, y]) => fam[y * SIZE + x] === F.BG).length >= 3 ? 'diamond' : 'square';
        const own = new Uint8Array(N); c.px.forEach(i => { own[i] = 1; });
        const { inner, centre } = boxBands(c, shape);
        const fillShare = inner.filter(i => own[i]).length / Math.max(inner.length, 1);
        const solidShare = inner.filter(i => own[i] || ZL.lumAt(data, i) > 18).length / Math.max(inner.length, 1);
        if (fillShare < (kind.fill === F.PURPLE ? 0.18 : 0.3) || solidShare < 0.8) continue;
        if (frameShare(c, fam, data, shape) < 0.12) continue;
        takeRect(taken, c);
        boxes.push(makeBox(c, shape, kind.tone, kind.fill === F.YELLOW || frameYellow(c, fam), boxContent(centre, fam, data, kind.fill)));
      }
    }
    const ringFams = [[F.YELLOW, F.GOLD], [F.WHITE]];
    for (const fams of ringFams) for (const c of ZL.components(i => !blocked[i] && !taken[i] && fams.includes(fam[i]), 60)) {
      if (c.w < 28 || c.h < 28 || c.w > 84 || c.h > 84 || c.w / c.h < 0.75 || c.w / c.h > 1.33) continue;
      const ratio = c.area / (c.w * c.h);
      if (ratio > 0.5 || ratio < 0.06) continue;
      const ix = Math.round(c.w * 0.12), iy = Math.round(c.h * 0.12);
      const corners = [[c.x0 + ix, c.y0 + iy], [c.x1 - ix, c.y0 + iy], [c.x0 + ix, c.y1 - iy], [c.x1 - ix, c.y1 - iy]];
      const shape = corners.filter(([x, y]) => fam[y * SIZE + x] === F.BG).length >= 3 ? 'diamond' : 'square';
      const own = new Uint8Array(N); c.px.forEach(i => { own[i] = 1; });
      const { inner, centre } = boxBands(c, shape);
      const frame = inner.concat(centre).length ? c.px.filter(i => boxDist(shape, ((i % SIZE) - c.x0) / c.w, (((i / SIZE) | 0) - c.y0) / c.h) >= 0.38).length / c.area : 0;
      if (frame < 0.6) continue;
      const white = fams.includes(F.WHITE);
      const centreFill = centre.filter(i => fam[i] !== F.BG).length / Math.max(centre.length, 1);
      if (white && centreFill < 0.6) continue;
      const fillFam = white ? modeOf(histogram(fam, centre), [F.BG, F.WHITE]) : F.YELLOW;
      takeRect(taken, c);
      boxes.push(makeBox(c, shape, white ? (TONE_OF_FILL[fillFam] || 'main') : 'shared', !white, boxContent(centre, fam, data, fillFam)));
    }
    return boxes;
  }

  function takeRect(taken, c, pad = 5) {
    for (let y = Math.max(0, c.y0 - pad); y <= Math.min(SIZE - 1, c.y1 + pad); y++)
      for (let x = Math.max(0, c.x0 - pad); x <= Math.min(SIZE - 1, c.x1 + pad); x++) taken[y * SIZE + x] = 1;
  }

  function frameYellow(c, fam) {
    let y = 0, total = 0;
    for (let x = c.x0 - 2; x <= c.x1 + 2; x++) for (const yy of [c.y0 - 2, c.y1 + 2]) {
      if (x < 0 || yy < 0 || x >= SIZE || yy >= SIZE) continue;
      total++; if (fam[yy * SIZE + x] === F.YELLOW) y++;
    }
    return total > 0 && y / total > 0.3;
  }

  function makeBox(c, shape, tone, yellow, content) {
    return { kind: 'box', shape, cx: (c.x0 + c.x1) / 2, cy: (c.y0 + c.y1) / 2, size: Math.max(c.w, c.h) + 4,
      tone: yellow ? 'shared' : tone, ...content, x0: c.x0 - 5, y0: c.y0 - 5, x1: c.x1 + 5, y1: c.y1 + 5 };
  }

  function boxContent(centre, fam, data, fillFam) {
    const inCentre = new Uint8Array(N);
    centre.forEach(i => { inCentre[i] = 1; });
    const lightFill = fillFam === F.WHITE;
    const isDot = i => inCentre[i] && (lightFill ? ZL.lumAt(data, i) < 70 : ZL.lumAt(data, i) > 150);
    const blobs = ZL.components(isDot, 3);
    const h = histogram(fam, centre), total = centre.length || 1;
    const goldish = centre.filter(i => data[i * 4] > 140 && data[i * 4 + 1] > 130 && data[i * 4] - data[i * 4 + 1] < 70 && data[i * 4] > data[i * 4 + 2] + 35).length;
    const reddish = centre.filter(i => data[i * 4] > 150 && data[i * 4 + 1] < 85 && data[i * 4] > data[i * 4 + 2] + 40).length;
    const pale = centre.filter(i => ZL.lumAt(data, i) > 90 && (fam[i] === F.WHITE || fam[i] === F.GREY || fam[i] === F.OTHER)).length;
    if (h[F.BLUE] + h[F.CYAN] > total * 0.1) return { content: 'waypoint' };
    if (h[F.GOLD] + h[F.YELLOW] > total * 0.12 || (fillFam !== F.YELLOW && goldish > total * 0.2)) return { content: 'boss' };
    if (reddish > total * 0.1) return { content: 'special' };
    if (h[F.ORANGE] + h[F.BROWN] > total * 0.15) return { content: 'exit' };
    const dotsLike = blobs.length > 0 && blobs.length <= 9 && blobs.every(b => b.area <= 70 && b.w <= 12 && b.h <= 12 && b.w / b.h > 0.55 && b.w / b.h < 1.8);
    const dotPx = blobs.reduce((s, b) => s + b.area, 0);
    if (dotsLike && (lightFill || dotPx >= pale * 0.45)) return { content: 'dots', n: blobs.length };
    if (!lightFill && pale > total * 0.2) return { content: reddish > total * 0.03 || busyness(centre, data) > 7 ? 'special' : 'boss-optional' };
    if (dotsLike) return { content: 'dots', n: blobs.length };
    return { content: 'empty' };
  }

  function busyness(centre, data) {
    let switches = 0, rows = 0, lastY = -1, lastLight = false;
    for (const i of centre) {
      const y = (i / SIZE) | 0, light = ZL.lumAt(data, i) > 90;
      if (y !== lastY) { rows++; lastY = y; lastLight = light; continue; }
      if (light !== lastLight) { switches++; lastLight = light; }
    }
    return switches / Math.max(rows, 1);
  }

  function asIcon(part, h, data) {
    const { w, h: ht } = part, total = part.area;
    if (w < 10 || ht < 10 || w > 70 || ht > 80) return null;
    const share = k => h[k] / total;
    const base = { kind: 'icon', cx: (part.x0 + part.x1) / 2, cy: (part.y0 + part.y1) / 2, size: Math.max(w, ht), x0: part.x0, y0: part.y0, x1: part.x1, y1: part.y1 };
    const bluish = part.px.filter(i => data[i * 4 + 2] > 110 && data[i * 4 + 2] > data[i * 4] + 20).length / total;
    if (share(F.BLUE) + share(F.CYAN) > 0.35 || bluish > 0.4) return { ...base, icon: ht > w * 1.35 ? 'checkpoint' : 'waypoint' };
    if (share(F.ORANGE) + share(F.BROWN) > 0.5 && w > 14 && part.area / (w * ht) > 0.5 && ht >= w * 0.9) return { ...base, icon: 'exit' };
    if (share(F.GOLD) + share(F.YELLOW) > 0.5 && part.area / (w * ht) > 0.45 && w / ht > 0.6 && w / ht < 1.6) return { ...base, icon: 'boss' };
    return null;
  }

  function asDot(part, famMode) {
    const { w, h, area } = part;
    if (area < 12 || area > 300 || w > 22 || h > 22 || w / h < 0.6 || w / h > 1.6 || area / (w * h) < 0.5) return null;
    if (![F.ORANGE, F.GREEN, F.RED, F.YELLOW, F.WHITE, F.CYAN, F.BLUE].includes(famMode)) return null;
    return { kind: 'dot', fam: famMode, x: part.cx, y: part.cy, r: Math.sqrt(area / Math.PI) };
  }

  // Moore-neighbour outline.
  function outline(part, inPart) {
    const start = part.px.reduce((a, b) => (b < a ? b : a));
    const dirs = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
    const inside = (x, y) => x >= 0 && y >= 0 && x < SIZE && y < SIZE && inPart[y * SIZE + x];
    const pts = [];
    let x = start % SIZE, y = (start / SIZE) | 0, dir = 7;
    for (let guard = 0; guard < 20000; guard++) {
      pts.push([x, y]);
      let found = false;
      for (let k = 0; k < 8; k++) {
        const d = (dir + 6 + k) % 8, nx = x + dirs[d][0], ny = y + dirs[d][1];
        if (inside(nx, ny)) { x = nx; y = ny; dir = d; found = true; break; }
      }
      if (!found || (y * SIZE + x === start && pts.length > 2)) break;
    }
    return ZL.simplify(pts.concat([pts[0]]), 1.6);
  }

  function clearPart(p, inPart) { for (const i of p.px) inPart[i] = 0; }

  const LOOSE_MAX_AREA = 420;

  function looseSpots(fam, blocked) {
    const out = new Uint8Array(N);
    for (const c of ZL.components(i => !blocked[i] && fam[i] !== F.BG, 1)) {
      if (c.area <= LOOSE_MAX_AREA && c.w <= 26 && c.h <= 26) for (const i of c.px) out[i] = 1;
    }
    return out;
  }

  const GROUP = { [F.WHITE]: 1, [F.GREY]: 1, [F.GREEN]: 2, [F.ORANGE]: 3, [F.BROWN]: 3, [F.RED]: 3, [F.YELLOW]: 4, [F.GOLD]: 4,
    [F.BLUE]: 5, [F.CYAN]: 5, [F.PURPLE]: 6, [F.OTHER]: 7, [F.MAGENTA]: 8 };
  const LINE_THICKNESS = 4.5;
  const LINE_COLOURS = [F.GREEN, F.ORANGE, F.YELLOW, F.RED, F.CYAN, F.MAGENTA];

  function splitByGroup(p, fam) {
    const own = new Uint8Array(N);
    for (const i of p.px) own[i] = 1;
    const groups = new Map();
    for (const i of p.px) { const g = GROUP[fam[i]] || 7; if (!groups.has(g)) groups.set(g, true); }
    const subs = [];
    for (const g of groups.keys()) subs.push(...ZL.components(i => own[i] && (GROUP[fam[i]] || 7) === g, 4));
    return subs;
  }

  function thicknessOf(list) {
    const owner = new Int32Array(N).fill(-1);
    list.forEach((p, k) => p.px.forEach(i => { owner[i] = k; }));
    const skel = ZL.thin(ZL.maskFrom(list)), len = new Array(list.length).fill(0);
    for (let i = 0; i < N; i++) if (skel[i] && owner[i] >= 0) len[owner[i]]++;
    list.forEach((p, k) => { p.thickness = p.area / Math.max(len[k], 1); });
  }

  function findElements(fam, data, blockedIn) {
    const out = { boxes: findBoxes(fam, data, blockedIn), icons: [], dots: [], areas: [], strokeParts: [], unknown: [], backToThin: [] };
    const blocked = blockedIn.slice();
    const boxMask = new Uint8Array(N);
    for (const b of out.boxes) {
      for (let y = Math.max(0, b.y0); y <= Math.min(SIZE - 1, b.y1); y++)
        for (let x = Math.max(0, b.x0); x <= Math.min(SIZE - 1, b.x1); x++) { blocked[y * SIZE + x] = 1; boxMask[y * SIZE + x] = 1; }
    }
    const parts = thickParts(fam, blocked);
    const inPart = new Uint8Array(N);
    const rest = [];
    for (const p of parts) {
      const icon = asIcon(p, histogram(fam, p.px), data);
      if (icon) out.icons.push(icon); else rest.push(...splitByGroup(p, fam));
    }
    thicknessOf(rest);
    const loose = looseSpots(fam, blocked);
    const dropped = new Set();
    for (const p of rest) {
      for (const i of p.px) inPart[i] = 1;
      const hist = histogram(fam, p.px), mode = modeOf(hist, [F.BG]);
      const icon = (mode === F.BLUE || mode === F.CYAN || mode === F.OTHER) && p.area >= 120 ? asIcon(p, hist, data) : null;
      if (icon && icon.icon !== 'exit') { out.icons.push(icon); clearPart(p, inPart); continue; }
      const dot = loose[p.px[0]] ? asDot(p, mode) : null;
      if (!dot && p.area < 40) {
        if (mode !== F.OTHER) out.backToThin.push(p);
        else dropped.add(p);
        clearPart(p, inPart);
        continue;
      }
      if (dot) out.dots.push({ ...dot, px: p.px });
      else if ((p.area > 300 && (mode === F.BROWN || mode === F.PURPLE)) || (p.area > 1500 && (mode === F.ORANGE || mode === F.RED) && p.area / (p.w * p.h) > 0.25 && p.thickness > 12)) {
        out.areas.push({ kind: 'area', fam: mode, poly: outline(p, inPart) });
      } else if (mode === F.OTHER && p.thickness <= LINE_THICKNESS) {
      } else if (mode === F.WHITE || mode === F.GREY || (mode !== F.OTHER && p.thickness <= LINE_THICKNESS)) {
        out.backToThin.push(p);
      }
      else if (Math.max(p.w, p.h) >= 18 && mode !== F.OTHER && mode !== F.PURPLE) out.strokeParts.push({ part: p, fam: mode });
      else if (LINE_COLOURS.includes(mode)) out.backToThin.push(p);
      else out.unknown.push({ x0: p.x0, y0: p.y0, x1: p.x1, y1: p.y1, area: p.area, fam: mode });
      clearPart(p, inPart);
    }
    const coverParts = parts.filter(p => out.icons.some(c => c.x0 === p.x0 && c.y0 === p.y0));
    const fringe = p => modeOf(histogram(fam, p.px), [F.BG]) === F.OTHER && p.thickness <= LINE_THICKNESS;
    const coverRest = rest.filter(p => !out.backToThin.includes(p) && !dropped.has(p) && !fringe(p));
    const covered = ZL.dilate(ZL.maskFrom(coverParts.concat(coverRest)), 2);
    for (let i = 0; i < N; i++) if (boxMask[i]) covered[i] = 1;
    out.covered = covered;
    return out;
  }

  function dotChains(dots) {
    const chains = [], byFam = new Map();
    for (const d of dots) { if (!byFam.has(d.fam)) byFam.set(d.fam, []); byFam.get(d.fam).push(d); }
    for (const [fam, list] of byFam) {
      const left = list.slice();
      while (left.length) {
        const chain = [left.shift()];
        for (let grew = true; grew;) {
          grew = false;
          for (const end of [0, 1]) {
            const tip = end ? chain[chain.length - 1] : chain[0];
            let best = -1, bestD = Infinity;
            left.forEach((d, k) => { const dd = Math.hypot(d.x - tip.x, d.y - tip.y); if (dd < bestD) { bestD = dd; best = k; } });
            if (best >= 0 && bestD < Math.max(28, tip.r * 7)) {
              const [d] = left.splice(best, 1);
              if (end) chain.push(d); else chain.unshift(d);
              grew = true;
            }
          }
        }
        chains.push({ fam, dots: chain });
      }
    }
    return chains;
  }

  function strokes(strokeParts) {
    const byFam = new Map(), out = [];
    for (const s of strokeParts) { if (!byFam.has(s.fam)) byFam.set(s.fam, []); byFam.get(s.fam).push(s.part); }
    for (const [fam, parts] of byFam) {
      const skel = ZL.thin(ZL.maskFrom(parts));
      let len = 0;
      for (let i = 0; i < N; i++) len += skel[i];
      const area = parts.reduce((s, p) => s + p.area, 0);
      const width = Math.max(2, Math.min(12, area / Math.max(len, 1)));
      ZL.tracePaths(skel, 3).forEach(p => out.push({ fam, width, pts: ZL.simplify(p, 1.2) }));
    }
    return out;
  }

  Object.assign(ZL, { findElements, dotChains, strokes });
})(globalThis.ZL = globalThis.ZL || {});
