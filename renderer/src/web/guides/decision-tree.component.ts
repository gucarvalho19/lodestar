import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { DataService } from '../background/data.service';
import { TPipe } from '../i18n/i18n';

@Component({
  selector: 'app-decision-tree',
  imports: [TPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="tree" role="img" [attr.aria-label]="'dt.aria' | t">
      <div class="node n"><b>{{ 'dt.normal' | t }}</b><span>{{ 'dt.mods0' | t }}</span></div>
      <div class="edge"><span>{{ gn('Orb of Transmutation') }}</span></div>
      <div class="node m"><b>{{ 'dt.magic' | t }}</b><span>{{ 'dt.mods1' | t }}</span></div>
      <div class="edge"><span>{{ gn('Orb of Augmentation') }}</span></div>
      <div class="node m"><b>{{ 'dt.magic' | t }}</b><span>{{ 'dt.mods2' | t }}</span></div>
      <div class="edge short"></div>
      <div class="ask"><span>{{ 'dt.ask' | t }}</span></div>

      <div class="branches">
        <div class="col yes">
          <em>{{ 'dt.yes' | t }}</em>
          <div class="node ok"><b>{{ 'dt.regal' | t }}</b><span>{{ 'dt.keeps' | t }}</span></div>
          <div class="edge short"></div>
          <div class="node r"><b>{{ 'dt.rare' | t }}</b><span>{{ 'dt.mods3' | t }}</span></div>
        </div>
        <div class="col no">
          <em>{{ 'dt.no' | t }}</em>
          <div class="node bad"><b>{{ gn('Orb of Alchemy') }}</b><span>{{ 'dt.alchemy' | t }}</span></div>
          <div class="edge short"></div>
          <div class="node r"><b>{{ 'dt.rare' | t }}</b><span>{{ 'dt.mods4' | t }}</span></div>
        </div>
      </div>
      <div class="foot">{{ 'dt.foot' | t }}</div>
    </div>
  `,
  styles: `
    :host {
      display: block;
    }
    .tree {
      display: flex;
      flex-direction: column;
      align-items: center;
      padding: 22px 16px;
      border: 1px solid var(--line);
      border-radius: 16px;
      background: #0e0b08;
    }
    .node {
      min-width: 220px;
      padding: 9px 18px;
      border: 1px solid #5a4a3a;
      border-radius: 10px;
      text-align: center;
      background: #1c1814;
      b {
        display: block;
        font-weight: 600;
      }
      span {
        display: block;
        font-size: var(--fs-sm);
        color: var(--muted);
      }
      &.n b {
        color: #e4e0d8;
      }
      &.m {
        border-color: #3d4a8a;
        background: #0f1224;
        b {
          color: #9aa6ff;
        }
      }
      &.r {
        border-color: #8a7a2c;
        background: #17140a;
        b {
          color: #f0d36a;
        }
      }
      &.ok {
        border-color: #4f7a5c;
        background: #121d16;
        b {
          color: #bfe6c9;
        }
      }
      &.bad {
        border-color: #8a5a48;
        background: #20140f;
        b {
          color: #efc2ae;
        }
      }
    }
    .edge {
      display: flex;
      align-items: center;
      width: 2px;
      height: 34px;
      margin: 0 auto;
      background: #7a6246;
      position: relative;
      &.short {
        height: 20px;
      }
      span {
        position: absolute;
        left: 12px;
        white-space: nowrap;
        font-size: var(--fs-sm);
        color: #d9b98a;
      }
    }
    .ask {
      padding: 16px 38px;
      clip-path: polygon(8% 0, 92% 0, 100% 50%, 92% 100%, 8% 100%, 0 50%);
      background: #7a6246;
      span {
        display: block;
        padding: 0;
        color: #f0dcb4;
        text-align: center;
        font-weight: 500;
      }
      position: relative;
      &::before {
        content: '';
        position: absolute;
        inset: 1px;
        clip-path: polygon(8% 0, 92% 0, 100% 50%, 92% 100%, 8% 100%, 0 50%);
        background: #2a2118;
      }
      span {
        position: relative;
      }
    }
    .branches {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 40px;
      width: min(640px, 100%);
      margin-top: 14px;
    }
    .col {
      display: flex;
      flex-direction: column;
      align-items: center;
      em {
        font-style: normal;
        letter-spacing: 0.12em;
        font-size: var(--fs-sm);
        margin-bottom: 8px;
      }
      &.yes em {
        color: #8fd1a1;
      }
      &.no em {
        color: #ea8f7a;
      }
    }
    .foot {
      margin-top: 18px;
      padding-top: 12px;
      border-top: 1px solid var(--line);
      width: min(640px, 100%);
      text-align: center;
      color: #d9b98a;
    }
  `,
})
export class DecisionTreeComponent {
  private readonly data = inject(DataService);
  // Currency names follow the game language.
  protected gn(en: string): string {
    return this.data.gameName(en, 'items');
  }
}
