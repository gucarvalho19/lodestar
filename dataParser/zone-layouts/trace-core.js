// Load order: trace-core.js, trace-elements.js, trace-draw.js, layout-trace.js.
'use strict';

(function (ZL) {
  const SIZE = 600;
  const N = SIZE * SIZE;

  const F = { BG: 0, WHITE: 1, GREY: 2, GREEN: 3, ORANGE: 4, YELLOW: 5, CYAN: 6, BLUE: 7, PURPLE: 8, BROWN: 9, RED: 10, GOLD: 11, OTHER: 12, MAGENTA: 13 };
  const FAMILIES = 14;

  function family(r, g, b) {
    const max = Math.max(r, g, b), min = Math.min(r, g, b), sat = max - min, lum = (r + g + b) / 3;
    if (max < 40) return F.BG;
    if (r > 140 && b > 140 && g < 110) return F.MAGENTA;
    if (g > 70 && g > r + 35 && g > b + 30) return F.GREEN;
    if (g > 150 && b > 150 && r < 120) return F.CYAN;
    if (b > 130 && b > r + 30 && b >= g) return F.BLUE;
    if (r > 170 && g > 150 && b < 90 && Math.abs(r - g) < 70) return F.YELLOW;
    if (r > 180 && g >= 60 && g < 170 && b < 90) return F.ORANGE;
    if (sat < 45 && lum > 165) return F.WHITE;
    if (sat < 45 && lum > 62) return F.GREY;
    if (r > 120 && g > 85 && b < 110 && r > b + 50 && g > b + 25) return F.GOLD;
    if (r >= 30 && r <= 125 && b >= 30 && b <= 135 && g < 50 && b >= r * 0.6) return F.PURPLE;
    if (r > 150 && g < 90 && b < 90) return F.RED;
    if (r > 60 && r < 220 && g < r * 0.62 && b < 60) return F.BROWN;
    return F.OTHER;
  }

  function familyMap(data) {
    const out = new Uint8Array(N);
    for (let i = 0; i < N; i++) out[i] = family(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]);
    return out;
  }

  const lumAt = (data, i) => (data[i * 4] + data[i * 4 + 1] + data[i * 4 + 2]) / 3;

  function components(pick, minArea = 1) {
    const seen = new Uint8Array(N), parts = [];
    const stack = new Int32Array(N);
    for (let s = 0; s < N; s++) {
      if (seen[s] || !pick(s)) continue;
      let top = 0, x0 = SIZE, y0 = SIZE, x1 = 0, y1 = 0, sx = 0, sy = 0;
      const px = [];
      stack[top++] = s; seen[s] = 1;
      while (top) {
        const i = stack[--top]; px.push(i);
        const x = i % SIZE, y = (i / SIZE) | 0;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        sx += x; sy += y;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= SIZE || ny >= SIZE) continue;
          const n = ny * SIZE + nx;
          if (!seen[n] && pick(n)) { seen[n] = 1; stack[top++] = n; }
        }
      }
      if (px.length >= minArea) parts.push({ px, area: px.length, x0, y0, x1, y1, w: x1 - x0 + 1, h: y1 - y0 + 1, cx: sx / px.length, cy: sy / px.length });
    }
    return parts;
  }

  function erode(mask, r) {
    const out = new Uint8Array(N);
    for (let y = r; y < SIZE - r; y++) for (let x = r; x < SIZE - r; x++) {
      let all = 1;
      for (let dy = -r; dy <= r && all; dy++) for (let dx = -r; dx <= r; dx++) if (!mask[(y + dy) * SIZE + x + dx]) { all = 0; break; }
      out[y * SIZE + x] = all;
    }
    return out;
  }

  function dilate(mask, r, round = false) {
    const out = new Uint8Array(N);
    for (let i = 0; i < N; i++) {
      if (!mask[i]) continue;
      const x = i % SIZE, y = (i / SIZE) | 0;
      for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
        if (round && dx * dx + dy * dy > r * r) continue;
        const nx = x + dx, ny = y + dy;
        if (nx >= 0 && ny >= 0 && nx < SIZE && ny < SIZE) out[ny * SIZE + nx] = 1;
      }
    }
    return out;
  }

  // Closes 1 px gaps left by JPEG compression before thinning.
  function close1(mask) {
    const out = mask.slice();
    for (let y = 1; y < SIZE - 1; y++) for (let x = 1; x < SIZE - 1; x++) {
      const i = y * SIZE + x;
      if (mask[i]) continue;
      if ((mask[i - 1] && mask[i + 1]) || (mask[i - SIZE] && mask[i + SIZE]) ||
          (mask[i - SIZE - 1] && mask[i + SIZE + 1]) || (mask[i - SIZE + 1] && mask[i + SIZE - 1])) out[i] = 1;
    }
    return out;
  }

  // Zhang-Suen thinning.
  function thin(mask) {
    const m = mask.slice();
    const at = (x, y) => m[y * SIZE + x];
    let changed = true;
    while (changed) {
      changed = false;
      for (let pass = 0; pass < 2; pass++) {
        const del = [];
        for (let y = 1; y < SIZE - 1; y++) for (let x = 1; x < SIZE - 1; x++) {
          if (!m[y * SIZE + x]) continue;
          const p = [at(x, y - 1), at(x + 1, y - 1), at(x + 1, y), at(x + 1, y + 1), at(x, y + 1), at(x - 1, y + 1), at(x - 1, y), at(x - 1, y - 1)];
          const B = p[0] + p[1] + p[2] + p[3] + p[4] + p[5] + p[6] + p[7];
          if (B < 2 || B > 6) continue;
          let A = 0;
          for (let k = 0; k < 8; k++) if (!p[k] && p[(k + 1) % 8]) A++;
          if (A !== 1) continue;
          if (pass === 0 ? (p[0] * p[2] * p[4] || p[2] * p[4] * p[6]) : (p[0] * p[2] * p[6] || p[0] * p[4] * p[6])) continue;
          del.push(y * SIZE + x);
        }
        for (const i of del) m[i] = 0;
        if (del.length) changed = true;
      }
    }
    return m;
  }

  const NB = [[0, -1], [1, 0], [0, 1], [-1, 0], [1, -1], [1, 1], [-1, 1], [-1, -1]];

  function tracePaths(skel, minLen = 3) {
    const visited = new Uint8Array(N), paths = [];
    const nbrs = i => {
      const x = i % SIZE, y = (i / SIZE) | 0, out = [];
      for (const [dx, dy] of NB) {
        const nx = x + dx, ny = y + dy;
        if (nx >= 0 && ny >= 0 && nx < SIZE && ny < SIZE && skel[ny * SIZE + nx]) out.push(ny * SIZE + nx);
      }
      return out;
    };
    const walk = start => {
      const path = [start]; visited[start] = 1;
      let cur = start;
      for (;;) {
        const next = nbrs(cur).find(n => !visited[n]);
        if (next === undefined) {
          const join = nbrs(cur).find(n => n !== path[path.length - 2] && visited[n]);
          if (join !== undefined && path.length > 2) path.push(join);
          break;
        }
        path.push(next); visited[next] = 1; cur = next;
      }
      if (path.length >= minLen) paths.push(path.map(i => [i % SIZE, (i / SIZE) | 0]));
    };
    for (let i = 0; i < N; i++) if (skel[i] && !visited[i] && nbrs(i).length === 1) walk(i);
    for (let i = 0; i < N; i++) if (skel[i] && !visited[i]) walk(i);
    return bridgeEnds(paths);
  }

  function bridgeEnds(paths, reach = 4) {
    const owner = new Int32Array(N).fill(-1);
    paths.forEach((p, k) => p.forEach(([x, y]) => { owner[y * SIZE + x] = k; }));
    return paths.map((p, k) => {
      const out = p.slice();
      for (const end of [0, 1]) {
        const [ex, ey] = end ? out[out.length - 1] : out[0];
        let best = null, bestD = reach * reach + 1;
        for (let dy = -reach; dy <= reach; dy++) for (let dx = -reach; dx <= reach; dx++) {
          const x = ex + dx, y = ey + dy, d = dx * dx + dy * dy;
          if (x < 0 || y < 0 || x >= SIZE || y >= SIZE || d < 2 || d >= bestD) continue;
          const o = owner[y * SIZE + x];
          if (o >= 0 && o !== k) { best = [x, y]; bestD = d; }
        }
        if (best) end ? out.push(best) : out.unshift(best);
      }
      return out;
    });
  }

  // Ramer-Douglas-Peucker.
  function simplify(pts, eps) {
    if (pts.length < 3) return pts;
    const [ax, ay] = pts[0], [bx, by] = pts[pts.length - 1];
    const len = Math.hypot(bx - ax, by - ay);
    let worst = 0, idx = 0;
    for (let i = 1; i < pts.length - 1; i++) {
      const d = len < 1 ? Math.hypot(pts[i][0] - ax, pts[i][1] - ay)
        : Math.abs((by - ay) * pts[i][0] - (bx - ax) * pts[i][1] + bx * ay - by * ax) / len;
      if (d > worst) { worst = d; idx = i; }
    }
    if (worst <= eps) return [pts[0], pts[pts.length - 1]];
    return simplify(pts.slice(0, idx + 1), eps).slice(0, -1).concat(simplify(pts.slice(idx), eps));
  }

  function maskToPaths(mask, eps = 1.1) {
    return tracePaths(thin(close1(mask))).map(p => simplify(p, eps));
  }

  function maskFrom(parts) {
    const m = new Uint8Array(N);
    for (const p of parts) for (const i of p.px) m[i] = 1;
    return m;
  }

  Object.assign(ZL, { SIZE, N, F, FAMILIES, family, familyMap, lumAt, components, erode, dilate, close1, thin, tracePaths, simplify, maskToPaths, maskFrom });
})(globalThis.ZL = globalThis.ZL || {});
