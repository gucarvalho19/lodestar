import { Component, effect, inject, input, output, signal, untracked } from '@angular/core';
import { bridge } from '../../background/bridge';
import { I18n } from '../../i18n/i18n';
import { labLabel, labText } from './lab-text';
import { LabViewComponent, type LabViewRef } from './lab-view.component';

// The tool results are read as they come (docs/copiloto/build-lab.md); the engine owns their shape.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = any;

/**
 * The lab tab of a build: the result in focus (the latest one of the conversation, or what the player opened here),
 * the version graph and the experiments run on this build.
 */
@Component({
  selector: 'app-lab-workspace',
  imports: [LabViewComponent],
  styleUrl: '../common.scss',
  styles: `
    :host {
      display: grid;
      gap: 12px;
    }
    .exp {
      display: flex;
      gap: 8px;
      align-items: center;
      flex-wrap: wrap;
      padding: 6px 0;
      border-bottom: 1px solid var(--line);
    }
    .exp:last-child {
      border-bottom: 0;
    }
    .exp b {
      color: var(--title);
    }
    .exp.on b {
      color: #ffd197;
    }
    button {
      padding: 4px 8px;
      font-size: var(--fs-sm);
    }
  `,
  template: `
    @if (focus(); as f) {
      <section class="panel">
        <div class="row">
          <h2 class="grow">{{ L(f.type === 'experiment' ? 'experiment' : f.type === 'comparison' ? 'comparison' : 'graph') }}</h2>
          <button (click)="focus.set(null)">{{ L('hide') }}</button>
        </div>
        <app-lab-view [view]="f" [revision]="revision()" (ask)="ask.emit($event)" (open)="focus.set($event)" (changed)="touched()" />
      </section>
    }
    <section class="panel">
      <h2>{{ L('graph') }}</h2>
      <app-lab-view [view]="graph()" [revision]="revision() + local()" (open)="focus.set($event)" (changed)="touched()" />
    </section>
    <section class="panel">
      <h2>{{ L('experiments') }}</h2>
      @for (e of experiments(); track e.id) {
        <div class="exp" [class.on]="focus()?.experiment === e.id">
          <b>{{ e.title || e.id }}</b>
          <small>
            {{ label('st', e.status) }} · {{ L('expRow', { sim: e.simulated, total: e.candidates, fin: e.finalists?.length || 0 }) }}
            @if (e.round > 1) {
              · {{ L('round', { n: e.round }) }}
            }
            · {{ when(e.created_at) }}
          </small>
          <span class="grow"></span>
          <button (click)="focus.set({ type: 'experiment', experiment: e.id, build: build() })">{{ L('open') }}</button>
        </div>
      } @empty {
        <small>{{ L('noExperiments') }}</small>
      }
    </section>
  `,
})
export class LabWorkspaceComponent {
  private api = bridge.copilot!;
  private i = inject(I18n);
  build = input.required<string>();
  /** Bumped by the host whenever the build may have changed. */
  revision = input(0);
  /** The latest lab result of the conversation: shown in focus when it arrives. */
  latest = input<LabViewRef | null>(null);
  ask = output<string>();
  changed = output<void>();
  focus = signal<LabViewRef | null>(null);
  experiments = signal<Row[]>([]);
  local = signal(0);
  graph = signal<LabViewRef>({ type: 'version_graph' });

  constructor() {
    effect(() => {
      const build = this.build();
      untracked(() => {
        this.graph.set({ type: 'version_graph', build });
        const f = this.focus();
        if (f && f.build && f.build !== build) this.focus.set(null);
      });
    });
    effect(() => {
      const v = this.latest();
      if (v && (!v.build || v.build === untracked(this.build))) untracked(() => this.focus.set(v.type === 'version_graph' ? null : v));
    });
    effect(() => {
      this.build();
      this.revision();
      this.local();
      untracked(() => void this.loadExperiments());
    });
  }
  private async loadExperiments() {
    const build = this.build();
    const res = await this.api.call('get_experiment', { list: true, build }).catch(() => null);
    if (res?.ok && build === this.build()) this.experiments.set(((res.data as Row)['experiments'] as Row[]) || []);
  }
  touched() {
    this.local.update((n) => n + 1);
    this.changed.emit();
  }
  L(key: string, params?: Record<string, string | number>) {
    return labText(this.i.lang(), key, params);
  }
  label(prefix: string, id: unknown) {
    return labLabel(this.i.lang(), prefix, id);
  }
  when(at: unknown) {
    const d = new Date(String(at || ''));
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleString(this.i.locale(), { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  }
}
