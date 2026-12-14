import type { Pob2GemInfo, PobBuildData, PobGemData, PobSkillGroup } from '../background/bridge';

// Sample build for the browser test only (#/gems?demo=1).
const gem = (name: string, support: boolean, level: number | null, enabled = true): PobGemData => ({ name, support, enabled, level, quality: 0, gemId: '' });
const group = (label: string, gems: PobGemData[], source = ''): PobSkillGroup => ({ label, enabled: true, slot: '', source, gems });

export const DEMO_BUILD: PobBuildData = {
  profileId: 'demo',
  name: 'Demo',
  meta: { className: 'Ranger', ascendClassName: 'Deadeye', level: 72, targetVersion: '0_4' },
  treeSpecs: [],
  skillSets: [
    {
      id: 1,
      title: 'Leveling',
      active: false,
      groups: [
        group('', [gem('Lightning Arrow', false, 12), gem('Rapid Attacks I', true, 3), gem('Fork', true, 1)]),
        group('', [gem('Herald of Ice', false, 10)]),
      ],
    },
    {
      id: 2,
      title: 'Mapping',
      active: true,
      groups: [
        group('Main', [gem('Tornado Shot', false, 19), gem("Garukhan's Resolve", true, 1), gem('Rapid Attacks II', true, 5), gem('Pierce I', true, 1, false)]),
        group('', [gem('Lightning Rod', false, 16), gem('Rapid Attacks II', true, 5), gem('Magnified Area I', true, 1)]),
        group('Auras', [gem('Herald of Ice', false, 18), gem('Wind Dancer', false, 14)]),
        group('', [gem('Cast on Critical', false, 12), gem('Lightning Warp', false, 12)]),
        group('', [gem('Sniper’s Mark', false, 15)], 'Item:3:Some Unique'),
      ],
    },
  ],
};

const info = (support: boolean, color: Pob2GemInfo['color'], tags: string[]): Pob2GemInfo => ({ support, attribute: 'dex', color, gemType: '', tags, tier: 1, maxLevel: 20, family: '', gameId: '' });

export const DEMO_GEMS: Record<string, Pob2GemInfo> = {
  'Lightning Arrow': info(false, 'green', ['attack', 'projectile']),
  'Tornado Shot': info(false, 'green', ['attack', 'projectile']),
  'Lightning Rod': info(false, 'green', ['attack', 'area']),
  'Herald of Ice': info(false, 'green', ['buff', 'persistent', 'herald']),
  'Wind Dancer': info(false, 'green', ['buff', 'persistent']),
  'Cast on Critical': info(false, 'blue', ['buff', 'persistent', 'meta']),
  'Lightning Warp': info(false, 'blue', ['spell']),
  'Rapid Attacks I': info(true, 'green', ['support']),
  'Rapid Attacks II': info(true, 'green', ['support']),
  Fork: info(true, 'green', ['support']),
  "Garukhan's Resolve": info(true, 'red', ['support']),
  'Pierce I': info(true, 'green', ['support']),
  'Magnified Area I': info(true, 'blue', ['support']),
};
