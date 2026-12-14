// Classes of the "Item bases" category: each id is a file in renderer/public/data/regex/.
import { ANY_SHIELD, SPLIT_SHIELD_IDS, VENDOR_CLASSES, type VendorOption } from './vendor-regex';

// The vendor classes plus those only found as drops.
export const BASE_CLASSES: VendorOption[] = [
  ...VENDOR_CLASSES.flatMap((g) => g.options)
    .filter((c) => !SPLIT_SHIELD_IDS.includes(c.id))
    .map((c) => (c.id === ANY_SHIELD.id ? ANY_SHIELD : c)),
  { id: 'jewels', en: 'Jewels', pt: 'Joias', pattern: 's: je', ptPattern: 'm: jo' },
  { id: 'lflasks', en: 'Life Flasks', pt: 'Frascos de Vida', pattern: 's: life f', ptPattern: 'm: frascos de v' },
  { id: 'mflasks', en: 'Mana Flasks', pt: 'Frascos de Mana', pattern: 's: mana f', ptPattern: 'm: frascos de m' },
  { id: 'charms', en: 'Charms', pt: 'Patuás', pattern: 's: char', ptPattern: 'm: patu' },
];

export const BASE_CLASS_IDS: readonly string[] = BASE_CLASSES.map((c) => c.id);
