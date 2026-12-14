import { Directive, ElementRef, effect, inject, input } from '@angular/core';

const OUT = 96;
const FILL = 0.9;
const ALPHA_MIN = 24;
const pending = new Map<string, Promise<string>>();
const done = new Map<string, string>();

// Read through fetch so a file:// page (packaged app) does not taint the canvas.
async function load(src: string): Promise<ImageBitmap> {
  const res = await fetch(src);
  if (!res.ok) throw new Error(`icon ${res.status}`);
  return createImageBitmap(await res.blob());
}

// Game icons ship with uneven transparent margins, so crop to the drawn art and center it at one size.
async function trim(src: string): Promise<string> {
  const img = await load(src);
  try {
    return draw(img, src);
  } finally {
    img.close();
  }
}

function draw(img: ImageBitmap, src: string): string {
  const w = img.width;
  const h = img.height;
  const probe = document.createElement('canvas');
  probe.width = w;
  probe.height = h;
  const pctx = probe.getContext('2d', { willReadFrequently: true });
  if (!pctx || !w || !h) return src;
  pctx.drawImage(img, 0, 0);
  const data = pctx.getImageData(0, 0, w, h).data;
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 3] < ALPHA_MIN) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (x1 < 0) return src;
  const bw = x1 - x0 + 1;
  const bh = y1 - y0 + 1;
  const scale = (OUT * FILL) / Math.max(bw, bh);
  const dw = bw * scale;
  const dh = bh * scale;
  const out = document.createElement('canvas');
  out.width = OUT;
  out.height = OUT;
  const octx = out.getContext('2d');
  if (!octx) return src;
  octx.imageSmoothingQuality = 'high';
  octx.drawImage(img, x0, y0, bw, bh, (OUT - dw) / 2, (OUT - dh) / 2, dw, dh);
  return out.toDataURL('image/png');
}

// Remote icons are blocked by the page's connect-src, so they stay as they are.
const isLocal = (src: string): boolean => !/^https?:\/\//i.test(src) || src.startsWith(location.origin);

function trimmed(src: string): Promise<string> {
  if (!isLocal(src)) return Promise.resolve(src);
  let p = pending.get(src);
  if (!p) {
    p = trim(src)
      .catch(() => src)
      .then((out) => {
        done.set(src, out);
        return out;
      });
    pending.set(src, p);
  }
  return p;
}

@Directive({ selector: 'img[appTrimmedIcon]' })
export class TrimmedIconDirective {
  readonly appTrimmedIcon = input.required<string>();
  private readonly el = inject<ElementRef<HTMLImageElement>>(ElementRef);

  constructor() {
    effect(() => {
      const src = this.appTrimmedIcon();
      const img = this.el.nativeElement;
      const ready = done.get(src);
      img.src = ready ?? src;
      if (ready) return;
      void trimmed(src).then((out) => {
        if (this.appTrimmedIcon() === src) img.src = out;
      });
    });
  }
}
