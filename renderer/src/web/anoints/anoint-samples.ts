import type { AnointData } from './anoint-logic';

// Sample recipes for `ng serve`, where the player's PoB2 cannot be read.
export const ANOINT_SAMPLES: readonly AnointData[] = [
  { id: 55, name: 'Fast Acting Toxins', stats: ['Damaging Ailments deal damage 12% faster'], recipe: ['Paranoia', 'Greed', 'Isolation'] },
  { id: 94, name: 'Efficient Killing', stats: ['15% increased Mana Regeneration Rate', 'Recover 2% of maximum Mana on Kill'], recipe: ['Envy', 'Guilt', 'Paranoia'] },
  { id: 116, name: 'Insightfulness', stats: ['18% increased maximum Energy Shield', '12% increased Mana Regeneration Rate', '6% increased Intelligence'], recipe: ['Guilt', 'Disgust', 'Fear'] },
  { id: 261, name: 'Toxic Sludge', stats: ['40% increased Duration of Poisons you inflict against Slowed Enemies'], recipe: ['Suffering', 'Guilt', 'Disgust'] },
  { id: 336, name: 'Storm Swell', stats: ['Damage Penetrates 15% Cold Resistance', 'Damage Penetrates 8% Lightning Resistance'], recipe: ['Envy', 'Suffering', 'Suffering'] },
  { id: 338, name: 'Invocated Limit', stats: ['Invocated skills have 30% increased Maximum Energy'], recipe: ['Isolation', 'Ire', 'Greed'] },
  { id: 9736, name: 'Insulated Treads', stats: ['25% increased Armour and Evasion Rating', 'Gain Ailment Threshold equal to the lowest of Evasion and Armour on your Boots'], recipe: ['Ire', 'Ire', 'Ire'] },
  { id: 11826, name: 'Heavy Ammunition', stats: ['5% reduced Attack Speed', '40% increased Projectile Damage', '40% increased Projectile Stun Buildup'], recipe: ['Guilt', 'Greed', 'Greed'] },
  { id: 13693, name: 'Rhythm of Ice', stats: ['20% increased Cold Damage', '6% increased Cast Speed per Spell Echoed Recently, up to 30%'], recipe: ['Guilt', 'Ire', 'Guilt'] },
  { id: 14265, name: 'Pyromancer', stats: ['20% increased Fire Damage', '10% increased Cast Speed while Ignited', '5% reduced Movement Speed Penalty from using Fire Skills while moving'], recipe: ['Guilt', 'Guilt', 'Guilt'] },
  { id: 3663, name: "Kaom's Blessing", stats: ['The next Fire Spell you cast yourself after using a Warcry is Ancestrally Boosted'], recipe: ['Ferocity', 'Fear', 'Isolation'] },
  { id: 10169, name: 'Unfettered', stats: ['50% increased Armour while Bleeding', '10% increased Movement Speed while Sprinting'], recipe: ['Contempt', 'Envy', 'Despair'] },
];
