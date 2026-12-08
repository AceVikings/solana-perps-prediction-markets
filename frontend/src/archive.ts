import { Connection, PublicKey, SYSVAR_CLOCK_PUBKEY, type AccountInfo } from '@solana/web3.js';
import content from '../../demo/devnet-replays.json?raw';
import type { Fill, Listings, Market } from './api';

type Replay = {
  network: string;
  announcement: number;
  accounts: Record<'market' | 'eventProgram' | 'markProgram' | 'series' | 'fill' | 'event' | 'history' | 'mint' | 'vault', string>;
  signatures: { settle: string };
};

const replays = JSON.parse(content) as Record<string, Replay>;
const names: Record<string, string> = {
  cut: 'Fed cuts · BTC +2%', hold: 'Fed holds · BTC +2%', flat: 'Fed holds · BTC flat',
  down: 'Fed cuts · BTC −2%', missing: 'Missing proof', void: 'Source void',
};
const anchors = [-540n, -480n, -420n, -360n, 360n, 420n, 480n, 540n];
const outcomes = ['Open', 'Cut', 'No Cut', 'Void'];
const outcomesByFill: Fill['settlement'][] = ['Pending', 'Cut', 'No Cut', 'Source void', 'Missing proof'];
const genesis = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
const clockOwner = new PublicKey('Sysvar1111111111111111111111111111111111111');
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const verified = new Set<Connection>();
const saved = new Map<string, Promise<Market>>();
const providers = ['https://api.devnet.solana.com', 'https://rpc.magicblock.app/devnet'].map((url) => new Connection(url, {
  commitment: 'confirmed',
  disableRetryOnRateLimit: true,
  fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(7_000) }),
}));

export async function archiveListings(): Promise<Listings> {
  return {
    operator: false,
    testFunding: false,
    readOnly: true,
    markets: Object.entries(replays).map(([id, entry]) => ({ id, title: names[id], archived: true, announcement: entry.announcement })),
  };
}

function require(condition: unknown, reason: string): asserts condition {
  if (!condition) throw new Error(`Settlement could not be verified on Devnet. ${reason}`);
}

function account(info: AccountInfo<Uint8Array> | null, owner: PublicKey, size: number, tag?: string) {
  require(info && info.owner.equals(owner) && !info.executable && info.data.length === size, 'Unexpected account owner or size.');
  const data = info.data;
  require(!tag || decoder.decode(data.subarray(0, 8)) === tag, 'Unexpected account type.');
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  return {
    u8: (offset: number) => view.getUint8(offset),
    i8: (offset: number) => view.getInt8(offset),
    u32: (offset: number) => view.getUint32(offset, true),
    u64: (offset: number) => view.getBigUint64(offset, true),
    i64: (offset: number) => view.getBigInt64(offset, true),
    key: (offset: number) => new PublicKey(data.subarray(offset, offset + 32)),
  };
}

function u64Seed(value: bigint) {
  const seed = new Uint8Array(8);
  new DataView(seed.buffer).setBigUint64(0, value, true);
  return seed;
}

async function read(connection: Connection, replay: Replay): Promise<Market> {
  if (!verified.has(connection)) {
    require(await connection.getGenesisHash() === genesis, 'RPC did not report the Devnet genesis hash.');
    verified.add(connection);
  }
  const a = replay.accounts;
  const program = new PublicKey(a.market);
  const seriesKey = new PublicKey(a.series);
  const fillKey = new PublicKey(a.fill);
  const eventKey = new PublicKey(a.event);
  const markKey = new PublicKey(a.history);
  const eventProgram = new PublicKey(a.eventProgram);
  const markProgram = new PublicKey(a.markProgram);
  const [seriesInfo, fillInfo, eventInfo, markInfo, clockInfo] = await connection.getMultipleAccountsInfo(
    [seriesKey, fillKey, eventKey, markKey, SYSVAR_CLOCK_PUBKEY], 'confirmed',
  );
  const series = account(seriesInfo, program, 268 + 73 * 32, 'EVSER001');
  const trade = account(fillInfo, program, 194, 'EVFILL01');
  const event = account(eventInfo, eventProgram, 57, 'FEDCUT01');
  const markLength = markInfo?.data.length ?? 0;
  require(markLength >= 20 && markLength <= 20 + 16 * 32 && (markLength - 20) % 16 === 0, 'Unexpected mark vector length.');
  const history = account(markInfo, markProgram, markLength, 'BTCMARK1');
  const now = account(clockInfo, clockOwner, 40).i64(32);

  const [derivedSeries] = PublicKey.findProgramAddressSync([encoder.encode('series'), eventKey.toBytes(), markKey.toBytes()], program);
  require(derivedSeries.equals(seriesKey) && trade.key(8).equals(seriesKey), 'Series addresses do not match the manifest.');
  require(series.key(8).equals(eventKey) && series.key(40).equals(eventProgram)
    && series.key(72).equals(markKey) && series.key(104).equals(markProgram)
    && series.key(136).toBase58() === a.mint && series.key(168).toBase58() === a.vault, 'Pinned source or collateral identity differs.');
  const number = trade.u64(40);
  const [derivedFill] = PublicKey.findProgramAddressSync([encoder.encode('fill'), seriesKey.toBytes(), u64Seed(number)], program);
  require(derivedFill.equals(fillKey) && number < series.u64(240), 'Unexpected fill address.');
  const announcement = series.i64(200);
  const cutoff = series.i64(208);
  const markDeadline = series.i64(224);
  require(announcement === BigInt(replay.announcement) && announcement === event.i64(40)
    && announcement === history.i64(8) && cutoff <= announcement && cutoff <= now, 'Source timestamps do not match the archived series.');

  const count = history.u32(16);
  require(20 + count * 16 === markLength, 'Mark sequence length differs from the account layout.');
  const sourceMarks = Array.from({ length: count }, (_, index) => ({
    index, timestamp: history.i64(20 + index * 16), price: history.u64(28 + index * 16),
  }));
  require(sourceMarks.every((mark, index) => mark.price > 0n
    && (index === 0 || mark.timestamp > sourceMarks[index - 1].timestamp)), 'Mark sequence is not valid.');
  const marks = sourceMarks.filter((mark) => mark.timestamp <= now);
  const selected = anchors.map((offset) => {
    const anchor = announcement + offset;
    const index = marks.findIndex((mark) => mark.timestamp >= anchor);
    return index > 0 && marks[index].timestamp <= anchor + 15n && marks[index].timestamp <= markDeadline ? index : null;
  });
  const marksReady = selected.every((index) => index !== null);

  const settlement = outcomesByFill[trade.u8(136)];
  const outcome = outcomes[event.u8(48)];
  const units = trade.u64(112);
  const firstDeposit = trade.u64(120);
  const secondDeposit = trade.u64(128);
  const firstCredit = trade.u64(137);
  const secondCredit = trade.u64(145);
  const observations = anchors.map((_, index) => trade.u32(153 + index * 4));
  const direction = trade.i8(185);
  require(outcome && settlement && settlement !== 'Pending' && units > 0n && trade.i64(186) <= now
    && firstDeposit + secondDeposit === units * 60_000_000n
    && firstCredit + secondCredit === firstDeposit + secondDeposit
    && [-1, 0, 1].includes(direction), 'Unexpected archived settlement balances or status.');
  if (settlement === 'Cut' || settlement === 'No Cut') {
    require(settlement === outcome && marksReady && observations.every((mark, index) => mark === selected[index]), 'Settlement proofs do not match the archived sources.');
  } else {
    require(firstCredit === firstDeposit && secondCredit === secondDeposit, 'Refund does not match the original deposits.');
  }
  const fill: Fill = {
    address: a.fill, number: String(number), units: String(units),
    first: trade.key(48).toBase58(), second: trade.key(80).toBase58(),
    deposits: [String(firstDeposit), String(secondDeposit)], credits: [String(firstCredit), String(secondCredit)],
    settlement, observations, btcDirection: direction,
  };
  const ordersCount = series.u32(264);
  require(ordersCount <= 32, 'Order book size exceeds the account limit.');
  const orders = Array.from({ length: ordersCount }, (_, index) => {
    const start = 268 + index * 73;
    const side = series.u8(start + 32);
    require(side === 0 || side === 1, 'Unexpected order side in the archived book.');
    return {
      owner: series.key(start).toBase58(), side, units: String(series.u64(start + 33)),
      limit: String(series.u64(start + 41)), expiry: String(series.i64(start + 49)), sequence: String(series.u64(start + 65)),
    };
  });

  return {
    archived: true, claimed: null, now: String(now), outcome, marksReady, missing: settlement === 'Missing proof',
    canSettle: false, open: false, match: null, before: null, balance: null,
    book: {
      announcement: String(announcement), cutoff: String(cutoff), nextFill: String(series.u64(240)), orders,
      orderReserves: String(series.u64(248)), fillReserves: String(series.u64(256)),
    },
    accounts: { event: a.event, history: a.history }, selected,
    marks: marks.map(({ index, price, timestamp }) => ({ index, price: String(price), timestamp: String(timestamp) })),
    fills: [fill], signatures: { settle: replay.signatures.settle },
  };
}

async function fetchArchive(replay: Replay): Promise<Market> {
  require(replay.network === 'devnet', 'Settlement is on an unexpected network.');
  for (const connection of providers) {
    try { return await read(connection, replay); }
    catch (error) {
      if (error instanceof Error && error.message.startsWith('Settlement could not be verified on Devnet.')) throw error;
    }
  }
  throw new Error('Settlement data is temporarily unavailable. Refresh to try again.');
}

export async function archiveMarket(id: string): Promise<Market> {
  if (!Object.hasOwn(replays, id)) throw new Error('Archived market not found.');
  const previous = saved.get(id);
  if (previous) return previous;
  const result = fetchArchive(replays[id]).catch((error: unknown) => { saved.delete(id); throw error; });
  saved.set(id, result);
  return result;
}
