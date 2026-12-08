const configured = (import.meta.env.VITE_API_URL as string | undefined)?.trim().replace(/\/+$/, '');
const base = configured ? (configured.endsWith('/api') ? configured : `${configured}/api`) : '/api';

export async function api<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  if (body === undefined && !configured && import.meta.env.PROD) {
    if (path === '/markets') return await (await import('./archive')).archiveListings() as T;
    if (path.startsWith('/market?')) {
      const id = new URLSearchParams(path.split('?')[1]).get('id');
      if (id) return await (await import('./archive')).archiveMarket(id) as T;
    }
  }
  const response = await fetch(`${base}${path}`, {
    signal,
    ...(body === undefined ? {} : {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error || `Devnet service returned HTTP ${response.status}.`);
  if (data === null) throw new Error('Devnet service did not return market data.');
  return data as T;
}

export function message(error: unknown) {
  return error instanceof Error ? error.message : 'The request failed. Try again.';
}

export type TradeAction =
  | { action: 'place'; side: number; units: string; limit: string; expiry: string }
  | { action: 'release'; sequence: string }
  | { action: 'cross'; first: string; second: string; overlap: string }
  | { action: 'settle'; number: string };

export type MarketListing = {
  id: string;
  announcement?: number;
  title?: string;
  archived?: boolean;
};

export type Listings = { operator: boolean; testFunding?: boolean; readOnly?: boolean; markets: MarketListing[] };

export type Order = {
  owner: string;
  side: number;
  units: string;
  limit: string;
  expiry: string;
  sequence: string;
};

type Mark = { index: number; timestamp: string; price: string };
export type Fill = {
  address: string;
  number: string;
  units: string;
  first: string;
  second: string;
  deposits: [string, string];
  settlement: 'Pending' | 'Cut' | 'No Cut' | 'Source void' | 'Missing proof';
  credits: [string, string];
  observations: number[];
  btcDirection: number;
};

export type Market = {
  archived: boolean;
  claimed: boolean | null;
  testFunding?: boolean;
  now: string;
  outcome: string;
  marksReady: boolean;
  missing: boolean;
  canSettle: boolean;
  open: boolean;
  book: {
    announcement: string;
    cutoff: string;
    nextFill: string;
    orders: Order[];
    orderReserves: string;
    fillReserves: string;
  };
  accounts: {
    event: string;
    history: string;
  };
  selected: (number | null)[];
  marks: Mark[];
  fills: Fill[];
  before: string | null;
  balance: { sol: number; collateral: string } | null;
  match: {
    pair: [Order, Order];
    total: string;
    units: string;
    refunds: [string, string] | null;
    deposits: [string, string] | null;
  } | null;
  signatures?: { settle?: string };
};
