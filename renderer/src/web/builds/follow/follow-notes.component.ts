import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

// Plain text only (never HTML): blank lines split the notes into blocks, single line breaks stay.
@Component({
  selector: 'app-follow-notes',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="bx-h">
      <h3>{{ heading() }}</h3>
      @if (source()) {
        <span>{{ source() }}</span>
      }
    </div>
    @for (p of blocks(); track $index) {
      <p class="note">{{ p }}</p>
    }
  `,
  styleUrls: ['./follow-box.scss'],
  styles: `
    .note {
      margin: 0;
      padding: 4px 10px;
      border-left: 2px solid var(--copper-dim);
      border-radius: 0 6px 6px 0;
      background: rgba(201, 138, 82, 0.05);
      color: var(--text-2);
      font-size: var(--fs-sm);
      line-height: 1.5;
      white-space: pre-line;
      overflow-wrap: anywhere;
      & + & {
        margin-top: var(--space-sm);
      }
    }
  `,
})
export class FollowNotesComponent {
  readonly text = input.required<string>();
  readonly heading = input('');
  readonly source = input('');
  protected readonly blocks = computed(() =>
    this.text()
      .replace(/\r\n?/g, '\n')
      .split(/\n\s*\n/)
      .map((b) => b.trim())
      .filter(Boolean),
  );
}
