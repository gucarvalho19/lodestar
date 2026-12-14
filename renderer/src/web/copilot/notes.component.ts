import { Component, DestroyRef, effect, inject, input, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { bridge } from '../background/bridge';
import { I18n, TPipe } from '../i18n/i18n';
import type {
  Note,
  NotesChange,
  NotesOverview,
  NotesResult,
  NoteTarget,
} from '../../../../ipc/copilot';
import { inverse, noteLength } from './notes';

const draft = () => ({ id: '', text: '', error: '' });
type Draft = ReturnType<typeof draft>;

@Component({
  selector: 'app-copilot-notes',
  imports: [FormsModule, TPipe],
  templateUrl: './notes.component.html',
  styleUrl: './common.scss',
  styles: `
    :host {
      display: grid;
      gap: 12px;
    }
    :host:not(:has(> *)) {
      display: none;
    }
    article {
      border-top: 1px solid var(--line);
      padding-top: 10px;
    }
    article button {
      padding: 4px 8px;
      font-size: var(--fs-sm);
    }
    .notice {
      border-color: var(--copper-dim);
      padding: 10px;
    }
    form input {
      flex: 1;
      min-width: 110px;
    }
  `,
})
export class NotesComponent {
  visible = input.required<boolean>();
  revision = input.required<number>();
  offline = input(false);
  i = inject(I18n);
  private api = bridge.copilot!.notes;
  data = signal<NotesOverview | undefined>(undefined);
  change = signal<NotesChange | null>(null);
  busy = signal(false);
  error = signal('');
  player = draft();
  build = draft();
  clearing = '';
  count = noteLength;
  private request = 0;
  private undoing: NotesChange | null = null;

  constructor() {
    inject(DestroyRef).onDestroy(
      this.api.listen((c) => {
        const current = this.change();
        const same =
          current &&
          (current.note ?? current.previous)?.id === (c.note ?? c.previous)?.id &&
          current.build_id === c.build_id;
        if (same || (c.action === 'clear' && current?.build_id === c.build_id))
          this.change.set(null);
        if (
          c.by === 'copilot' ||
          (['update', 'remove'].includes(c.action) && !(same && current === this.undoing))
        )
          this.change.set(c);
        void this.load();
      }),
    );
    effect(() => {
      this.visible();
      this.revision();
      untracked(() => void this.load());
    });
  }
  async load() {
    const request = ++this.request;
    try {
      const result = await this.api.list();
      if (request !== this.request) return;
      if (!result.ok) throw Error();
      if (result.build?.id !== this.data()?.build?.id) this.build = draft();
      this.data.set(result);
      this.error.set('');
    } catch {
      if (request === this.request) {
        this.data.set(undefined);
        this.error.set('cp.note_UNAVAILABLE');
      }
    }
  }
  date(note: Note) {
    return new Date(note.updated_at).toLocaleString(this.i.locale(), {
      dateStyle: 'short',
      timeStyle: 'short',
    });
  }
  async write(action: () => Promise<NotesResult<unknown>>, form?: Draft) {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    if (form) form.error = '';
    let error = '';
    try {
      const result = await action();
      if (!result.ok) error = 'cp.note_' + result.code;
      else if ('duplicate' in result && result.duplicate) error = 'cp.noteDuplicate';
      else {
        if (form) Object.assign(form, draft());
        this.clearing = '';
        return true;
      }
    } catch {
      error = 'cp.note_UNAVAILABLE';
    } finally {
      this.busy.set(false);
    }
    if (form) form.error = error;
    else this.error.set(error);
    return false;
  }
  save(form: Draft, build?: string) {
    const target: NoteTarget = build ? { scope: 'build', build } : { scope: 'player' };
    const { text, id } = form;
    return this.write(
      () => (id ? this.api.update({ ...target, id, text }) : this.api.add({ ...target, text })),
      form,
    );
  }
  edit(form: Draft, note?: Note) {
    Object.assign(form, { text: note?.text ?? '', id: note?.id ?? '', error: '' });
  }
  remove(note: Note) {
    const { scope, build_id, id } = note;
    return this.write(() =>
      this.api.remove(build_id ? { scope, build: build_id, id } : { scope, id }),
    );
  }
  clear(build: string) {
    return this.write(() => this.api.clearOrphan({ build }));
  }
  async undo(c: NotesChange) {
    if (this.busy()) return;
    this.undoing = c;
    if ((await this.write(() => inverse(this.api, c))) && this.change() === c)
      this.change.set(null);
    this.undoing = null;
  }
}
