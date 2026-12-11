'use strict';

const TraceRunner = (() => {
  const S = LayoutTrace.SIZE;

  function loadImage(src) {
    return new Promise((ok, fail) => {
      const img = new Image();
      img.onload = () => ok(img);
      img.onerror = () => fail(new Error(`image failed to load: ${String(src).slice(0, 80)}`));
      img.src = src;
    });
  }

  function pixelsOf(img) {
    const c = document.createElement('canvas'); c.width = c.height = S;
    const ctx = c.getContext('2d'); ctx.drawImage(img, 0, 0, S, S);
    return ctx.getImageData(0, 0, S, S).data;
  }

  async function maskOfSvg(svg) {
    const img = await loadImage('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg));
    const data = pixelsOf(img), mask = new Uint8Array(S * S);
    for (let i = 0; i < mask.length; i++) mask[i] = data[i * 4 + 3] > 60 ? 1 : 0;
    return mask;
  }

  // red = only in the reference, copper = only in ours, white = in both.
  function overlayCanvas(refMask, oursMask) {
    const c = document.createElement('canvas'); c.width = c.height = S;
    const ctx = c.getContext('2d'), out = ctx.createImageData(S, S);
    for (let i = 0; i < refMask.length; i++) {
      const r = refMask[i], o = oursMask[i];
      const col = r && o ? [240, 236, 228] : r ? [255, 90, 90] : o ? [201, 138, 82] : [8, 7, 6];
      out.data.set([col[0], col[1], col[2], 255], i * 4);
    }
    ctx.putImageData(out, 0, 0);
    return c;
  }

  async function run(src, { overlay = 'canvas', labels = [], hide = [], icons = [] } = {}) {
    const a = LayoutTrace.analyze(pixelsOf(await loadImage(src)), { labels, hide, icons });
    const svg = LayoutTrace.toSvg(a);
    const ours = await maskOfSvg(LayoutTrace.toSvg(a, { linesOnly: true }));
    const sc = LayoutTrace.score(a.refMask, ours);
    const ov = overlayCanvas(a.refMask, ours);
    return {
      svg, recall: sc.recall, precision: sc.precision, unknownPx: a.unknownPx,
      markers: a.boxes.map(b => `${b.tone}:${b.content === 'dots' ? b.n : b.content}${b.shape === 'diamond' ? '◇' : ''}`),
      icons: a.icons.map(i => i.icon), dots: a.chains.reduce((s, c) => s + c.dots.length, 0), areas: a.areas.length,
      strokes: a.strokes.length, unknown: a.unknown.map(u => [u.x0, u.y0, u.x1, u.y1, u.area]), labels: a.labels,
      overlay: overlay === 'webp' ? ov.toDataURL('image/webp', 0.85) : ov,
    };
  }

  return { loadImage, run };
})();
