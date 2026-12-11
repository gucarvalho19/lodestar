export const SEARCH_LIMIT = 250;

export function savedIcon(name: string): string {
  const n = name.toLowerCase();
  if (/bota|boot|moviment|movement|speed/.test(n)) return 'route';
  if (/resist|armou?r|armadura|escudo|shield|defes/.test(n)) return 'shield';
  if (/vida|life|heart/.test(n)) return 'heart';
  if (/mana|spirit|esp[ií]rito/.test(n)) return 'drop';
  if (/gema|gem|n[ií]vel|level|skill|habilidade/.test(n)) return 'gem';
  if (/arma|weapon|bow|arco|sword|espada|dano|damage|adaga|dagger|crossbow|besta|spear|lança/.test(n)) return 'sword';
  return 'bookmark';
}

export const CLASS_ICON: Record<string, string> = {
  helmets: 'helmet',
  body: 'armour',
  gloves: 'glove',
  boots: 'boot',
  shields: 'shield',
  tower: 'shield',
  crest: 'shield',
  targes: 'shield',
  bucklers: 'buckler',
  foci: 'focus',
  quivers: 'quiver',
  wands: 'wand',
  sceptres: 'sceptre',
  swords1: 'sword',
  axes1: 'axe',
  maces1: 'mace',
  spears: 'spear',
  claws: 'claw',
  daggers: 'dagger',
  flails: 'flail',
  bows: 'bow',
  crossbows: 'crossbow',
  staves: 'staff',
  qstaves: 'qstaff',
  swords2: 'swords',
  axes2: 'axe',
  maces2: 'mace',
  talismans: 'talisman',
  traps: 'trap',
  amulets: 'amuletIc',
  rings: 'ringIc',
  belts: 'belt',
};

export const GROUP_ICON: Record<string, string> = {
  damage: 'swords',
  defmods: 'heart',
  res: 'shield',
  speed: 'bolt',
  skills: 'gem',
  attr: 'dumbbell',
  other: 'spark',
  rarity: 'diamond',
  defence: 'layers',
  props: 'sliders',
  move: 'steps',
};
