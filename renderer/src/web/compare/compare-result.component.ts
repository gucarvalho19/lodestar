import { ChangeDetectionStrategy, Component, computed, inject, input, model, signal } from '@angular/core';
import type { CompareMetricRow, ComparePresentation, CompareSlotEntry, PobEvaluateData } from '../background/bridge';
import { I18n, TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { isPtItemText } from '../../parser/item-lang';
import { readItemText } from './item-text';
import { itemTitle, rowDelta, rowLabel, rowValues, slotLabel, stripBase, warningText } from './compare-text';
import { type RowGroup, type Tone, compactRows, headlineRow, isChanged, isResLow, pobLines, rowGroup, rowTone, summaryText } from './compare-view';

type CompareWarning = NonNullable<ComparePresentation['warnings']>[number];

interface RowView {
  key: string;
  label: string;
  cur: string;
  cand: string;
  delta: string;
  tone: Tone;
}

interface ResView {
  key: string;
  label: string;
  value: string;
  delta: string;
  tone: Tone;
  low: boolean;
}

const VERDICT_TONE: Record<string, 'good' | 'mid' | 'bad'> = {
  MEANINGFUL_UPGRADE: 'good',
  MINOR_UPGRADE: 'good',
  SIDEGRADE: 'mid',
  UNCERTAIN: 'mid',
  NOT_EVALUATED: 'mid',
  MINOR_DOWNGRADE: 'bad',
  MEANINGFUL_DOWNGRADE: 'bad',
  NOT_VIABLE: 'bad',
};

const GROUP_ORDER: RowGroup[] = ['offense', 'defense', 'utility'];

const GROUP_ICON: Record<string, string> = { offense: 'swords', defense: 'shield', utility: 'drop', res: 'circleCheck', pob: 'list' };
const RES_ICON: Record<string, string> = { fire: 'flame', cold: 'snowflake', lightning: 'bolt', chaos: 'skull' };
const VERDICT_ICON: Record<string, string> = { good: 'trendUp', mid: 'minus', bad: 'trendDown' };
const KEY_METRICS = ['primary_offense', 'ehp'];
const HEADLINE_KEY = 'primary_offense';

@Component({
  selector: 'app-compare-result',
  imports: [TPipe, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './compare-result.component.html',
  styleUrl: './compare-result.component.scss',
  host: { '[class.panel]': 'isPanel()' },
})
export class CompareResultComponent {
  private i18n = inject(I18n);

  readonly data = input.required<PobEvaluateData>();
  readonly mode = input<'overlay' | 'panel'>('overlay');
  // The copied text: a Portuguese copy keeps its own name (PoB2 only knows the English one).
  readonly raw = input('');
  // Empty = the recommended slot.
  readonly selected = model('');
  readonly expanded = model(false);
  protected readonly pobOpen = signal(false);

  protected readonly isPanel = computed(() => this.mode() === 'panel');

  protected readonly slots = computed<CompareSlotEntry[]>(() => this.data().slots ?? []);

  protected readonly activeSlot = computed<CompareSlotEntry | null>(() => {
    const list = this.slots();
    const chosen = this.selected();
    return list.find((s) => s.pob_slot === chosen) ?? list.find((s) => s.is_recommended) ?? list[0] ?? null;
  });

  protected readonly pres = computed<ComparePresentation | null>(
    () => this.activeSlot()?.presentation ?? this.data().presentation ?? null,
  );

  protected readonly title = computed(() => {
    const raw = this.raw();
    const copied = raw && isPtItemText(raw) ? readItemText(raw) : null;
    if (copied?.name) return { name: copied.name, base: copied.base };
    const p = this.pres();
    return p ? itemTitle(p) : { name: '', base: '' };
  });

  protected readonly rarityClass = computed(() => 'r-' + String(this.pres()?.rarity || 'normal').toLowerCase());

  protected readonly verdictTone = computed(() => VERDICT_TONE[String(this.pres()?.verdict || '').toUpperCase()] ?? 'mid');

  protected readonly verdictTitle = computed(() => {
    const p = this.pres();
    if (!p) return '';
    const key = 'compare.verdict.' + String(p.verdict || '').toUpperCase();
    const tr = this.i18n.t(key);
    return tr !== key ? tr : p.verdict_label || p.verdict;
  });

  protected readonly verdictIcon = computed(() => VERDICT_ICON[this.verdictTone()]);
  protected readonly groupIcon = GROUP_ICON;
  protected readonly resIcon = RES_ICON;
  protected readonly headlineKey = HEADLINE_KEY;

  // 50 = same as the equipped item; null when PoB gave none.
  protected readonly scoreValue = computed(() => {
    const s = this.pres()?.score;
    return typeof s === 'number' && Number.isFinite(s) ? Math.round(s) : null;
  });

  protected readonly replacingText = computed(() => {
    const p = this.pres();
    if (!p) return '';
    const name = p.compared_against?.name || p.baseline_line || '';
    if (!name) return this.i18n.t('compare.emptySlot');
    return stripBase(name, p.compared_against?.base_type || '');
  });

  protected readonly headlineView = computed(() => {
    const p = this.pres();
    const row = p ? headlineRow(p) : null;
    if (!row || !isChanged(row)) return null;
    return { label: rowLabel(this.i18n, row), delta: rowDelta(row, this.i18n.locale(), this.pointUnit()), tone: rowTone(row) };
  });

  private readonly rows = computed<CompareMetricRow[]>(() => this.pres()?.rows ?? []);

  protected readonly shortRows = computed<RowView[]>(() =>
    compactRows(this.rows(), this.activeSlot()?.pob_slot ?? '').map((r) => this.view(r)),
  );

  protected readonly allRows = computed<RowView[]>(() => this.sorted(this.rows()).map((r) => this.view(r)));

  protected readonly keyMetrics = computed<RowView[]>(() =>
    KEY_METRICS.map((k) => this.rows().find((r) => r.key === k))
      .filter((r): r is CompareMetricRow => !!r)
      .map((r) => this.view(r)),
  );

  protected readonly otherRows = computed<RowView[]>(() =>
    this.sorted(this.rows().filter((r) => !KEY_METRICS.includes(r.key) && isChanged(r))).map((r) => this.view(r)),
  );

  protected readonly groups = computed(() =>
    GROUP_ORDER.map((g) => ({
      id: g,
      rows: this.rows()
        .filter((r) => rowGroup(r.key) === g && !r.key.endsWith('_res'))
        .map((r) => this.view(r)),
    })).filter((g) => g.rows.length),
  );

  protected readonly resists = computed<ResView[]>(() => {
    const locale = this.i18n.locale();
    return (this.pres()?.resists ?? []).map((r) => {
      const diff = Math.round(r.cand) - Math.round(r.cur);
      let tone: Tone = 'neu';
      if (diff > 0) tone = 'pos';
      else if (diff < 0) tone = 'neg';
      return {
        key: r.key,
        label: this.i18n.t('compare.resShort.' + r.key),
        value: `${Math.round(r.cand).toLocaleString(locale)}%`,
        delta: diff ? `${diff > 0 ? '+' : '−'}${Math.abs(diff)}` : '',
        tone,
        low: isResLow(r.key, r.cand, r.cap ?? undefined),
      };
    });
  });

  protected readonly warnings = computed(() =>
    (this.pres()?.warnings ?? []).map((w) => ({ crit: w.severity === 'critical', text: this.warn(w) })),
  );

  protected readonly summary = computed(() => summaryText(this.i18n, this.rows()));

  protected readonly lines = computed(() => pobLines(this.pres()?.pob_lines, this.i18n.locale()));

  protected readonly hasMore = computed(
    () => this.allRows().length > this.shortRows().length || this.lines().length > 0 || this.resists().length > 0,
  );

  protected slotName(label: string): string {
    return slotLabel(this.i18n, label);
  }

  private warn(w: CompareWarning): string {
    return warningText(this.i18n, w);
  }

  // Points (crit, resistances) are written "p.p." so they are not read as a percent change.
  private pointUnit(): string {
    return this.i18n.t('compare.pp');
  }

  private sorted(rows: CompareMetricRow[]): CompareMetricRow[] {
    return GROUP_ORDER.flatMap((g) => rows.filter((r) => rowGroup(r.key) === g));
  }

  private view(row: CompareMetricRow): RowView {
    const locale = this.i18n.locale();
    const v = rowValues(row, locale);
    return { key: row.key, label: rowLabel(this.i18n, row), cur: v.cur, cand: v.cand, delta: rowDelta(row, locale, this.pointUnit()), tone: rowTone(row) };
  }
}
