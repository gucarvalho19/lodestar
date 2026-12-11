const TITLE_PT = /^(Derrote|Abra o portão e derrote|Complete os rituais e derrote|Atravesse|Viaje para|Navegue para|Siga para|Entre n[oa]s?|Suba até|Conclua)\s+(.+?)(\s+(?:e |em |até ).*)?$/;
const TITLE_EN = /^(Defeat|Open the gate and defeat|Complete the rituals and defeat|Cross to|Cross|Travel to|Sail to|Head to|Enter the|Climb to|Complete)\s+(.+?)(\s+(?:and |to |in (?!the )).*)?$/;

export function hudTitleParts(title: string): { pre: string; hl: string; post: string } {
  const m = TITLE_PT.exec(title) ?? TITLE_EN.exec(title);
  return m ? { pre: m[1] + ' ', hl: m[2], post: m[3] ?? '' } : { pre: title, hl: '', post: '' };
}

export function hudKindIcon(kind: string | undefined): string {
  return kind === 'boss' ? 'skull' : kind === 'travel' ? 'route' : kind === 'optional' ? 'plus' : 'diamond';
}
