import type { Listing } from '../filters/interfaces';

export function buildExchangeQuery(want: string, have: string[], listing: Listing, minimum?: number): unknown {
  return {
    engine: 'new',
    query: { status: { option: listing === 'any' ? 'any' : 'online' }, have, want: [want], ...(minimum ? { minimum } : {}) },
    sort: { have: 'asc' },
  };
}
