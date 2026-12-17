import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, ElementRef, inject } from '@angular/core';
import { TPipe } from '../i18n/i18n';
import { CastlesCrestComponent, CastlesMarkComponent } from './castles-art.component';
import { FACTIONS } from './castles-data';
import { CastlesService } from './castles.service';
import { GUIDE_AHEAD, GUIDE_GAINS, GUIDE_HOLD, GUIDE_LOSSES, GUIDE_SECTIONS, GUIDE_SIEGE, GUIDE_STEPS, GUIDE_TERMS, GUIDE_TIPS, GuideTag } from './castles-guide.data';

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII'];

function scrollTo(el: Element | null | undefined): void {
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  el?.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'start' });
}

@Component({
  selector: 'app-castles-guide',
  imports: [NgTemplateOutlet, TPipe, CastlesCrestComponent, CastlesMarkComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './castles-guide.component.html',
  styleUrl: './castles-guide.component.scss',
})
export class CastlesGuideComponent {
  protected readonly svc = inject(CastlesService);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);

  protected readonly sections = GUIDE_SECTIONS;
  protected readonly steps = GUIDE_STEPS;
  protected readonly siege = GUIDE_SIEGE;
  protected readonly hold = GUIDE_HOLD;
  protected readonly gains = GUIDE_GAINS;
  protected readonly losses = GUIDE_LOSSES;
  protected readonly ahead = GUIDE_AHEAD;
  protected readonly terms = GUIDE_TERMS;
  protected readonly tips = GUIDE_TIPS;
  protected readonly roman = ROMAN;
  protected readonly factions = FACTIONS;

  protected sectionOf(n: number): string {
    return GUIDE_SECTIONS[n];
  }

  protected tagLabel(tag: GuideTag): string {
    return tag.label ?? (tag.src === 'official' ? 'castles.g.tag.official' : 'castles.g.tag.reports');
  }

  // In-page jumps: the tab scrolls inside the app's content area, not the window.
  protected jump(id: string): void {
    scrollTo(this.host.nativeElement.querySelector('#cg-' + id));
  }

  open(): void {
    scrollTo(this.host.nativeElement);
  }
}
