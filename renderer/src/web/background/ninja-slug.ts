// poe.ninja league path: lowercase letters and digits only, with "hc" moved to the end ("HC Fate of the Vaal" → "fateofthevaalhc").
export function ninjaLeagueSlug(league: string): string {
  let lg = league.toLowerCase();
  const hc = lg.startsWith('hc ');
  lg = lg.replace(/^hc /, '').replace(/[^a-z0-9]/g, '');
  return lg + (hc ? 'hc' : '');
}
