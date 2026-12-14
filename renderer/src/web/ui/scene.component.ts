import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

interface Palette {
  sky: [string, string, string];
  far: string;
  mid: string;
  near: string;
  glow: string;
  water: string;
  fog: string;
}

const PALETTES: Record<number, Palette> = {
  1: { sky: ['#0b1018', '#1a2533', '#2b3644'], far: '#1c2530', mid: '#131a22', near: '#0a0d11', glow: '#ff8a3d', water: '#3d5670', fog: 'rgba(150,170,190,.10)' },
  2: { sky: ['#140c0a', '#3a2016', '#6b3a1f'], far: '#3b2418', mid: '#26170f', near: '#120b07', glow: '#ffb35c', water: '#7a5434', fog: 'rgba(220,160,100,.10)' },
  3: { sky: ['#07110f', '#11261f', '#1e3a2e'], far: '#15291f', mid: '#0d1b14', near: '#060d09', glow: '#ffc66b', water: '#2f5a4c', fog: 'rgba(140,190,160,.10)' },
  4: { sky: ['#070d16', '#122238', '#22405e'], far: '#16273a', mid: '#0e1a28', near: '#070c13', glow: '#ffd08a', water: '#3a6a95', fog: 'rgba(150,190,230,.10)' },
  5: { sky: ['#0d0b10', '#251a24', '#3a2a33'], far: '#241b24', mid: '#171117', near: '#0b080b', glow: '#ff7e4a', water: '#5a4656', fog: 'rgba(200,170,190,.08)' },
  6: { sky: ['#120d08', '#33230f', '#5a3c17'], far: '#33240f', mid: '#22180a', near: '#0f0a05', glow: '#ffc067', water: '#6d5530', fog: 'rgba(230,190,120,.08)' },
  7: { sky: ['#0a0f14', '#1d2a36', '#3a4c5c'], far: '#2a3846', mid: '#1a242e', near: '#0b1015', glow: '#ffd9a0', water: '#5f7c96', fog: 'rgba(220,235,250,.12)' },
};

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

function rng(seed: number) {
  let x = seed || 1;
  return () => ((x = Math.imul(x ^ (x >>> 15), 2246822507) ^ Math.imul(x ^ (x >>> 13), 3266489909)) >>> 0) / 4294967296;
}

function ridge(r: () => number, base: number, amp: number, steps: number): string {
  let d = `M0 400 L0 ${base}`;
  for (let i = 0; i <= steps; i++) {
    const x = (i / steps) * 1000;
    const y = base - r() * amp + (i % 2 ? amp * 0.25 : 0);
    d += ` L${x.toFixed(0)} ${y.toFixed(0)}`;
  }
  return d + ' L1000 400 Z';
}

@Component({
  selector: 'app-scene',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: ':host{display:block;position:absolute;inset:0;overflow:hidden} svg{width:100%;height:100%;display:block}',
  template: `
  @let s = scene();
  <svg viewBox="0 0 1000 400" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <defs>
      <linearGradient [attr.id]="'sky' + uid()" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" [attr.stop-color]="s.p.sky[0]" />
        <stop offset=".55" [attr.stop-color]="s.p.sky[1]" />
        <stop offset="1" [attr.stop-color]="s.p.sky[2]" />
      </linearGradient>
      <radialGradient [attr.id]="'moon' + uid()">
        <stop offset="0" stop-color="rgba(255,250,235,.9)" />
        <stop offset=".25" stop-color="rgba(220,225,235,.35)" />
        <stop offset="1" stop-color="rgba(220,225,235,0)" />
      </radialGradient>
      <radialGradient [attr.id]="'glow' + uid()">
        <stop offset="0" [attr.stop-color]="s.p.glow" stop-opacity=".9" />
        <stop offset="1" [attr.stop-color]="s.p.glow" stop-opacity="0" />
      </radialGradient>
      <linearGradient [attr.id]="'water' + uid()" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" [attr.stop-color]="s.p.water" stop-opacity=".55" />
        <stop offset="1" [attr.stop-color]="s.p.near" stop-opacity=".9" />
      </linearGradient>
    </defs>
    <rect width="1000" height="400" [attr.fill]="'url(#sky' + uid() + ')'" />
    <circle [attr.cx]="s.moonX" cy="70" r="120" [attr.fill]="'url(#moon' + uid() + ')'" />
    @for (c of s.clouds; track $index) {
      <ellipse [attr.cx]="c.x" [attr.cy]="c.y" [attr.rx]="c.rx" ry="16" fill="rgba(0,0,0,.28)" />
    }
    <path [attr.d]="s.far" [attr.fill]="s.p.far" />
    <path [attr.d]="s.mid" [attr.fill]="s.p.mid" />
    @if (s.ruin) {
      <g [attr.transform]="'translate(' + s.ruinX + ' 150)'" [attr.fill]="s.p.mid">
        <rect x="0" y="20" width="18" height="90" /><rect x="22" y="0" width="14" height="110" />
        <rect x="40" y="35" width="26" height="75" /><path d="M40 35 l13 -18 l13 18z" />
      </g>
    }
    <rect x="0" y="290" width="1000" height="110" [attr.fill]="'url(#water' + uid() + ')'" />
    @for (w of s.waves; track $index) {
      <line [attr.x1]="w.x" [attr.x2]="w.x + w.l" [attr.y1]="w.y" [attr.y2]="w.y" [attr.stroke]="s.p.water" stroke-width="1.2" opacity=".55" />
    }
    <circle [attr.cx]="s.fireX" cy="285" r="70" [attr.fill]="'url(#glow' + uid() + ')'" opacity=".55" />
    <path [attr.d]="s.near" [attr.fill]="s.p.near" />
    @for (t of s.trees; track $index) {
      <path [attr.d]="t" [attr.fill]="s.p.near" />
    }
    <rect width="1000" height="400" [attr.fill]="s.p.fog" />
  </svg>`,
})
export class SceneComponent {
  readonly act = input(1);
  readonly seed = input('');

  protected readonly uid = computed(() => `-${this.act()}-${hash(this.seed()) % 100000}`);

  protected readonly scene = computed(() => {
    const p = PALETTES[this.act()] ?? PALETTES[1];
    const r = rng(hash(this.seed() + ':' + this.act()));
    const trees: string[] = [];
    const nTrees = 3 + Math.floor(r() * 4);
    for (let i = 0; i < nTrees; i++) {
      const x = r() < 0.5 ? r() * 220 : 780 + r() * 220;
      const h = 120 + r() * 140;
      const w = 6 + r() * 6;
      const base = 330;
      trees.push(
        `M${x} ${base} L${x + w * 0.3} ${base - h} L${x - 30 - r() * 30} ${base - h * 0.7} L${x + w * 0.2} ${base - h * 0.78} L${x + 40 + r() * 30} ${base - h * 0.9} L${x + w * 0.6} ${base - h * 0.82} L${x + w} ${base} Z`,
      );
    }
    return {
      p,
      moonX: 380 + r() * 300,
      far: ridge(r, 210, 90, 9),
      mid: ridge(r, 260, 70, 13),
      near: `M0 400 L0 ${330 + r() * 20} Q 250 ${300 + r() * 30} 420 ${345} T 1000 ${320 + r() * 25} L1000 400 Z`,
      clouds: Array.from({ length: 4 }, () => ({ x: r() * 1000, y: 30 + r() * 90, rx: 90 + r() * 140 })),
      waves: Array.from({ length: 14 }, () => ({ x: r() * 1000, y: 300 + r() * 80, l: 20 + r() * 70 })),
      fireX: 600 + r() * 300,
      ruin: r() > 0.35,
      ruinX: 200 + r() * 520,
      trees,
    };
  });
}
