import type { CastleMark } from './castles-art.component';

// "How the war works" section of the Castles tab; text lives in i18n (castles.g.*).
// Every fact carries where it stands: confirmed by GGG (patch notes, posts, item data) or only player reports.
export type GuideSource = 'official' | 'reports';

export interface GuideTag {
  readonly src: GuideSource;
  // i18n key for a custom label; default is the source name.
  readonly label?: string;
}

export interface GuideLine {
  readonly b: string;
  readonly t: string;
  readonly tags: readonly GuideTag[];
  readonly mark?: CastleMark;
}

export interface GuideStep {
  readonly title: string;
  readonly text: string;
  readonly where?: string;
  readonly tags: readonly GuideTag[];
}

export interface GuideTerm {
  readonly mark: CastleMark;
  readonly title: string;
  readonly text: string;
}

const OF: GuideTag = { src: 'official' };
const REL: GuideTag = { src: 'reports' };
const REL_SHORT: GuideTag = { src: 'reports', label: 'castles.g.tag.short' };
const HOW_MUCH: GuideTag = { src: 'reports', label: 'castles.g.tag.howMuch' };

const line = (key: string, tags: readonly GuideTag[], mark?: CastleMark): GuideLine => ({ b: `castles.g.${key}.b`, t: `castles.g.${key}.t`, tags, mark });

export const GUIDE_SECTIONS = ['path', 'siege', 'gains', 'ahead', 'terms', 'tips'] as const;

export const GUIDE_STEPS: readonly GuideStep[] = [
  { title: 'castles.g.step1.title', text: 'castles.g.step1.text', where: 'castles.g.step1.where', tags: [REL_SHORT] },
  { title: 'castles.g.step2.title', text: 'castles.g.step2.text', where: 'castles.g.step2.where', tags: [OF] },
  { title: 'castles.g.step3.title', text: 'castles.g.step3.text', tags: [REL] },
  { title: 'castles.g.step4.title', text: 'castles.g.step4.text', tags: [OF] },
];

export const GUIDE_SIEGE: readonly GuideLine[] = [
  line('siege1', [OF]),
  line('siege2', [REL_SHORT]),
  line('siege3', [OF]),
  line('siege4', [REL_SHORT]),
  line('siege5', [OF]),
];

export const GUIDE_HOLD: readonly GuideLine[] = [
  line('hold1', [REL_SHORT], 'front'),
  line('hold2', [REL_SHORT], 'fort'),
  line('hold3', [OF], 'moon'),
  line('hold4', [REL_SHORT], 'strength'),
];

export const GUIDE_GAINS: readonly GuideLine[] = [
  line('gain1', [OF]),
  line('gain2', [OF, HOW_MUCH]),
  line('gain3', [OF]),
  line('gain4', [OF]),
  line('gain5', [OF]),
  line('gain6', [OF]),
];

export const GUIDE_LOSSES: readonly GuideLine[] = [line('lose2', []), line('lose3', []), line('lose4', [OF]), line('lose5', [])];

export const GUIDE_AHEAD: readonly GuideStep[] = [
  { title: 'castles.g.ahead1.title', text: 'castles.g.ahead1.text', tags: [OF, HOW_MUCH] },
  { title: 'castles.g.ahead2.title', text: 'castles.g.ahead2.text', tags: [REL] },
  { title: 'castles.g.ahead3.title', text: 'castles.g.ahead3.text', tags: [REL] },
];

export const GUIDE_TERMS: readonly GuideTerm[] = [
  { mark: 'crown', title: 'castles.g.term.lord', text: 'castles.g.term.lord.d' },
  { mark: 'fort', title: 'castles.g.term.commanders', text: 'castles.g.term.commanders.d' },
  { mark: 'strength', title: 'castles.g.term.strength', text: 'castles.g.term.strength.d' },
  { mark: 'danger', title: 'castles.g.term.attack', text: 'castles.g.term.attack.d' },
  { mark: 'moon', title: 'castles.g.term.moon', text: 'castles.g.term.moon.d' },
  { mark: 'front', title: 'castles.g.term.front', text: 'castles.g.term.front.d' },
];

export const GUIDE_TIPS: readonly { b: string; t: string }[] = [1, 2, 3, 4, 5, 6].map((n) => ({ b: `castles.g.tip${n}.b`, t: `castles.g.tip${n}.t` }));
