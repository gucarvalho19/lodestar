import { Component, computed, input } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { bridge } from '../background/bridge';
import { markdown, externalUrl } from './markdown';
@Component({
  selector: 'app-copilot-markdown',
  imports: [NgTemplateOutlet],
  template: `
    <ng-template #inline let-tokens>
      @for (t of tokens; track $index) {
        @switch (t.kind) {
          @case ('bold') {
            <strong>{{ t.text }}</strong>
          }
          @case ('code') {
            <code>{{ t.text }}</code>
          }
          @case ('link') {
            <button type="button" role="link" [title]="t.url" (click)="open(t.url)">
              {{ t.text }} ↗
            </button>
          }
          @default {
            {{ t.text }}
          }
        }
      }
    </ng-template>
    @for (b of blocks(); track $index) {
      @switch (b.kind) {
        @case ('pre') {
          <pre><code>{{b.text}}</code></pre>
        }
        @case ('table') {
          <div class="scroll">
            <table>
              <thead>
                <tr>
                  @for (c of b.head; track $index) {
                    <th><ng-container *ngTemplateOutlet="inline; context: { $implicit: c }" /></th>
                  }
                </tr>
              </thead>
              <tbody>
                @for (row of b.rows; track $index) {
                  <tr>
                    @for (c of row; track $index) {
                      <td>
                        <ng-container *ngTemplateOutlet="inline; context: { $implicit: c }" />
                      </td>
                    }
                  </tr>
                }
              </tbody>
            </table>
          </div>
        }
        @case ('ol') {
          <ol>
            @for (item of b.items; track $index) {
              <li><ng-container *ngTemplateOutlet="inline; context: { $implicit: item }" /></li>
            }
          </ol>
        }
        @case ('ul') {
          <ul>
            @for (item of b.items; track $index) {
              <li><ng-container *ngTemplateOutlet="inline; context: { $implicit: item }" /></li>
            }
          </ul>
        }
        @default {
          <p [class.heading]="b.kind === 'heading'">
            <ng-container *ngTemplateOutlet="inline; context: { $implicit: b.tokens }" />
          </p>
        }
      }
    }
  `,
  styles: `
    :host {
      display: block;
      min-width: 0;
      overflow-wrap: anywhere;
      line-height: 1.5;
      user-select: text;
    }
    p,
    ul,
    ol,
    pre,
    .scroll {
      margin: 0 0 9px;
    }
    strong,
    .heading {
      font-weight: 700;
      color: var(--title);
    }
    ul,
    ol {
      padding-left: 1.5em;
    }
    li {
      margin-bottom: 4px;
    }
    pre,
    .scroll {
      overflow: auto;
    }
    code {
      background: #171619;
      padding: 2px 4px;
      border-radius: 4px;
    }
    pre code {
      display: block;
      padding: 10px;
    }
    table {
      border-collapse: collapse;
      width: 100%;
      font-size: var(--fs-sm);
      font-variant-numeric: tabular-nums;
      overflow-wrap: normal;
    }
    td,
    th {
      text-align: right;
      padding: 5px 7px;
      border-bottom: 1px solid var(--line-2);
    }
    td:first-child,
    th:first-child {
      text-align: left;
    }
    th {
      background: #171619;
      color: var(--title);
    }
    button {
      background: none;
      border: 0;
      padding: 0;
      font: inherit;
      text-decoration: underline;
      color: #ffd197;
      cursor: pointer;
    }
  `,
})
export class MarkdownComponent {
  text = input.required<string>();
  blocks = computed(() => markdown(this.text()));
  open(url: string) {
    const safe = externalUrl(url);
    if (safe) void bridge.files.openExternal(safe);
  }
}
