// Zone layout tracer, part 3: draws the analysed layout as an SVG in the app's style (dark, copper,
// blue for the route, own icons). Text is not drawn here: labels are shown by the app in the player's language.
'use strict';

(function (ZL) {
  const { SIZE, F } = ZL;

  const LINE = { [F.GREEN]: '#9cc0f0', [F.CYAN]: '#9cc0f0', [F.BLUE]: '#9cc0f0', [F.ORANGE]: '#c98a52', [F.YELLOW]: '#e8d36a',
    [F.RED]: '#ec6a5a', [F.WHITE]: '#e4ded3', [F.GREY]: '#a89f90', [F.GOLD]: '#e8d36a', [F.BROWN]: '#ff9b4a', [F.PURPLE]: '#ec6a5a', [F.OTHER]: '#a89f90', [F.MAGENTA]: '#ec6a5a' };
  const AREA = { [F.BROWN]: '#ff9b4a', [F.ORANGE]: '#ff9b4a', [F.PURPLE]: '#ec6a5a', [F.RED]: '#ec6a5a' };
  const RING = { main: '#c98a52', optional: '#a89f90', alt: '#7fd18b', shared: '#e8d36a', blue: '#6f9ad6' };
  const FILL = { main: '#24201c', optional: '#2b2621', alt: '#1c2a1f', shared: '#24201c', blue: '#1b2130' };
  const f1 = v => Number(v).toFixed(1);

  function skull(color) {
    return `<path d="M0-9c-5.5 0-9 3.6-9 8.2 0 2.8 1.3 4.6 3 5.6V8h3V6h2v2h2V6h2v2h3V4.8c1.7-1 3-2.8 3-5.6C9-5.4 5.5-9 0-9z" fill="${color}"/>`
      + '<circle cx="-3.4" cy="-.6" r="2.2" fill="#181613"/><circle cx="3.4" cy="-.6" r="2.2" fill="#181613"/>';
  }

  // Own icons, drawn around (0,0) in a 30 x 30 box.
  const ICON = {
    entrance: '<path d="M-6 8V-1a6 6 0 0 1 12 0v9" fill="none" stroke="#d0a36c" stroke-width="2" stroke-linecap="round"/><path d="M-9 8h18" stroke="#d0a36c" stroke-width="2" stroke-linecap="round"/>',
    exit: '<path d="M-7 9V-1a7 7 0 0 1 14 0v10z" fill="#ff9b4a"/><path d="M-3.2 9V1.5a3.2 3.2 0 0 1 6.4 0V9z" fill="#181613"/>',
    boss: skull('#ec6a5a'),
    'boss-optional': skull('#a89f90'),
    waypoint: '<circle r="10" fill="none" stroke="#9cc0f0" stroke-width="2"/><path d="M0-6.5L5.5 0 0 6.5-5.5 0z" fill="#9cc0f0"/>',
    checkpoint: '<path d="M0-12l3.2 6v12h-6.4V-6z" fill="#9cc0f0"/><path d="M-7 9h14" stroke="#6f9ad6" stroke-width="2.4" stroke-linecap="round"/>',
    question: '<circle r="10" fill="#2b2621" stroke="#a89f90" stroke-width="2"/><path d="M-3.4-3.2a3.4 3.4 0 1 1 4.6 3.2c-1 .4-1.2 1-1.2 2.2" fill="none" stroke="#e4ded3" stroke-width="2.2" stroke-linecap="round"/><circle cy="6.2" r="1.4" fill="#e4ded3"/>',
    you: '<path d="M0 11C-5 4-8 0-8-4a8 8 0 0 1 16 0c0 4-3 8-8 15z" fill="#e8d36a"/><circle cy="-4" r="3.4" fill="#181613"/>',
    special: '<path d="M0-10l2.6 6.2L9 -6.4 5.6 0 9 6.4 2.6 4.2 0 10-2.6 4.2-9 6.4-5.6 0-9-6.4-2.6-3.8z" fill="#ff9b4a"/><circle r="2.6" fill="#181613"/>',
  };

  function smoothPath(pts) {
    if (pts.length < 3) return `M${pts.map(p => `${f1(p[0])} ${f1(p[1])}`).join(' L')}`;
    let d = `M${pts[0][0]} ${pts[0][1]}`;
    for (let i = 1; i < pts.length - 1; i++) {
      const mx = (pts[i][0] + pts[i + 1][0]) / 2, my = (pts[i][1] + pts[i + 1][1]) / 2;
      d += ` Q${pts[i][0]} ${pts[i][1]} ${f1(mx)} ${f1(my)}`;
    }
    const last = pts[pts.length - 1];
    return `${d} L${last[0]} ${last[1]}`;
  }

  function boxSvg(b) {
    const s = Math.max(24, Math.min(52, b.size * 0.86)), k = f1(s / 30), ring = RING[b.tone] || RING.main;
    const frame = b.shape === 'diamond'
      ? `<rect x="${f1(-s * 0.36)}" y="${f1(-s * 0.36)}" width="${f1(s * 0.72)}" height="${f1(s * 0.72)}" rx="${f1(s * 0.12)}" transform="rotate(45)" fill="${FILL[b.tone]}" stroke="${ring}" stroke-width="2"/>`
      : `<rect x="${f1(-s / 2)}" y="${f1(-s / 2)}" width="${f1(s)}" height="${f1(s)}" rx="${f1(s * 0.24)}" fill="${FILL[b.tone]}" stroke="${ring}" stroke-width="2"/>`;
    let inner = '';
    if (b.content === 'dots') {
      const color = b.tone === 'optional' ? '#cdc4b5' : '#f1ebe0';
      inner = `<text y="6.5" text-anchor="middle" font-family="Cinzel, Georgia, serif" font-weight="700" font-size="18" fill="${color}">${b.n}</text>`;
    } else if (b.content === 'empty') inner = b.tone === 'main' ? ICON.entrance : '';
    else inner = ICON[b.content] || '';
    return `<g transform="translate(${f1(b.cx)} ${f1(b.cy)})">${frame}<g transform="scale(${k})">${inner}</g></g>`;
  }

  function iconSvg(ic) {
    const k = f1(Math.max(0.7, Math.min(1.7, ic.size / 26)));
    const halo = ic.icon === 'waypoint' || ic.icon === 'checkpoint' ? '<circle r="14" fill="#6f9ad6" opacity=".16"/>' : '';
    return `<g transform="translate(${f1(ic.cx)} ${f1(ic.cy)}) scale(${k})">${halo}${ICON[ic.icon] || ''}</g>`;
  }

  const pathGroup = (paths, attrs) => (paths.length
    ? `<g fill="none" stroke-linecap="round" stroke-linejoin="round" ${attrs}>${paths.map(p => `<path d="${smoothPath(p)}"/>`).join('')}</g>` : '');

  const svgDoc = body => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SIZE} ${SIZE}" width="${SIZE}" height="${SIZE}">${body}</svg>`;

  // Full SVG in the app style. linesOnly = walls and thin lines in white only (used to score the match).
  function toSvg(a, { linesOnly = false } = {}) {
    if (linesOnly) {
      return svgDoc(a.walls.map(w => pathGroup([w.pts], `stroke="#fff" stroke-width="${f1(Math.max(1.7, Math.min(7, (w.width || 1.7) * 0.85)))}"`)).join('')
        + a.lines.map(l => pathGroup([l.pts], 'stroke="#fff" stroke-width="2.4"')).join('')
        + a.strokes.map(s => pathGroup([s.pts], `stroke="#fff" stroke-width="${f1(s.width)}"`)).join('')
        + a.chains.map(c => c.dots.map(d => `<circle cx="${f1(d.x)}" cy="${f1(d.y)}" r="${f1(Math.max(2.4, d.r))}" fill="#fff"/>`).join('')).join(''));
    }
    const parts = ['<defs><filter id="glow" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="2" result="b"/>'
      + '<feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>'];
    a.areas.forEach(ar => {
      const c = AREA[ar.fam] || '#ff9b4a';
      parts.push(`<path d="M${ar.poly.map(p => p.join(' ')).join(' L')}Z" fill="${c}" fill-opacity=".2" stroke="${c}" stroke-opacity=".45" stroke-width="1.2"/>`);
    });
    // Walls keep their weight: thin outlines stay thin, thick grid edges and dashes stay thick.
    const groups = new Map();
    for (const w of a.walls) {
      const sw = Math.max(w.dim ? 1.4 : 1.6, Math.min(7, (w.width || 1.6) * 0.85));
      const key = `${w.dim ? 1 : 0}|${(Math.round(sw * 2) / 2).toFixed(1)}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(w.pts);
    }
    for (const [key, paths] of [...groups].sort((p, q) => p[0].localeCompare(q[0]))) {
      const [dim, sw] = key.split('|');
      parts.push(pathGroup(paths, dim === '1' ? `stroke="#8f877a" stroke-width="${sw}" opacity=".75"` : `stroke="#cdc4b5" stroke-width="${sw}" opacity=".85"`));
    }
    a.lines.forEach(l => {
      const route = l.fam === F.GREEN;
      parts.push(pathGroup([l.pts], `stroke="${LINE[l.fam]}" stroke-width="${route ? 3.2 : 2.4}"${route ? ' filter="url(#glow)"' : ''}`));
    });
    a.strokes.forEach(s => parts.push(pathGroup([s.pts], `stroke="${LINE[s.fam] || '#c98a52'}" stroke-width="${f1(s.width)}"`)));
    a.chains.forEach(c => c.dots.forEach(d => parts.push(`<circle cx="${f1(d.x)}" cy="${f1(d.y)}" r="${f1(Math.max(2.4, d.r))}" fill="${LINE[c.fam]}"/>`)));
    a.boxes.forEach(b => parts.push(boxSvg(b)));
    a.icons.forEach(ic => parts.push(iconSvg(ic)));
    return svgDoc(parts.join(''));
  }

  // Legend helpers for preview pages.
  const boxPreview = (tone, content, n) => boxSvg({ cx: 15, cy: 15, size: 30, shape: 'square', tone, content, n });
  const iconPreview = icon => iconSvg({ cx: 15, cy: 15, size: 26, icon });

  Object.assign(ZL, { toSvg, boxPreview, iconPreview });
})(globalThis.ZL = globalThis.ZL || {});
