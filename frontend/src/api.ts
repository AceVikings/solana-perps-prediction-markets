const configured = (import.meta.env.VITE_API_URL as string | undefined)?.trim().replace(/\/+$/, '');
const base = configured ? (configured.endsWith('/api') ? configured : `${configured}/api`) : '/api';

async function readArchive<T>(path: string): Promise<T> {
  const archive = await import('./archive');
  if (path === '/markets') return await archive.archiveListings() as T;
  const id = new URLSearchParams(path.slice('/market?'.length)).get('id');
  if (id) return await archive.archiveMarket(id) as T;
  throw new Error('Select a market to view its settlement.');
}

export async function api<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const canReadArchive = import.meta.env.PROD && body === undefined && (path === '/markets' || path.startsWith('/market?'));
  if (canReadArchive && !configured) return readArchive<T>(path);
  const offline = async (error: unknown) => {
    if (canReadArchive && !signal?.aborted) {
      try { return await readArchive<T>(path); }
      catch { throw error; }
    }
    throw error;
  };
  let response: Response;
  try {
    response = await fetch(`${base}${path}`, {
      signal,
      ...(body === undefined ? {} : {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    });
  } catch (error) {
    return offline(error);
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const error = new Error(data?.error || `Devnet service returned HTTP ${response.status}.`);
    if (response.status >= 500) return offline(error);
    throw error;
  }
  if (data === null) return offline(new Error('Devnet service did not return market data.'));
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

export type MarketReference = {
  title: string;
  question: string;
  outcomes: [string, string];
  releasedAt: number;
  eventSource: string;
  eventUrl: string;
  marksUrl: string;
  markDecimals: number;
  result: string;
};

export type MarketListing = {
  id: string;
  announcement?: number;
  title?: string;
  archived?: boolean;
  reference?: MarketReference;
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
  reference?: MarketReference;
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
