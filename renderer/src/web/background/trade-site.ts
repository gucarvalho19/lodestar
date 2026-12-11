import type { PriceReply } from '../../../../ipc/types';

// Searches are shared by every trade site, so a Portuguese game opens the Brazilian one.
export function tradeSiteUrl(url: string, gameLang: 'en' | 'pt'): string {
  return gameLang === 'pt' ? url.replace(/^https:\/\/www\.pathofexile\.com\/trade2\//, 'https://br.pathofexile.com/trade2/') : url;
}

// Statuses where the site did not read the hideout token (session, limit): the button stays for another try.
const TRAVEL_KEEP_STATUS = new Set([401, 403, 408, 429]);

// The site read the hideout token (it works once). A wait, the login check, an expired session or a server error keep it.
export function travelSpent(r: PriceReply<unknown>): boolean {
  if (r.ok) return true;
  if (r.code === 'league') return false;
  const st = r.status ?? 0;
  return st >= 400 && st < 500 && !TRAVEL_KEEP_STATUS.has(st);
}
