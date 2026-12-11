import type { StepKind } from '../../../../ipc/models';

export type * from '../../../../ipc/models';

export interface AreaInfo {
  id: string;
  act: number;
  name: string;
  town?: boolean;
  levelMin?: number;
  levelMax?: number;
}

type StepTag = 'optional';

export interface QuestReward {
  quest: string;
  items: string;
  from?: string;
}

export type GuideOptional = string | { text: string; en?: string; items?: string; reward?: QuestReward; /** Own area: when entering it, the HUD shows this optional instead of the main one. */ area?: string };

interface GuideStep {
  id: string;
  area: string;
  kind: StepKind;
  title: string;
  target?: string;
  notes?: string[];
  optionals?: GuideOptional[];
  rewards?: QuestReward[];
  tags?: StepTag[];
}

interface GuideAct {
  act: number;
  draft?: boolean;
  steps: GuideStep[];
}

export interface GuideFile {
  meta: { name: string; version: string; note?: string };
  acts: GuideAct[];
}

export interface FlatStep extends GuideStep {
  act: number;
  draft: boolean;
}
