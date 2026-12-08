import { PublicKey, SYSVAR_CLOCK_PUBKEY } from "@solana/web3.js";
import * as p from "./protocol.mjs";

const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const live = (order, now) => order.units > 0n && order.expiry > now;

export function quote(book, now) {
  const sides = [0, 1].map((side) => book.orders.filter((o) => o.side === side && live(o, now))
    .sort((a, b) => compare(b.limit, a.limit) || compare(a.sequence, b.sequence)));
  const [first, second] = sides;
  if (!first.length || !second.length) return null;
  const alternative = (orders, owner) => orders.find((order) => !order.owner.equals(owner));
  const rank = ([a, b]) => {
    const later = a.sequence > b.sequence ? a.sequence : b.sequence;
    return [a.limit + b.limit, later, a.sequence + b.sequence - later];
  };
  const compatible = first[0].owner.equals(second[0].owner)
    ? [[first[0], alternative(second, first[0].owner)], [alternative(first, second[0].owner), second[0]]]
      .filter((pair) => pair.every(Boolean)).sort((a, b) => {
        const x = rank(a);
        const y = rank(b);
        return compare(y[0], x[0]) || compare(x[1], y[1]) || compare(x[2], y[2]);
      })[0]
    : [first[0], second[0]];
  if (!compatible) return null;
  const [a, b] = compatible;
  const total = a.limit + b.limit;
  const units = a.units < b.units ? a.units : b.units;
  const surplus = total - 60n * p.MICRO_USDC;
  const refunds = surplus < 0n ? null : [surplus / 2n, surplus - surplus / 2n];
  return {
    pair: compatible, total, units,
    refunds: refunds?.map((refund) => refund * units),
    deposits: refunds && compatible.map((order, i) => (order.limit - refunds[i]) * units),
  };
}

function requireOwner(info, owner, tag) {
  if (!info?.owner.equals(owner) || info.data.subarray(0, 8).toString() !== tag) {
    throw new Error("Chain account does not match the pinned series");
  }
  return info.data;
}

export async function marketSnapshot(connection, config, owner, before) {
  const accounts = Object.fromEntries(["market", "series", "event", "history", "eventProgram", "markProgram", "mint", "vault"]
    .map((name) => [name, new PublicKey(config.accounts[name])]));
  const { series, market, event, history, eventProgram, markProgram, mint, vault } = accounts;
  const ata = owner && p.tokenAccount(mint, owner);
  const [seriesInfo, eventInfo, historyInfo, clock, ownerInfo, tokenInfo] =
    await connection.getMultipleAccountsInfo([series, event, history, SYSVAR_CLOCK_PUBKEY, ...(owner ? [owner, ata] : [])]);
  const book = p.decodeSeries(requireOwner(seriesInfo, market, "EVSER001"));
  for (const name of ["event", "history", "eventProgram", "markProgram", "mint", "vault"]) {
    if (!book[name].equals(accounts[name])) throw new Error("Pinned source changed");
  }
  const decision = requireOwner(eventInfo, eventProgram, "FEDCUT01");
  const tape = requireOwner(historyInfo, markProgram, "BTCMARK1");
  if (decision.readBigInt64LE(40) !== book.announcement || tape.readBigInt64LE(8) !== book.announcement) {
    throw new Error("Source timestamps do not match this series");
  }
  const now = clock.data.readBigInt64LE(32);
  const outcome = ["Open", "Cut", "No Cut", "Void"][decision[48]];
  const finalized = decision.readBigInt64LE(49);
  const marks = Array.from({ length: tape.readUInt32LE(16) }, (_, index) => ({
    index, timestamp: tape.readBigInt64LE(20 + 16 * index), price: tape.readBigUInt64LE(28 + 16 * index),
  })).filter((mark) => mark.timestamp <= now);
  const selected = p.offsets.map((offset) => {
    const anchor = book.announcement + BigInt(offset);
    const index = marks.findIndex((mark) => mark.timestamp >= anchor);
    const mark = marks[index];
    return index > 0 && mark.timestamp <= anchor + 15n && mark.timestamp <= book.markDeadline ? mark.index : null;
  });
  const eventReady = ["Cut", "No Cut"].includes(outcome) && finalized >= book.announcement
    && finalized <= now && finalized <= book.eventDeadline;
  const explicitVoid = outcome === "Void" && finalized >= book.announcement && finalized <= now;
  const marksReady = selected.every((index) => index !== null);
  const missing = (!eventReady && now > book.eventDeadline) || (!marksReady && now > book.markDeadline);
  const until = before == null || before > book.nextFill ? book.nextFill : before;
  const start = until > 24n ? until - 24n : 0n;
  const fillKeys = [];
  for (let number = until; number > start; number--) fillKeys.push(p.pda(market, "fill", series.toBuffer(), p.unsigned(number - 1n)));
  const fills = fillKeys.length ? (await connection.getMultipleAccountsInfo(fillKeys)).map((info, index) => {
    const fill = p.decodeFill(requireOwner(info, market, "EVFILL01"));
    if (!fill.series.equals(series)) throw new Error("Invalid fill");
    return { ...fill, address: fillKeys[index] };
  }) : [];
  return {
    accounts, book, now, outcome, marks, selected, eventReady, marksReady, missing,
    canSettle: explicitVoid || missing || (eventReady && marksReady),
    open: now < book.cutoff && outcome === "Open", match: quote(book, now), fills,
    before: start > 0n ? start : null,
    balance: owner ? { sol: ownerInfo?.lamports ?? 0, collateral: tokenInfo ? p.readTokenAmount(tokenInfo, mint) : 0n } : null,
  };
}
