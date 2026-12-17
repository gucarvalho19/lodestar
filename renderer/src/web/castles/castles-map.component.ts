import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import type { Castle } from '../background/bridge';
import { I18n, TPipe } from '../i18n/i18n';
import { CastlesEmblemComponent, CastlesGlyphComponent, CastlesMarkComponent } from './castles-art.component';
import { FACTIONS, FORTRESS_COMMANDERS, factionInfo, inDanger, sameAccount } from './castles-data';
import { span, parseTime } from './castles-time';

const STEP = 42;
const PAD = 100;
// Extra room at the bottom so the legend does not cover the last row.
const PAD_BOTTOM = 160;
const MIN_W = 400;
const FOCUS_W = 700;
// Room around a picked lord's castles when the view moves to them.
const PICK_PAD = 140;
const PILL_CHAR = 9.4;
const ZOOM_IN = 1.25;
const WHEEL_IN = 1.15;
const TIP_W = 240;

interface MapNode {
  c: Castle;
  x: number;
  y: number;
  r: number;
  color: string;
  mine: boolean;
  danger: boolean;
  fort: boolean;
  pill: string;
  pillW: number;
}

interface MapLink {
  key: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  front: boolean;
}

@Component({
  selector: 'app-castles-map',
  imports: [TPipe, CastlesEmblemComponent, CastlesGlyphComponent, CastlesMarkComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './castles-map.component.html',
  styleUrl: './castles-map.component.scss',
  host: { '(window:mousemove)': 'drag($event)', '(window:mouseup)': 'dragEnd()' },
})
export class CastlesMapComponent {
  private i18n = inject(I18n);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly castles = input.required<Castle[]>();
  readonly account = input('');
  readonly now = input(0);
  // Lord picked in the ranking: their castles light up and the view moves to them.
  readonly picked = input<string | null>(null);
  readonly clearPick = output<void>();

  protected readonly factions = FACTIONS;
  protected readonly onlyMine = signal(false);
  protected readonly hover = signal<{ n: MapNode; left: number; top: number } | null>(null);

  private readonly bounds = computed(() => {
    const list = this.castles();
    const xs = list.map((c) => c.x);
    const ys = list.map((c) => c.y);
    const minX = Math.min(0, ...xs);
    const minY = Math.min(0, ...ys);
    const w = (Math.max(0, ...xs) - minX) * STEP + 2 * PAD;
    const h = (Math.max(0, ...ys) - minY) * STEP + PAD + PAD_BOTTOM;
    return { minX, minY, w, h };
  });

  protected readonly nodes = computed<MapNode[]>(() => {
    const { minX, minY } = this.bounds();
    const acc = this.account();
    return this.castles().map((c) => {
      const mine = sameAccount(c.account, acc);
      const danger = inDanger(c);
      const pill = mine && danger ? 'castles.map.both' : mine ? 'castles.map.yours' : danger ? 'castles.map.attacked' : '';
      const text = pill ? this.i18n.t(pill) : '';
      return {
        c,
        x: (c.x - minX) * STEP + PAD,
        y: (c.y - minY) * STEP + PAD,
        r: 17 + Math.min(8, Math.log10(c.commanders + 1) * 2.4),
        color: factionInfo(c.faction).medal,
        mine,
        danger,
        fort: c.commanders >= FORTRESS_COMMANDERS,
        pill: text,
        pillW: text.length * PILL_CHAR + 16,
      };
    });
  });

  // Neighbour lists use the official index, never the position in the list (the API skips numbers).
  protected readonly links = computed<MapLink[]>(() => {
    const byIndex = new Map(this.nodes().map((n) => [n.c.index, n]));
    const out: MapLink[] = [];
    for (const a of this.nodes())
      for (const j of a.c.adjacent) {
        const b = byIndex.get(j);
        if (!b || j <= a.c.index) continue;
        out.push({ key: a.c.index + '-' + j, x1: a.x, y1: a.y, x2: b.x, y2: b.y, front: a.c.faction !== b.c.faction });
      }
    return out;
  });

  protected readonly mine = computed(() => this.nodes().filter((n) => n.mine));
  protected readonly pickedNodes = computed(() => {
    const p = this.picked();
    return p ? this.nodes().filter((n) => sameAccount(n.c.account, p)) : [];
  });
  protected readonly pickedSet = computed(() => new Set(this.pickedNodes().map((n) => n.c.index)));

  constructor() {
    // Only a new pick moves the view: a refresh of the castles every few minutes must not.
    effect(() => {
      const p = this.picked();
      untracked(() => (p ? this.showNodes(this.pickedNodes()) : this.fit()));
    });
  }

  // Fits the view around the given castles, keeping the map's proportions.
  private showNodes(list: readonly MapNode[]): void {
    if (!list.length) return;
    const { w: fullW, h: fullH } = this.bounds();
    const xs = list.map((n) => n.x);
    const ys = list.map((n) => n.y);
    const ratio = fullH / fullW;
    const boxW = Math.max(...xs) - Math.min(...xs) + 2 * PICK_PAD;
    const boxH = Math.max(...ys) - Math.min(...ys) + 2 * PICK_PAD;
    const w = Math.min(fullW, Math.max(MIN_W, boxW, boxH / ratio));
    const h = w * ratio;
    const cx = (Math.max(...xs) + Math.min(...xs)) / 2;
    const cy = (Math.max(...ys) + Math.min(...ys)) / 2;
    this.setView(cx - w / 2, cy - h / 2, w, h);
    this.host.nativeElement.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  protected readonly deco = computed(() => {
    const { w, h } = this.bounds();
    const cx = w / 2;
    const cy = h / 2;
    const far = Math.max(w, h);
    const rays = Array.from({ length: 12 }, (_, a) => {
      const t = (a * Math.PI) / 6;
      return { x1: cx + Math.cos(t) * 180, y1: cy + Math.sin(t) * 180, x2: cx + Math.cos(t) * far, y2: cy + Math.sin(t) * far };
    });
    const marks = [
      [w * 0.15, cy],
      [w * 0.85, cy],
      [cx, h * 0.08],
      [cx, h * 0.92],
    ];
    return { cx, cy, rings: [180, 330, 480, 640, 820], rays, marks };
  });

  private readonly view = signal<[number, number, number, number] | null>(null);
  protected readonly viewBox = computed(() => {
    const { w, h } = this.bounds();
    return (this.view() ?? [0, 0, w, h]).join(' ');
  });
  protected readonly size = computed(() => this.bounds());

  private dragFrom: { x: number; y: number; vx: number; vy: number } | null = null;
  protected readonly dragging = signal(false);

  private current(): [number, number, number, number] {
    const { w, h } = this.bounds();
    return this.view() ?? [0, 0, w, h];
  }

  protected zoomBy(k: number, px?: number, py?: number): void {
    const { w: fullW, h: fullH } = this.bounds();
    const [x, y, w, h] = this.current();
    const cx = px ?? x + w / 2;
    const cy = py ?? y + h / 2;
    const nw = Math.min(fullW, Math.max(MIN_W, w / k));
    const nh = nw * (fullH / fullW);
    this.setView(cx - ((cx - x) * nw) / w, cy - ((cy - y) * nh) / h, nw, nh);
  }

  // Keeps the view over the map: dragging or zooming at an edge never leaves only empty space.
  private setView(x: number, y: number, w: number, h: number): void {
    const { w: fullW, h: fullH } = this.bounds();
    const clamp = (v: number, max: number) => Math.min(Math.max(v, 0), Math.max(0, max));
    this.view.set([clamp(x, fullW - w), clamp(y, fullH - h), w, h]);
  }

  protected zoomIn(): void {
    this.zoomBy(ZOOM_IN);
  }

  protected zoomOut(): void {
    this.zoomBy(1 / ZOOM_IN);
  }

  protected fit(): void {
    this.view.set(null);
  }

  focus(index: number): void {
    const n = this.nodes().find((x) => x.c.index === index);
    if (!n) return;
    const { w, h } = this.bounds();
    const fw = Math.min(FOCUS_W, w);
    const fh = fw * (h / w);
    this.setView(n.x - fw / 2, n.y - fh / 2, fw, fh);
    this.host.nativeElement.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  protected wheel(e: WheelEvent, svg: Element): void {
    e.preventDefault();
    const r = svg.getBoundingClientRect();
    const [x, y, w, h] = this.current();
    this.zoomBy(e.deltaY < 0 ? WHEEL_IN : 1 / WHEEL_IN, x + ((e.clientX - r.left) / r.width) * w, y + ((e.clientY - r.top) / r.height) * h);
  }

  protected dragStart(e: MouseEvent): void {
    if (e.button !== 0) return;
    const [x, y] = this.current();
    this.dragFrom = { x: e.clientX, y: e.clientY, vx: x, vy: y };
    this.dragging.set(true);
  }

  protected drag(e: MouseEvent): void {
    if (!this.dragFrom) return;
    const svg = this.host.nativeElement.querySelector('svg.war');
    if (!svg) return;
    const r = svg.getBoundingClientRect();
    const [, , w, h] = this.current();
    this.setView(this.dragFrom.vx - ((e.clientX - this.dragFrom.x) / r.width) * w, this.dragFrom.vy - ((e.clientY - this.dragFrom.y) / r.height) * h, w, h);
  }

  protected dragEnd(): void {
    this.dragFrom = null;
    this.dragging.set(false);
  }

  protected showTip(n: MapNode, e: MouseEvent, box: HTMLElement): void {
    const r = box.getBoundingClientRect();
    this.hover.set({ n, left: Math.max(0, Math.min(e.clientX - r.left + 16, r.width - TIP_W)), top: e.clientY - r.top + 16 });
  }

  protected num(n: number): string {
    return n.toLocaleString(this.i18n.locale());
  }

  protected taken(c: Castle): string {
    const at = parseTime(c.captured);
    return at ? span(this.i18n, this.now() - at) : '';
  }
}
