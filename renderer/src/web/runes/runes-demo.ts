// Sample prices for #/runes?demo=1, not real ones.
import type { PriceLine } from './runes-logic';

// Units of each currency per Divine.
export const RUNES_DEMO_RATES: Record<string, number> = { exalted: 380, chaos: 28 };

const line = (name: string, cat: string, div: number): PriceLine => ({ name, cat, div, image: '' });

export const RUNES_DEMO_LINES: PriceLine[] = [
  line('Divine Orb', 'Currency', 1),
  line('Exalted Orb', 'Currency', 1 / 380),
  line('Chaos Orb', 'Currency', 1 / 28),
  line('Greater Orb of Augmentation', 'Currency', 0.0021),
  line('Perfect Orb of Augmentation', 'Currency', 0.012),
  line('Greater Exalted Orb', 'Currency', 0.021),
  line('Perfect Exalted Orb', 'Currency', 0.26),
  line('Greater Regal Orb', 'Currency', 0.0068),
  line('Orb of Annulment', 'Currency', 0.095),
  line("Gemcutter's Prism", 'Currency', 0.0029),
  line("Hinekora's Lock", 'Currency', 42),
  line('Mirror of Kalandra', 'Currency', 210),
  line('Warding Rune of Reinforcement', 'Runes', 0.18),
  line('Warding Rune of Disintegration', 'Runes', 0.41),
  line('Warding Rune of Annihilation', 'Runes', 1.6),
  line('Warding Rune of Heart', 'Runes', 0.07),
  line('Greater Iron Rune', 'Runes', 0.004),
  line("Thrud's Might", 'Runes', 0.9),
  line('Uncut Skill Gem (Level 19)', 'UncutGems', 0.031),
  line('Uncut Skill Gem (Level 20)', 'UncutGems', 0.12),
  line('Uncut Spirit Gem (Level 20)', 'UncutGems', 0.08),
  line('Perfect Flux', 'Expedition', 0.35),
  line("Aldur's Saga", 'Expedition', 0.05),
];
