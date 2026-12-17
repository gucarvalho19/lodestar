import { Component, DestroyRef, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { bridge } from '../../background/bridge';
import { I18n } from '../../i18n/i18n';
import { labLabel, labText } from './lab-text';

/** What a lab tool result asks the screen to draw: ids only (`tool_result.info.view`); the data is read again by id. */
export interface LabViewRef {
  type: 'experiment' | 'comparison' | 'version_graph';
  build?: string;
  experiment?: string;
  a?: string;
  b?: string;
}
// The tool results are read as they come (docs/copiloto/build-lab.md); the engine owns their shape.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = any;
interface Point {
  id: string;
  x: number;
  y: number;
  cls: string;
  exotic: boolean;
  title: string;
}

const W = 340;
const H = 210;
const PAD = { l: 44, r: 14, t: 12, b: 30 };

/**
 * The drawn form of a lab result: experiment board (progress, Pareto chart, candidates, promote), comparison of two
 * revisions, and the version graph of a build (branches, history, switch, merge). Every number comes from the tools
 * (PoB2); this component only reads and formats.
 */
@Component({
  selector: 'app-lab-view',
  styleUrl: '../common.scss',
  styles: `
    :host {
      container-type: inline-size;
    }
    .box {
      display: grid;
      gap: 10px;
      grid-template-columns: minmax(0, 1fr);
      background: #171619;
      border: 1px solid var(--line);
      border-radius: 10px;
      padding: 12px;
      color: var(--text);
      font-size: var(--fs-sm);
    }
    header {
      display: flex;
      gap: 8px;
      align-items: baseline;
      flex-wrap: wrap;
    }
    header b {
      color: var(--title);
      font-size: var(--fs-md);
    }
    .kind {
      text-transform: uppercase;
      letter-spacing: 0.06em;
      font-size: 11px;
      color: var(--muted);
    }
    .chip {
      display: inline-block;
      border: 1px solid var(--line-2);
      border-radius: 999px;
      padding: 1px 8px;
      font-size: 11px;
      white-space: nowrap;
      color: var(--muted);
    }
    .chip.simulated,
    .chip.done,
    .chip.finalist {
      color: #86dca3;
      border-color: #3d6b4c;
    }
    .chip.running,
    .chip.queued,
    .chip.pending {
      color: #ffd197;
      border-color: #aa7544;
    }
    .chip.invalid,
    .chip.failed,
    .chip.unsupported,
    .chip.interrupted {
      color: #ffb181;
      border-color: #8a5a3c;
    }
    .chip.exotic {
      color: #c9a4ff;
      border-color: #6a4f96;
    }
    .bar {
      height: 6px;
      border-radius: 3px;
      background: #2a2826;
      overflow: hidden;
    }
    .bar i {
      display: block;
      height: 100%;
      background: #c98a52;
      transition: width 0.3s;
    }
    .facts {
      display: flex;
      gap: 6px 16px;
      flex-wrap: wrap;
    }
    .facts span b {
      font-variant-numeric: tabular-nums;
      color: var(--title);
    }
    .split {
      display: grid;
      gap: 12px;
      grid-template-columns: minmax(0, 1fr);
    }
    @container (min-width: 860px) {
      .split {
        grid-template-columns: 300px minmax(0, 1fr);
        align-items: start;
      }
    }
    svg {
      width: 100%;
      max-width: 420px;
      height: auto;
      display: block;
    }
    svg text {
      fill: var(--muted);
      font-size: 10px;
    }
    .axis {
      stroke: #57504a;
      stroke-width: 1;
    }
    .grid {
      stroke: #2c2a28;
      stroke-width: 1;
    }
    .pt {
      cursor: pointer;
      stroke: #171619;
      stroke-width: 1.5;
      fill: #6f6a64;
    }
    .pt.pareto {
      fill: #c98a52;
    }
    .pt.finalist {
      fill: #86dca3;
    }
    .pt.sel {
      stroke: #fff;
      stroke-width: 2;
    }
    .ring {
      fill: none;
      stroke: #c9a4ff;
      stroke-width: 1.5;
    }
    .legend {
      display: flex;
      gap: 4px 12px;
      flex-wrap: wrap;
      color: var(--muted);
      font-size: 11px;
    }
    .dot {
      display: inline-block;
      width: 8px;
      height: 8px;
      border-radius: 50%;
      margin-right: 4px;
      background: #6f6a64;
    }
    .dot.finalist {
      background: #86dca3;
    }
    .dot.pareto {
      background: #c98a52;
    }
    .dot.exotic {
      background: none;
      border: 1.5px solid #c9a4ff;
      box-sizing: border-box;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      font-variant-numeric: tabular-nums;
    }
    th,
    td {
      padding: 6px 6px;
      border-bottom: 1px solid var(--line);
      text-align: right;
      vertical-align: top;
      white-space: nowrap;
      overflow-wrap: normal;
    }
    td:first-child,
    td.detail {
      white-space: normal;
    }
    th {
      color: var(--muted);
      font-weight: 500;
      font-size: 11px;
    }
    th:first-child,
    td:first-child,
    td.l,
    th.l {
      text-align: left;
    }
    tr.sel > td {
      background: #201e1d;
    }
    tr.off > td {
      color: var(--muted);
    }
    td.detail {
      text-align: left;
      background: #1c1a19;
      padding: 10px;
    }
    .detail dl {
      margin: 0;
      display: grid;
      gap: 6px;
    }
    .detail dt {
      color: var(--muted);
      font-size: 11px;
    }
    .detail dd {
      margin: 0;
    }
    button {
      padding: 4px 8px;
      font-size: var(--fs-sm);
      white-space: nowrap;
      overflow-wrap: normal;
    }
    ul {
      margin: 0;
      padding-left: 16px;
    }
    .note {
      color: var(--muted);
      font-size: 11px;
      line-height: 1.45;
    }
    .lanes {
      display: grid;
      gap: 0;
    }
    .rev {
      display: grid;
      grid-template-columns: auto minmax(0, 1fr) auto;
      gap: 8px;
      align-items: center;
      min-height: 34px;
      border-bottom: 1px solid var(--line);
    }
    .rev:last-child {
      border-bottom: 0;
    }
    .rev .lane {
      display: flex;
      align-self: stretch;
    }
    .lane i {
      width: 14px;
      position: relative;
      display: block;
    }
    .lane i.on::before {
      content: '';
      position: absolute;
      left: 6px;
      top: 0;
      bottom: 0;
      width: 2px;
      background: #4a443f;
    }
    .lane i.node::after {
      content: '';
      position: absolute;
      left: 2px;
      top: calc(50% - 5px);
      width: 10px;
      height: 10px;
      border-radius: 50%;
      background: #c98a52;
      box-sizing: border-box;
    }
    .lane i.node.head::after {
      background: #86dca3;
    }
    .lane i.node.cur::after {
      border: 2px solid #fff;
    }
    .branch {
      display: flex;
      gap: 6px 8px;
      flex-wrap: wrap;
      align-items: center;
      padding: 6px 0;
      border-bottom: 1px solid var(--line);
    }
    .branch b {
      color: var(--title);
    }
    .confirm {
      border: 1px solid #aa7544;
      border-radius: 8px;
      padding: 8px;
      display: grid;
      gap: 6px;
    }
  `,
  template: `
    <section class="box">
      @if (error(); as err) {
        <p class="warn" role="alert">{{ L(err === 'NOT_FOUND' ? 'gone' : 'failed') }}</p>
        @if (err !== 'NOT_FOUND') {
          <div><button (click)="load()">{{ L('retry') }}</button></div>
        }
      } @else if (!data()) {
        <p role="status">{{ L('loading') }}</p>
      } @else {
        @let d = data()!;
        @switch (view().type) {
          @case ('experiment') {
            <header>
              <span class="kind">{{ L('experiment') }}</span>
              <b>{{ d['title'] || d['experiment'] }}</b>
              <span class="chip" [class]="d['status']">{{ label('st', d['status']) }}</span>
              @if (d['round'] > 1) {
                <span class="chip">{{ L('round', { n: d['round'] }) }}</span>
              }
              <small>{{ L('base', { rev: d['base']?.revision, branch: d['base']?.branch }) }}</small>
            </header>
            @if (running()) {
              <div class="row">
                <div class="bar grow"><i [style.width.%]="progressPct()"></i></div>
                <small>{{ L('progress', { done: d['progress']?.done, total: d['progress']?.total }) }}</small>
                <button [disabled]="busy()" (click)="cancel()">{{ L('cancel') }}</button>
              </div>
            } @else if (d['stop_reason']) {
              <small class="warn">{{ stopText(d['stop_reason']) }}</small>
            }
            <div class="facts">
              <span class="kind">{{ L('baseline') }}</span>
              <span>{{ L('dps') }} <b>{{ num(d['baseline']?.primary_dps?.value) }}</b></span>
              <span>{{ L('ehp') }} <b>{{ num(d['baseline']?.ehp) }}</b></span>
              <span>{{ L('life') }} <b>{{ num(d['baseline']?.life) }}</b></span>
              <span>{{ L('es') }} <b>{{ num(d['baseline']?.energy_shield) }}</b></span>
              <span>{{ L('level') }} <b>{{ d['baseline']?.level }}</b></span>
            </div>
            <div class="split">
              @if (points().length) {
                <div>
                  <svg [attr.viewBox]="'0 0 ' + W + ' ' + H" role="img" [attr.aria-label]="L('chartTitle')">
                    @for (g of chart().gx; track g.v) {
                      <line class="grid" [attr.x1]="g.p" [attr.x2]="g.p" [attr.y1]="PAD.t" [attr.y2]="H - PAD.b" />
                      <text [attr.x]="g.p" [attr.y]="H - PAD.b + 12" text-anchor="middle">{{ pct(g.v) }}</text>
                    }
                    @for (g of chart().gy; track g.v) {
                      <line class="grid" [attr.x1]="PAD.l" [attr.x2]="W - PAD.r" [attr.y1]="g.p" [attr.y2]="g.p" />
                      <text [attr.x]="PAD.l - 4" [attr.y]="g.p + 3" text-anchor="end">{{ pct(g.v) }}</text>
                    }
                    <line class="axis" [attr.x1]="chart().x0" [attr.x2]="chart().x0" [attr.y1]="PAD.t" [attr.y2]="H - PAD.b" />
                    <line class="axis" [attr.x1]="PAD.l" [attr.x2]="W - PAD.r" [attr.y1]="chart().y0" [attr.y2]="chart().y0" />
                    <text [attr.x]="W - PAD.r" [attr.y]="H - 3" text-anchor="end">{{ L('damage') }} →</text>
                    <text [attr.x]="4" [attr.y]="PAD.t + 2">↑ {{ L('defense') }}</text>
                    @for (p of points(); track p.id) {
                      @if (p.exotic) {
                        <circle class="ring" [attr.cx]="p.x" [attr.cy]="p.y" r="9" />
                      }
                      <circle class="pt" [class]="p.cls" [class.sel]="selected() === p.id" [attr.cx]="p.x" [attr.cy]="p.y" r="5.5" (click)="select(p.id)">
                        <title>{{ p.title }}</title>
                      </circle>
                      <text [attr.x]="p.x + 8" [attr.y]="p.y - 7">{{ p.id }}</text>
                    }
                  </svg>
                  <div class="legend">
                    <span><i class="dot finalist"></i>{{ L('legendFinalist') }}</span>
                    <span><i class="dot pareto"></i>{{ L('legendPareto') }}</span>
                    <span><i class="dot"></i>{{ L('legendOther') }}</span>
                    <span><i class="dot exotic"></i>{{ L('legendExotic') }}</span>
                  </div>
                  <p class="note">{{ L('chartHint') }}</p>
                </div>
              }
              <div>
                <table>
                  <thead>
                    <tr>
                      <th>{{ L('candidate') }}</th>
                      <th class="l">{{ L('status') }}</th>
                      <th>{{ L('damage') }}</th>
                      <th>{{ L('defense') }}</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    @for (c of d['candidates']; track c.id) {
                      <tr [class.sel]="selected() === c.id" [class.off]="c.status !== 'simulated'">
                        <td>
                          <b>{{ c.id }}</b> {{ c.title }}
                          @if (c.exotic) {
                            <span class="chip exotic">{{ L('exotic') }}</span>
                          }
                          @if (c.finalist) {
                            <span class="chip finalist">{{ L('finalist') }}</span>
                          }
                        </td>
                        <td class="l">
                          <span class="chip" [class]="c.status" [title]="tip(c.status)">{{ label('ev', c.status) }}</span>
                          @if (c.status === 'simulated' && c.verdict && c.verdict !== 'improves') {
                            <small> {{ label('vd', c.verdict) }}</small>
                          }
                          @if (c.judgment?.upkeep_risk >= 0.5) {
                            <small class="warn" [title]="L('jv.title')"> {{ L('jv.risk') }}</small>
                          }
                          @if (c.status === 'simulated' && c.feasible === false) {
                            <small class="warn"> {{ L('infeasible') }}</small>
                          }
                        </td>
                        <td [class.good]="c.damage_change_pct > 0" [class.warn]="c.damage_change_pct < 0">
                          {{ c.status === 'simulated' ? pct(c.damage_change_pct) : '' }}
                        </td>
                        <td [class.good]="c.defense_change_pct > 0" [class.warn]="c.defense_change_pct < 0">
                          {{ c.status === 'simulated' ? pct(c.defense_change_pct) : '' }}
                        </td>
                        <td>
                          <button (click)="select(c.id)">{{ L(selected() === c.id ? 'hide' : 'details') }}</button>
                        </td>
                      </tr>
                      @if (selected() === c.id) {
                        <tr>
                          <td class="detail" colspan="5">
                            @let full = detail();
                            <dl>
                              @if (full?.['hypothesis']?.rationale) {
                                <div>
                                  <dt>{{ L('hypothesis') }}</dt>
                                  <dd>{{ full!['hypothesis'].rationale }}</dd>
                                </div>
                              }
                              @if (full?.['hypothesis']?.success_condition) {
                                <div>
                                  <dt>{{ L('success') }}</dt>
                                  <dd>{{ full!['hypothesis'].success_condition }}</dd>
                                </div>
                              }
                              @if (full?.['hypothesis']?.evidence?.length) {
                                <div>
                                  <dt>{{ L('evidenceFrom') }}</dt>
                                  <dd>
                                    <ul>
                                      @for (e of full!['hypothesis'].evidence; track $index) {
                                        <li>{{ e }}</li>
                                      }
                                    </ul>
                                  </dd>
                                </div>
                              }
                              @if (full?.['change_list']?.length) {
                                <div>
                                  <dt>{{ L('changes') }}</dt>
                                  <dd>
                                    <ul>
                                      @for (x of full!['change_list']; track $index) {
                                        <li [class.warn]="x.status !== 'applied'">{{ x.text }}{{ x.reason ? ' — ' + x.reason : '' }}</li>
                                      }
                                    </ul>
                                  </dd>
                                </div>
                              }
                              @if (c.reasons?.length) {
                                <div>
                                  <dt>{{ L('reasons') }}</dt>
                                  <dd>
                                    <ul>
                                      @for (r of c.reasons; track $index) {
                                        <li class="warn">{{ r }}</li>
                                      }
                                    </ul>
                                  </dd>
                                </div>
                              }
                              @if (c.violations?.length) {
                                <div>
                                  <dt>{{ L('violations') }}</dt>
                                  <dd>
                                    <ul>
                                      @for (r of c.violations; track $index) {
                                        <li class="warn">{{ r }}</li>
                                      }
                                    </ul>
                                  </dd>
                                </div>
                              }
                              @if (c.judgment; as jv) {
                                <div>
                                  <dt>{{ L('jv.title') }}</dt>
                                  <dd class="facts">
                                    @if (jv.goal_fit) {
                                      <span>{{ L('jv.fit') }} <b>{{ L('jv.of', { v: num(jv.goal_fit.score), max: jv.goal_fit.max }) }}</b></span>
                                    }
                                    @if (jv.upkeep_risk !== null) {
                                      <span [class.warn]="jv.upkeep_risk >= 0.5">{{ L('jv.upkeep') }} <b>{{ prob(jv.upkeep_risk) }}</b></span>
                                    }
                                    @if (jv.mechanism_explains !== null) {
                                      <span>{{ L('jv.mech') }} <b>{{ prob(jv.mechanism_explains) }}</b></span>
                                    }
                                  </dd>
                                </div>
                              }
                              @if (c.dominated_by) {
                                <small>{{ L('dominatedBy', { id: c.dominated_by }) }}</small>
                              }
                            </dl>
                            @if (full?.['deltas']?.length) {
                              <table>
                                <thead>
                                  <tr>
                                    <th>{{ L('metric') }}</th>
                                    <th>{{ L('before') }}</th>
                                    <th>{{ L('after') }}</th>
                                    <th>{{ L('change') }}</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  @for (x of full!['deltas']; track x.field) {
                                    <tr>
                                      <td>{{ x.label || x.field }}</td>
                                      <td>{{ num(x.before) }}</td>
                                      <td>{{ num(x.after) }}</td>
                                      <td [class.good]="x.direction === 'better'" [class.warn]="x.direction === 'worse'">
                                        {{ x.pct === null || x.pct === undefined ? signed(x.abs) : pct(x.pct) }}
                                      </td>
                                    </tr>
                                  }
                                </tbody>
                              </table>
                            }
                            @if (c.status === 'simulated') {
                              <div class="row" style="margin-top:8px">
                                @if (c.promoted || full?.['promoted']; as kept) {
                                  <span class="good">✓ {{ L('kept', { branch: kept.branch, rev: kept.revision }) }}</span>
                                } @else {
                                  <button class="primary" [disabled]="busy() || running()" (click)="promote(c.id)">{{ L('keep') }}</button>
                                }
                              </div>
                            }
                          </td>
                        </tr>
                      }
                    }
                  </tbody>
                </table>
              </div>
            </div>
            @if (d['decision']; as dec) {
              @if (dec.judged) {
                <small>{{ L('jv.ranked', { model: dec.model, n: dec.judged }) }}</small>
              } @else if (dec.error) {
                <small class="warn">{{ L('jv.failed', { reason: dec.error.code }) }}</small>
              }
            }
            @if (!running()) {
              <div class="row">
                <button (click)="ask.emit(L('explainPrompt', { id: d['experiment'] }))">{{ L('explain') }}</button>
                <button (click)="ask.emit(L('refinePrompt', { id: d['experiment'] }))">{{ L('refine') }}</button>
              </div>
            }
            <p class="note">
              {{ L('note') }}<br />
              {{ d['source'] }} · {{ L('context', { ctx: d['assumptions']?.context || '?' }) }} · {{ when(d['as_of']) }}
            </p>
          }
          @case ('comparison') {
            <header>
              <span class="kind">{{ L('comparison') }}</span>
              <b>{{ d['a']?.revision }} → {{ d['b']?.revision }}</b>
              <small>{{ d['a']?.branch }} “{{ d['a']?.label }}” → {{ d['b']?.branch }} “{{ d['b']?.label }}”</small>
              <span class="chip simulated" [title]="tip('simulated')">{{ label('ev', 'simulated') }}</span>
            </header>
            <div class="facts">
              <span
                >{{ L('damage') }}
                <b [class.good]="d['primary']?.pct > 0" [class.warn]="d['primary']?.pct < 0">{{ pct(d['primary']?.pct) }}</b>
                <small> {{ num(d['primary']?.before) }} → {{ num(d['primary']?.after) }}</small></span
              >
              <span
                >{{ L('defense') }}
                <b [class.good]="d['defense']?.pct > 0" [class.warn]="d['defense']?.pct < 0">{{ pct(d['defense']?.pct) }}</b>
                <small> {{ num(d['defense']?.before) }} → {{ num(d['defense']?.after) }}</small></span
              >
            </div>
            <div class="split">
              <div>
                @if (structural()) {
                  <dl class="detail" style="display:grid;gap:8px;margin:0">
                    @if (d['level']) {
                      <div>
                        <dt class="kind">{{ L('level') }}</dt>
                        <dd style="margin:0">{{ d['level'].before }} → {{ d['level'].after }}</dd>
                      </div>
                    }
                    @if (d['passives']?.added?.length || d['passives']?.removed?.length) {
                      <div>
                        <dt class="kind">{{ L('passives') }}</dt>
                        <dd style="margin:0">
                          @for (n of d['passives'].added; track n.id) {
                            <div class="good">+ {{ n.name || n.id }}</div>
                          }
                          @for (n of d['passives'].removed; track n.id) {
                            <div class="warn">− {{ n.name || n.id }}</div>
                          }
                        </dd>
                      </div>
                    }
                    @if (d['gems']?.length) {
                      <div>
                        <dt class="kind">{{ L('gems') }}</dt>
                        <dd style="margin:0">
                          @for (g of d['gems']; track g.group) {
                            <div>
                              <small>{{ g.label || L('group', { n: g.group }) }}:</small>
                              @for (x of g.added; track $index) {
                                <span class="good"> + {{ x }}</span>
                              }
                              @for (x of g.removed; track $index) {
                                <span class="warn"> − {{ x }}</span>
                              }
                            </div>
                          }
                        </dd>
                      </div>
                    }
                    @if (d['items']?.length) {
                      <div>
                        <dt class="kind">{{ L('items') }}</dt>
                        <dd style="margin:0">
                          @for (it of d['items']; track it.slot) {
                            <div>
                              <small>{{ it.slot }}:</small> {{ itemName(it.before) }} → {{ itemName(it.after) }}
                            </div>
                          }
                        </dd>
                      </div>
                    }
                    @if (d['config']?.length) {
                      <div>
                        <dt class="kind">{{ L('config') }}</dt>
                        <dd style="margin:0">
                          @for (c of d['config']; track c.key) {
                            <div>{{ c.key }}: {{ c.before ?? L('default') }} → {{ c.after ?? L('default') }}</div>
                          }
                        </dd>
                      </div>
                    }
                  </dl>
                } @else {
                  <small>{{ L('noStructural') }}</small>
                }
              </div>
              <div>
                @if (d['deltas']?.length) {
                  <table>
                    <thead>
                      <tr>
                        <th>{{ L('metric') }}</th>
                        <th>{{ L('before') }}</th>
                        <th>{{ L('after') }}</th>
                        <th>{{ L('change') }}</th>
                      </tr>
                    </thead>
                    <tbody>
                      @for (x of d['deltas']; track x.field) {
                        <tr>
                          <td>{{ x.label || x.field }}</td>
                          <td>{{ num(x.before) }}</td>
                          <td>{{ num(x.after) }}</td>
                          <td [class.good]="x.direction === 'better'" [class.warn]="x.direction === 'worse'">
                            {{ x.pct === null || x.pct === undefined ? signed(x.abs) : pct(x.pct) }}
                          </td>
                        </tr>
                      }
                    </tbody>
                  </table>
                } @else {
                  <small>{{ L('noNumbers') }}</small>
                }
              </div>
            </div>
            <p class="note">{{ d['source'] }} · {{ L('context', { ctx: d['assumptions']?.context || '?' }) }} · {{ when(d['as_of']) }}</p>
          }
          @case ('version_graph') {
            <header>
              <span class="kind">{{ L('graph') }}</span>
              <b>{{ d['build']?.name }}</b>
              <small>{{ d['current_branch'] }} · {{ d['current_revision'] }}</small>
            </header>
            @if (notice()) {
              <p class="good" role="status">{{ notice() }}</p>
            }
            @if (failure()) {
              <p class="warn" role="alert">{{ L('ERR', { msg: failure() }) }}</p>
            }
            <div class="split">
              <div>
                <span class="kind">{{ L('branches') }}</span>
                @for (b of d['branches']; track b.name) {
                  <div class="branch">
                    <b>{{ b.name }}</b>
                    @if (b.current) {
                      <span class="chip finalist">{{ L('current') }}</span>
                    }
                    <small>{{ L('head', { rev: b.head }) }} · {{ b.revisions === 1 ? L('rev1') : L('revs', { n: b.revisions }) }}</small>
                    @if (b.note) {
                      <small>“{{ b.note }}”</small>
                    }
                    <span class="grow"></span>
                    @if (!b.current) {
                      @if (b.head !== d['current_revision']) {
                        <button (click)="open.emit({ type: 'comparison', build: d['build'].id, a: d['current_revision'], b: b.head })">
                          {{ L('compareCurrent') }}
                        </button>
                      }
                      <button [disabled]="busy()" (click)="act('switch_build_branch', { branch: b.name })">{{ L('switch') }}</button>
                      @if (b.head !== d['current_revision']) {
                        <button [disabled]="busy()" (click)="merging.set(merging() === b.name ? '' : b.name)">
                          {{ L('merge', { into: d['current_branch'] }) }}
                        </button>
                      }
                      @if (b.name !== 'main') {
                        <button [disabled]="busy()" (click)="act('delete_build_branch', { branch: b.name })">{{ L('remove') }}</button>
                      }
                    }
                  </div>
                  @if (merging() === b.name) {
                    <div class="confirm">
                      <span>{{ L('mergeAsk', { from: b.name, into: d['current_branch'] }) }}</span>
                      <div class="row">
                        <button class="primary" [disabled]="busy()" (click)="merge(b.name, 'reapply')">{{ L('mergeReapply') }}</button>
                        <button [disabled]="busy()" (click)="merge(b.name, 'adopt')">{{ L('mergeAdopt') }}</button>
                        <button (click)="merging.set('')">{{ L('no') }}</button>
                      </div>
                    </div>
                  }
                }
              </div>
              <div>
                <span class="kind">{{ L('history') }}</span>
                <div class="lanes">
                  @for (r of history(); track r.id) {
                    <div class="rev">
                      <span class="lane">
                        @for (l of r.lanes; track $index) {
                          <i [class.on]="l.on" [class.node]="l.node" [class.head]="l.node && r.head" [class.cur]="l.node && r.id === d['current_revision']"></i>
                        }
                      </span>
                      <span>
                        <b>{{ r.id }}</b> {{ r.label }}
                        <small>
                          · {{ r.branch }} · {{ label('reason', r.reason) }}
                          @if (r.changes > 1) {
                            · {{ L('nChanges', { n: r.changes }) }}
                          }
                          @if (r.change_list?.length === 1) {
                            · {{ r.change_list[0] }}
                          }
                          · {{ when(r.created_at) }}
                        </small>
                      </span>
                      @if (r.parents?.length) {
                        <button
                          [title]="L('compareParent')"
                          (click)="open.emit({ type: 'comparison', build: d['build'].id, a: r.parents[0], b: r.id })"
                        >
                          {{ r.parents[0] }} → {{ r.id }}
                        </button>
                      } @else {
                        <span></span>
                      }
                    </div>
                  }
                </div>
              </div>
            </div>
          }
        }
      }
    </section>
  `,
})
export class LabViewComponent {
  readonly W = W;
  readonly H = H;
  readonly PAD = PAD;
  private api = bridge.copilot!;
  private i = inject(I18n);
  view = input.required<LabViewRef>();
  /** Bumped by the host when something outside changed the build (a chat turn ended, a branch switch). */
  revision = input(0);
  /** A sentence for the chat (the buttons "explain" and "refine"). */
  ask = output<string>();
  /** Another lab view to show (a comparison picked in the graph). */
  open = output<LabViewRef>();
  /** The build changed here (promotion, switch, merge): the host reads it again. */
  changed = output<void>();
  data = signal<Row | null>(null);
  detail = signal<Row | null>(null);
  error = signal('');
  failure = signal('');
  notice = signal('');
  busy = signal(false);
  selected = signal('');
  merging = signal('');
  private timer: ReturnType<typeof setTimeout> | undefined;
  private seq = 0;

  running = computed(() => {
    const d = this.data();
    return !!d && this.view().type === 'experiment' && (d['running'] || d['status'] === 'running' || d['status'] === 'queued');
  });
  progressPct = computed(() => {
    const p = this.data()?.['progress'];
    return p?.total ? Math.round((100 * p.done) / p.total) : 0;
  });
  structural = computed(() => {
    const d = this.data();
    return !!d && !!(d['level'] || d['passives']?.added?.length || d['passives']?.removed?.length || d['gems']?.length || d['items']?.length || d['config']?.length);
  });
  /** The chart scale: both axes include 0 (the baseline) and every simulated candidate. */
  chart = computed(() => {
    const rows = this.simulated();
    const xs = [0, ...rows.map((c) => Number(c['damage_change_pct']) || 0)];
    const ys = [0, ...rows.map((c) => Number(c['defense_change_pct']) || 0)];
    const span = (vals: number[]) => {
      let lo = Math.min(...vals);
      let hi = Math.max(...vals);
      const pad = Math.max((hi - lo) * 0.15, 1);
      lo -= pad;
      hi += pad;
      return { lo, hi };
    };
    const sx = span(xs);
    const sy = span(ys);
    const px = (v: number) => PAD.l + ((v - sx.lo) / (sx.hi - sx.lo)) * (W - PAD.l - PAD.r);
    const py = (v: number) => H - PAD.b - ((v - sy.lo) / (sy.hi - sy.lo)) * (H - PAD.t - PAD.b);
    const ticks = (s: { lo: number; hi: number }) => {
      const raw = (s.hi - s.lo) / 4;
      const mag = 10 ** Math.floor(Math.log10(raw));
      const step = [1, 2, 5, 10].map((m) => m * mag).find((m) => m >= raw) || raw;
      const out: number[] = [];
      for (let v = Math.ceil(s.lo / step) * step; v <= s.hi; v += step) if (Math.abs(v) > step / 1000) out.push(Math.round(v * 100) / 100);
      return out;
    };
    return { px, py, x0: px(0), y0: py(0), gx: ticks(sx).map((v) => ({ v, p: px(v) })), gy: ticks(sy).map((v) => ({ v, p: py(v) })) };
  });
  points = computed<Point[]>(() => {
    const c = this.chart();
    return this.simulated().map((row) => ({
      id: row['id'],
      x: c.px(Number(row['damage_change_pct']) || 0),
      y: c.py(Number(row['defense_change_pct']) || 0),
      cls: row['finalist'] ? 'finalist' : row['pareto'] ? 'pareto' : '',
      exotic: !!row['exotic'],
      title: `${row['id']} ${row['title']}: ${this.L('damage')} ${this.pct(row['damage_change_pct'])}, ${this.L('defense')} ${this.pct(row['defense_change_pct'])}`,
    }));
  });
  /** Newest first, each revision with the lanes of the branches alive at that point. */
  history = computed(() => {
    const d = this.data();
    if (!d || !Array.isArray(d['revisions'])) return [];
    const names: string[] = (d['branches'] || []).map((b: Row) => b.name);
    const heads = new Set((d['branches'] || []).map((b: Row) => b.head));
    const revs: Row[] = d['revisions'];
    const laneOf = (r: Row) => {
      const at = names.indexOf(r['branch'] || 'main');
      return at < 0 ? 0 : at;
    };
    const first = new Map<number, number>();
    const last = new Map<number, number>();
    revs.forEach((r, n) => {
      const lane = laneOf(r);
      if (!first.has(lane)) first.set(lane, n);
      last.set(lane, n);
    });
    // A branch lane starts where its base revision sits (it leaves the history there).
    for (const b of d['branches'] || []) {
      const lane = names.indexOf(b.name);
      const base = revs.findIndex((r) => r['id'] === b.base);
      if (base >= 0 && first.has(lane)) first.set(lane, Math.min(first.get(lane)!, base));
    }
    const width = Math.max(1, names.length);
    return revs
      .map((r, n) => ({
        ...r,
        head: heads.has(r['id']),
        lanes: Array.from({ length: width }, (_, lane) => ({
          on: first.has(lane) && n >= first.get(lane)! && n <= last.get(lane)!,
          node: lane === laneOf(r),
        })),
      }))
      .reverse();
  });

  constructor() {
    effect(() => {
      this.view();
      this.revision();
      untracked(() => {
        this.selected.set('');
        this.detail.set(null);
        this.load();
      });
    });
    inject(DestroyRef).onDestroy(() => clearTimeout(this.timer));
  }

  private simulated(): Row[] {
    return ((this.data()?.['candidates'] as Row[]) || []).filter((c) => c['status'] === 'simulated');
  }
  private request(): [string, Row] | null {
    const v = this.view();
    if (v.type === 'experiment' && v.experiment) return ['get_experiment', { experiment: v.experiment }];
    if (v.type === 'comparison' && v.a && v.b) return ['diff_build_revisions', { build: v.build, a: v.a, b: v.b }];
    if (v.type === 'version_graph') return ['list_build_branches', v.build ? { build: v.build } : {}];
    return null;
  }
  async load() {
    clearTimeout(this.timer);
    const req = this.request();
    if (!req) return this.error.set('INVALID');
    const mine = ++this.seq;
    const res = await this.api.call(req[0], req[1]).catch((e) => ({ ok: false as const, code: 'FAILED', error: String(e?.message || e) }));
    if (mine !== this.seq) return;
    if (!res.ok) {
      if (!this.data()) this.error.set(res.code || 'FAILED');
      return;
    }
    this.error.set('');
    this.data.set(res.data as Row);
    if (this.running()) this.timer = setTimeout(() => void this.load(), 1500);
  }
  select(id: string) {
    if (this.selected() === id) return this.selected.set('');
    this.selected.set(id);
    this.detail.set(null);
    const exp = this.view().experiment;
    if (!exp) return;
    void this.api.call('get_experiment', { experiment: exp, candidate: id }).then((res) => {
      if (res.ok && this.selected() === id) this.detail.set((res.data as Row)['candidate']);
    });
  }
  private async run(name: string, args: Row) {
    if (this.busy()) return null;
    this.busy.set(true);
    this.failure.set('');
    this.notice.set('');
    try {
      const res = await this.api.call(name, args);
      if (!res.ok) {
        this.failure.set(res.error || res.code);
        return null;
      }
      return res.data as Row;
    } catch (e) {
      this.failure.set(String((e as Error)?.message || e));
      return null;
    } finally {
      this.busy.set(false);
    }
  }
  async cancel() {
    await this.run('cancel_experiment', { experiment: this.view().experiment });
    void this.load();
  }
  async promote(candidate: string) {
    const out = await this.run('promote_experiment_candidate', { experiment: this.view().experiment, candidate });
    if (!out) return;
    await this.load();
    if (this.selected() === candidate) {
      this.selected.set('');
      this.select(candidate);
    }
    this.changed.emit();
  }
  async act(name: string, args: Row) {
    const out = await this.run(name, { build: this.view().build, ...args });
    if (!out) return;
    await this.load();
    this.changed.emit();
  }
  async merge(from: string, mode: 'reapply' | 'adopt') {
    const out = await this.run('merge_build_branch', { build: this.view().build, from, mode });
    this.merging.set('');
    if (!out) return;
    this.notice.set(this.L('merged', { into: out['merged']?.into, rev: out['revision']?.id }));
    await this.load();
    this.changed.emit();
    if (out['view']) this.open.emit(out['view'] as LabViewRef);
  }

  L(key: string, params?: Record<string, string | number>) {
    return labText(this.i.lang(), key, params);
  }
  label(prefix: string, id: unknown) {
    return labLabel(this.i.lang(), prefix, id);
  }
  tip(status: string) {
    const text = this.L('evTip.' + status);
    return text === 'evTip.' + status ? '' : text;
  }
  stopText(reason: string) {
    const text = this.L('stop.' + reason);
    return text === 'stop.' + reason ? reason : text;
  }
  itemName(it: Row | null) {
    return it ? [it['name'], it['base']].filter(Boolean).join(', ') : this.L('empty');
  }
  num(v: unknown) {
    const n = Number(v);
    if (v === null || v === undefined || !Number.isFinite(n)) return '—';
    const abs = Math.abs(n);
    return new Intl.NumberFormat(this.i.locale(), abs >= 100000 ? { notation: 'compact', maximumFractionDigits: 2 } : { maximumFractionDigits: abs >= 100 ? 0 : 2 }).format(n);
  }
  signed(v: unknown) {
    const n = Number(v);
    if (!Number.isFinite(n)) return '—';
    return (n > 0 ? '+' : '') + this.num(n);
  }
  prob(v: unknown) {
    const n = Number(v);
    return Number.isFinite(n) ? new Intl.NumberFormat(this.i.locale(), { style: 'percent', maximumFractionDigits: 0 }).format(n) : '—';
  }
  pct(v: unknown) {
    const n = Number(v);
    if (v === null || v === undefined || !Number.isFinite(n)) return '—';
    return (n > 0 ? '+' : '') + new Intl.NumberFormat(this.i.locale(), { maximumFractionDigits: Math.abs(n) >= 100 ? 0 : 1 }).format(n) + '%';
  }
  when(at: unknown) {
    const d = new Date(String(at || ''));
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleString(this.i.locale(), { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  }
}
