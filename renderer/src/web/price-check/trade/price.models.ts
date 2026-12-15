import type { TipItem, TradeItem } from './price-tip';

export interface ListingRow {
  id: string;
  amount: number;
  currency: string;
  currencyText: string;
  image: string;
  div: number | null;
  ago: string;
  agoFull: string;
  status: 'online' | 'afk' | 'offline';
  instant: boolean;
  account: string;
  ign: string;
  ilvl: number | null;
  level: number | null;
  quality: number | null;
  corrupted: boolean;
  count: number;
  // Stackable items: the seller's stock (summed when rows merge); null otherwise.
  stack: number | null;
  dps: number | null;
  tip: TipItem | null;
  mine: boolean;
  gone: boolean;
  demand: boolean;
  whisper: string;
  // Instant buyout listings only; short-lived.
  hideoutToken: string;
}

export interface BulkRow {
  have: string;
  haveText: string;
  image: string;
  rate: number;
  // The seller trades `lot` items for `lotPay` of the buyer's currency (e.g. 10 divine for 60 chaos).
  lot: number;
  lotPay: number;
  stock: number;
  ago: string;
  agoFull: string;
  status: 'online' | 'afk' | 'offline';
  account: string;
  ign: string;
  mine: boolean;
  div: number | null;
}

export interface NinjaRef {
  name: string;
  div: number;
  change: number | null;
  volume: number | null;
  url: string;
  spark: number[];
  related: { name: string; div: number; change: number | null; image: string }[];
}

export interface FetchedItem {
  id: string;
  gone?: boolean;
  listing: { whisper?: string; hideout_token?: string; in_demand?: boolean; indexed: string; price?: { amount: number; currency: string }; fee?: number; account: { name: string; lastCharacterName?: string; online?: { status?: string } | null } };
  item: TradeItem & { stackSize?: number; properties?: { name: string; values: [string, number][] }[] };
}

export interface ExchangeResult {
  listing: { indexed: string; offers: { exchange: { currency: string; amount: number }; item: { amount: number; stock: number } }[]; account: { name: string; lastCharacterName?: string; online?: { status?: string } | null } };
}
