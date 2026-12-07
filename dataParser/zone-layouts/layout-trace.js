// Zone layout tracer, part 4 (entry point): analyses a reference layout image (Exile-UI, MIT) and redraws it in the
// app's style, then scores how well our lines match the reference. Text written on the reference images is
// not traced: it comes from labels.json (pt and en) and the matching areas are skipped here.
// Needs trace-core.js, trace-elements.js and trace-draw.js loaded first (globalThis.ZL).
'use strict';

const LayoutTrace = (() => {
  const { SIZE, N, F } = ZL;
  const FRAME = 6;
  const THIN_COLOURS = [F.GREEN, F.ORANGE, F.YELLOW, F.RED, F.CYAN, F.MAGENTA];

  function blockRect(blocked, x0, y0, x1, y1, pad = 0) {
    for (let y = Math.max(0, y0 - pad); y <= Math.min(SIZE - 1, y1 + pad); y++)
      for (let x = Math.max(0, x0 - pad); x <= Math.min(SIZE - 1, x1 + pad); x++) blocked[y * SIZE + x] = 1;
  }

  // A wall path is "dim" (grey grid, faint outline) when its pixels are darker than the usual white walls.
  function isDim(pts, data) {
    let sum = 0, n = 0;
    for (const [x, y] of pts) {
      let best = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx >= 0 && ny >= 0 && nx < SIZE && ny < SIZE) best = Math.max(best, ZL.lumAt(data, ny * SIZE + nx));
      }
      sum += best; n++;
    }
    return n > 0 && sum / n < 150;
  }

  // Stroke thickness of each wall piece (area / skeleton length), per pixel: thin outlines vs thick grid edges.
  function thicknessMap(mask) {
    const parts = ZL.components(i => mask[i] === 1, 1);
    const owner = new Int32Array(N).fill(-1);
    parts.forEach((p, k) => p.px.forEach(i => { owner[i] = k; }));
    const skel = ZL.thin(ZL.close1(mask)), len = new Array(parts.length).fill(0);
    for (let i = 0; i < N; i++) if (skel[i] && owner[i] >= 0) len[owner[i]]++;
    const out = new Float32Array(N);
    parts.forEach((p, k) => { const t = p.area / Math.max(len[k], 1); p.px.forEach(i => { out[i] = t; }); });
    return out;
  }

  // Colours of the written text, by label tone.
  const TONE_TEST = {
    white: (r, g, b) => Math.min(r, g, b) > 150 && Math.max(r, g, b) - Math.min(r, g, b) < 60,
    grey: (r, g, b) => Math.max(r, g, b) - Math.min(r, g, b) < 40 && (r + g + b) / 3 > 90,
    cyan: (r, g, b) => g > 140 && b > 140 && r < 140,
    green: (r, g, b) => g > 120 && g > r + 50 && g > b + 40,
    yellow: (r, g, b) => r > 170 && g > 170 && b < 120,
  };

  // Shrinks a hand-placed label box to the text pixels of its colours (the box only needs to be close).
  function snapLabel(data, label) {
    const tests = [TONE_TEST[label.tone] || TONE_TEST.white, TONE_TEST[label.hl] || TONE_TEST.cyan];
    let x0 = SIZE, y0 = SIZE, x1 = -1, y1 = -1, n = 0;
    for (let y = Math.max(0, label.box[1] - 8); y <= Math.min(SIZE - 1, label.box[3] + 8); y++) {
      for (let x = Math.max(0, label.box[0] - 8); x <= Math.min(SIZE - 1, label.box[2] + 8); x++) {
        const i = (y * SIZE + x) * 4;
        if (!tests.some(t => t(data[i], data[i + 1], data[i + 2]))) continue;
        n++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
    }
    return n < 20 ? label : { ...label, box: [Math.max(0, x0 - 2), Math.max(0, y0 - 2), Math.min(SIZE - 1, x1 + 2), Math.min(SIZE - 1, y1 + 2)] };
  }

  function analyze(data, { labels = [], hide = [], icons = [] } = {}) {
    const fam = ZL.familyMap(data);
    // The reference images have a thin white frame on the border; text, photos and odd game icons are left out.
    const blocked = new Uint8Array(N);
    blockRect(blocked, 0, 0, SIZE - 1, FRAME - 1); blockRect(blocked, 0, SIZE - FRAME, SIZE - 1, SIZE - 1);
    blockRect(blocked, 0, 0, FRAME - 1, SIZE - 1); blockRect(blocked, SIZE - FRAME, 0, SIZE - 1, SIZE - 1);
    const snapped = labels.map(l => snapLabel(data, l));
    snapped.forEach(l => blockRect(blocked, l.box[0], l.box[1], l.box[2], l.box[3], 3));
    hide.forEach(h => blockRect(blocked, h[0], h[1], h[2], h[3]));

    const el = ZL.findElements(fam, data, blocked);
    const free = i => !blocked[i] && !el.covered[i];
    const wallMask = new Uint8Array(N), refMask = new Uint8Array(N);
    const colourMasks = new Map(THIN_COLOURS.map(c => [c, new Uint8Array(N)]));
    for (let i = 0; i < N; i++) {
      if (!free(i)) continue;
      const f = fam[i];
      if (f === F.WHITE || f === F.GREY) { wallMask[i] = 1; refMask[i] = 1; } else if (colourMasks.has(f)) { colourMasks.get(f)[i] = 1; refMask[i] = 1; }
    }
    // Thick strokes and dots are lines too: they count in the match score.
    el.strokeParts.forEach(s => s.part.px.forEach(i => { refMask[i] = 1; }));
    el.dots.forEach(d => d.px.forEach(i => { refMask[i] = 1; }));
    const width = thicknessMap(wallMask);
    const walls = ZL.maskToPaths(wallMask).map(pts => ({ pts, dim: isDim(pts, data), width: Math.max(...pts.map(([x, y]) => width[y * SIZE + x])) }));
    const lines = [];
    for (const [f, m] of colourMasks) ZL.maskToPaths(m).forEach(pts => lines.push({ fam: f, pts }));

    let unknownPx = el.unknown.reduce((s, u) => s + u.area, 0);
    for (let i = 0; i < N; i++) if (free(i) && fam[i] === F.OTHER && ZL.lumAt(data, i) > 90) unknownPx++;
    return {
      walls, lines, strokes: ZL.strokes(el.strokeParts), chains: ZL.dotChains(el.dots),
      boxes: el.boxes, icons: el.icons.concat(icons.map(ic => ({ kind: 'icon', ...ic }))), areas: el.areas,
      unknown: el.unknown, unknownPx, refMask, labels: snapped,
    };
  }

  // recall = share of the reference lines covered by ours; precision = share of ours that lies on the reference.
  function score(refMask, oursMask, tol = 3) {
    const refD = ZL.dilate(refMask, tol, true), oursD = ZL.dilate(oursMask, tol, true);
    let ref = 0, refHit = 0, ours = 0, oursHit = 0;
    for (let i = 0; i < N; i++) {
      if (refMask[i]) { ref++; if (oursD[i]) refHit++; }
      if (oursMask[i]) { ours++; if (refD[i]) oursHit++; }
    }
    // A layout with (almost) no lines, only icons and text, matches by definition.
    return { recall: ref >= 60 ? refHit / ref : 1, precision: ours ? oursHit / ours : 1 };
  }

  return { SIZE, analyze, toSvg: ZL.toSvg, score, boxPreview: ZL.boxPreview, iconPreview: ZL.iconPreview };
})();

if (typeof module !== 'undefined') module.exports = LayoutTrace;
