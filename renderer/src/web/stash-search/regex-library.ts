// Simple on purpose (a starting point for beginners); snippets match the generator (vendor-regex.ts).
// `text`/`textPt` are per client language (the search compares with the client text); without `text` it comes from the generator.
import { buildVendorRegex, type RegexLang } from './vendor-regex';

export interface LibrarySel {
  classes?: string[];
  mods?: string[];
  moveSpeed?: number;
}

export interface LibraryEntry {
  id: string;
  section: 'essentials' | 'class';
  icon: string;
  pt: { name: string; desc: string };
  en: { name: string; desc: string };
  sel: LibrarySel;
  text: string;
  textPt: string;
}

const build = (sel: LibrarySel, lang: RegexLang = 'en'): string =>
  buildVendorRegex({
    lang,
    classes: new Set(sel.classes ?? []),
    options: new Set(sel.mods ?? []),
    modMode: 'any',
    moveSpeed: sel.moveSpeed ?? 0,
    minItemLevel: 0,
    maxReqLevel: 0,
  }).text;

const entry = (
  id: string,
  section: LibraryEntry['section'],
  icon: string,
  pt: LibraryEntry['pt'],
  en: LibraryEntry['en'],
  sel: LibrarySel,
  text?: string,
  textPt?: string,
): LibraryEntry => ({ id, section, icon, pt, en, sel, text: text ?? build(sel), textPt: textPt ?? build(sel, 'pt') });

const ATTACK_MODS = ['damage:flatphys', 'damage:flatele', 'damage:incphys', 'speed:aspd', 'skills:anyskill'];
const ATTACK_PT = 'Dano físico e elemental adicional, dano físico, vel. de ataque e +nível de habilidades.';
const ATTACK_EN = 'Added physical and elemental damage, physical damage, attack speed and +level of skills.';
const SPELL_MODS = ['damage:spelldmg', 'speed:cspd', 'skills:anyskill'];
const SPELL_PT = 'Dano de feitiço, vel. de conjuração e +nível de habilidades.';
const SPELL_EN = 'Spell damage, cast speed and +level of skills.';

const weapon = (
  id: string,
  cls: string,
  pt: string,
  en: string,
  mods = ATTACK_MODS,
  ptDesc = ATTACK_PT,
  enDesc = ATTACK_EN,
  icon = 'sword',
): LibraryEntry => entry(id, 'class', icon, { name: pt, desc: ptDesc }, { name: en, desc: enDesc }, { classes: [cls], mods });

export const REGEX_LIBRARY: LibraryEntry[] = [
  entry(
    'lib-ms',
    'essentials',
    'boot',
    { name: 'Botas com velocidade de movimento', desc: 'Botas com movement speed.' },
    { name: 'Boots with movement speed', desc: 'Boots with movement speed.' },
    { classes: ['boots'], moveSpeed: 1 },
    '"s: boo" "movement speed"',
    '"m: bo" "velocidade de movimento"',
  ),
  entry(
    'lib-res',
    'essentials',
    'shield',
    { name: 'Resistências elementais', desc: 'Resistência a fogo, gelo, raio ou a todas.' },
    { name: 'Elemental resistances', desc: 'Fire, cold, lightning or all resistances.' },
    { mods: ['res:fire', 'res:cold', 'res:light', 'res:allres'] },
    '"(fire|cold|lightning) res|all elemental res"',
  ),
  entry(
    'lib-chaosres',
    'essentials',
    'skull',
    { name: 'Resistência a caos', desc: 'Equipamentos com resistência a caos.' },
    { name: 'Chaos resistance', desc: 'Gear with chaos resistance.' },
    { mods: ['res:chaos'] },
  ),
  entry(
    'lib-life',
    'essentials',
    'heart',
    { name: 'Vida máxima', desc: 'Equipamentos com vida máxima.' },
    { name: 'Maximum life', desc: 'Gear with maximum life.' },
    { mods: ['defmods:life'] },
    '"to maximum life"',
  ),
  entry(
    'lib-adds',
    'essentials',
    'flame',
    { name: 'Dano físico e elemental adicional', desc: 'Adds Physical Damage ou Adds Elemental Damage (armas, anéis, luvas).' },
    { name: 'Adds physical and elemental damage', desc: 'Adds Physical Damage or Adds Elemental Damage (weapons, rings, gloves).' },
    { mods: ['damage:flatphys', 'damage:flatele'] },
  ),
  entry(
    'lib-aspd',
    'essentials',
    'bolt',
    { name: 'Velocidade de ataque', desc: 'Equipamentos com velocidade de ataque.' },
    { name: 'Attack speed', desc: 'Gear with attack speed.' },
    { mods: ['speed:aspd'] },
  ),
  entry(
    'lib-cspd',
    'essentials',
    'wand',
    { name: 'Velocidade de conjuração', desc: 'Equipamentos com velocidade de conjuração.' },
    { name: 'Cast speed', desc: 'Gear with cast speed.' },
    { mods: ['speed:cspd'] },
  ),
  entry(
    'lib-gems',
    'essentials',
    'gem',
    { name: '+ nível de habilidades', desc: 'Qualquer "+# to Level of all ... Skills".' },
    { name: '+ level of skills', desc: 'Any "+# to Level of all ... Skills".' },
    { mods: ['skills:anyskill'] },
  ),
  entry(
    'lib-spellskills',
    'essentials',
    'spark',
    { name: '+ nível de feitiços', desc: '"+# to Level of all Spell Skills" e dos feitiços por elemento.' },
    { name: '+ level of spell skills', desc: '"+# to Level of all Spell Skills" and per-element spell skills.' },
    { mods: ['skills:spell', 'skills:fire', 'skills:cold', 'skills:light', 'skills:chaos', 'skills:phys'] },
    undefined,
    // The six generator patterns side by side pass the 250-character limit in Portuguese; same tokens, shared prefix.
    '"\\+\\d+ ao n.vel de todas as habilidades de magia( de fogo| de frio| de caos| el.trica|s f.sicas)?$"',
  ),
  weapon('lib-bow', 'bows', 'Arco (Bow)', 'Bow'),
  weapon('lib-crossbow', 'crossbows', 'Besta (Crossbow)', 'Crossbow'),
  weapon('lib-dagger', 'daggers', 'Adaga (Dagger)', 'Dagger'),
  weapon('lib-sword1', 'swords1', 'Espada de uma mão (Sword)', 'One Hand Sword'),
  weapon('lib-sword2', 'swords2', 'Espada de duas mãos (Two Hand Sword)', 'Two Hand Sword'),
  weapon('lib-axe1', 'axes1', 'Machado de uma mão (Axe)', 'One Hand Axe'),
  weapon('lib-axe2', 'axes2', 'Machado de duas mãos (Two Hand Axe)', 'Two Hand Axe'),
  weapon('lib-mace', 'maces1', 'Maça (Mace)', 'One Hand Mace'),
  weapon('lib-mace2', 'maces2', 'Maça de duas mãos (Two Hand Mace)', 'Two Hand Mace'),
  weapon('lib-qstaff', 'qstaves', 'Bastão (Quarterstaff)', 'Quarterstaff'),
  weapon('lib-spear', 'spears', 'Lança (Spear)', 'Spear'),
  weapon('lib-claw', 'claws', 'Garra (Claw)', 'Claw'),
  weapon('lib-flail', 'flails', 'Mangual (Flail)', 'Flail'),
  weapon('lib-talisman', 'talismans', 'Talismã (Talisman)', 'Talisman'),
  weapon('lib-trap', 'traps', 'Armadilha (Trap)', 'Trap'),
  weapon('lib-wand', 'wands', 'Varinha (Wand)', 'Wand', SPELL_MODS, SPELL_PT, SPELL_EN, 'spark'),
  weapon('lib-staff', 'staves', 'Cajado (Staff)', 'Staff', SPELL_MODS, SPELL_PT, SPELL_EN, 'spark'),
  weapon(
    'lib-sceptre',
    'sceptres',
    'Cetro (Sceptre)',
    'Sceptre',
    ['defmods:spirit', 'skills:minion', 'skills:anyskill'],
    'Spirit, bônus de lacaios e +nível de habilidades.',
    'Spirit, minion bonuses and +level of skills.',
    'spark',
  ),
  weapon(
    'lib-focus',
    'foci',
    'Foco (Focus)',
    'Focus',
    ['defmods:esmod', 'damage:spelldmg', 'speed:cspd', 'skills:anyskill'],
    'Escudo de energia, dano de feitiço, vel. de conjuração e +nível de habilidades.',
    'Energy shield, spell damage, cast speed and +level of skills.',
    'shield',
  ),
];
