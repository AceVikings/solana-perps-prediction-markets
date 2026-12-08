import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as pause } from "node:timers/promises";
import { ComputeBudgetProgram, Keypair, PublicKey, Transaction } from "@solana/web3.js";
import { marketSnapshot } from "../demo/market.mjs";
import { practice, PublicError } from "../demo/practice.mjs";
import { settlementSignature } from "../demo/receipts.mjs";
import * as p from "../demo/protocol.mjs";
import { connect } from "../demo/transactions.mjs";
import { stateStore } from "./state.mjs";

const port = Number(process.env.PORT ?? 4190);
const host = process.env.HOST ?? "127.0.0.1";
const localOrigin = `http://127.0.0.1:${port}`;
const local = host === "127.0.0.1";
const enabled = process.env.EVENT_SITE_OPERATOR === "1";
const adminToken = process.env.COUNTERTAPE_ADMIN_TOKEN;
const secret = process.env.EVENT_SITE_PAYER_SECRET;
const bucket = process.env.COUNTERTAPE_STATE_BUCKET;
if (!local && enabled && (!adminToken || adminToken.length < 32 || !secret || !bucket)) {
  throw new Error("A hosted practice issuer requires an admin token, Devnet issuer secret, and durable S3 state");
}
const storage = bucket && stateStore(bucket, process.env.COUNTERTAPE_STATE_KEY ?? "countertape/site-rounds.json");
const connection = await connect("devnet");
const directory = process.env.EVENT_DEMO_DIR ? resolve(process.env.EVENT_DEMO_DIR)
  : fileURLToPath(new URL("../.context/devnet/", import.meta.url));
const references = JSON.parse(await readFile(new URL("./reference-markets.json", import.meta.url), "utf8"));
function issuerKey(value) {
  try {
    if (/^[a-f0-9]{64}$/.test(value)) return Keypair.fromSeed(Buffer.from(value, "hex"));
    return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(value)));
  } catch {
    throw new Error("Invalid hosted practice issuer configuration");
  }
}
const issuer = await practice(connection, directory, enabled, {
  storage,
  references,
  issuer: enabled && secret ? issuerKey(secret) : undefined,
});
const archived = Object.entries(JSON.parse(await readFile(new URL("../demo/devnet-replays.json", import.meta.url), "utf8")))
  .map(([id, item]) => ({ ...item, id }));
const archivedNames = {
  cut: "Fed cuts · BTC +2%", hold: "Fed holds · BTC +2%", flat: "Fed holds · BTC flat",
  down: "Fed cuts · BTC −2%", missing: "Missing proof", void: "Source void",
};
const origins = new Set([...(local ? [localOrigin, "http://localhost:5173", "http://127.0.0.1:5173"] : []),
  ...(process.env.COUNTERTAPE_ORIGINS ?? "").split(",").map((origin) => origin.trim()).filter(Boolean)]);
for (const origin of origins) {
  const url = new URL(origin);
  if (url.origin !== origin || (!local && url.protocol !== "https:")) {
    throw new Error("COUNTERTAPE_ORIGINS must contain exact HTTPS origins for a hosted backend");
  }
}
const drafts = new Map();
const pending = new Map();
const json = (data) => JSON.stringify(data, (_, value) => typeof value === "bigint" ? String(value) : value);
const findRound = (id) => issuer.rounds().find((round) => round.id === id);
const find = (id) => findRound(id) ?? archived.find((round) => round.id === id);
const little = (value) => {
  if (typeof value !== "string" || !/^\d{1,20}$/.test(value) || BigInt(value) > 18_446_744_073_709_551_615n) {
    throw new PublicError("Amount exceeds the supported range");
  }
  return BigInt(value);
};

function canAdmin(request) {
  if (local && !adminToken) return true;
  if (!adminToken) return false;
  const supplied = Buffer.from(request.headers.authorization ?? "");
  const expected = Buffer.from(`Bearer ${adminToken}`);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

async function instructions(round, owner, body) {
  const current = await marketSnapshot(connection, round, owner, body.before ? little(body.before) : null);
  const { accounts: a, book, balance, now, match } = current;
  const wallet = p.tokenAccount(a.mint, owner);
  const create = (recipient) => p.createTokenAccount(owner, p.tokenAccount(a.mint, recipient), recipient, a.mint);
  if (body.action === "place") {
    if (!current.open) throw new PublicError("Order entry has closed");
    const units = little(body.units);
    const limit = little(body.limit);
    const expiry = little(body.expiry);
    if (![0, 1].includes(body.side) || !units || limit > 60n * p.MICRO_USDC
      || expiry <= now || expiry > book.cutoff) throw new PublicError("Review your direction, size, loss limit and expiry");
    if (units * limit > balance.collateral) throw new PublicError("Your available Devnet collateral is below this reserve");
    return [create(owner), p.place(a, owner, wallet, body.side, units, limit, expiry, randomBytes(8).readBigUInt64LE())];
  }
  if (body.action === "release") {
    const wanted = little(body.sequence);
    const order = book.orders.find((item) => item.sequence === wanted);
    if (!order || (!order.owner.equals(owner) && order.expiry > now)) throw new PublicError("This order cannot be released");
    return [create(order.owner), p.release(a, owner, order.owner, p.tokenAccount(a.mint, order.owner), order.nonce)];
  }
  if (body.action === "cross") {
    if (!current.open || !match?.deposits) throw new PublicError("The current best orders do not cross");
    const [first, second] = match.pair;
    if (String(first.sequence) !== body.first || String(second.sequence) !== body.second
      || String(match.units) !== body.overlap) throw new PublicError("The book changed. Review the refreshed match quote.");
    return [
      create(first.owner), create(second.owner),
      p.cross({ ...a, firstWallet: p.tokenAccount(a.mint, first.owner), secondWallet: p.tokenAccount(a.mint, second.owner) },
        owner, first.sequence, second.sequence, book.nextFill),
    ];
  }
  if (body.action === "settle") {
    if (!current.canSettle) throw new PublicError("Required source evidence is still pending");
    const number = little(body.number);
    if (number >= book.nextFill) throw new PublicError("Fill not found");
    const fillKey = p.pda(a.market, "fill", a.series.toBuffer(), p.unsigned(number));
    const record = await connection.getAccountInfo(fillKey);
    if (!record?.owner.equals(a.market)) throw new PublicError("Fill account unavailable");
    const fill = p.decodeFill(record.data);
    if (!fill.series.equals(a.series) || fill.settlement !== "Pending") throw new PublicError("This fill already settled");
    return [
      create(fill.first), create(fill.second),
      p.settle({ ...a, firstWallet: p.tokenAccount(a.mint, fill.first), secondWallet: p.tokenAccount(a.mint, fill.second) }, fillKey),
    ];
  }
  throw new PublicError("Unknown trade action");
}

async function prepare(round, owner, body) {
  await assertWalletAvailable(owner.toBase58());
  for (const [id, entry] of drafts) if (entry.expires < Date.now() && !entry.running) drafts.delete(id);
  if (drafts.size >= 100) throw new PublicError("The signing queue is busy");
  const actions = await instructions(round, owner, body);
  const block = await connection.getLatestBlockhash();
  const transaction = new Transaction({ feePayer: owner, ...block }).add(
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 10_000 }), ...actions,
  );
  const id = randomUUID();
  drafts.set(id, { owner: owner.toBase58(), message: transaction.serializeMessage(), block, expires: Date.now() + 105_000 });
  return { id, transaction: transaction.serialize({ requireAllSignatures: false }).toString("base64") };
}

async function broadcast(entry, bytes) {
  const signature = await connection.sendRawTransaction(bytes, { preflightCommitment: "confirmed", maxRetries: 4 });
  entry.signature = signature;
  for (let attempt = 0; attempt < 65; attempt++) {
    const status = (await connection.getSignatureStatuses([signature])).value[0];
    if (status?.err) throw new PublicError(`Devnet rejected transaction ${signature}`);
    if (["confirmed", "finalized"].includes(status?.confirmationStatus)) return { signature, confirmed: true };
    if (attempt % 7 === 6) {
      if (await connection.getBlockHeight() > entry.block.lastValidBlockHeight) break;
      await connection.sendRawTransaction(bytes, { skipPreflight: true, maxRetries: 0 }).catch(() => {});
    }
    await pause(800);
  }
  const latest = (await connection.getSignatureStatuses([signature], { searchTransactionHistory: true })).value[0];
  if (latest?.err) throw new PublicError(`Devnet rejected transaction ${signature}`);
  return { signature, confirmed: ["confirmed", "finalized"].includes(latest?.confirmationStatus) };
}

async function assertWalletAvailable(owner) {
  const previous = pending.get(owner);
  if (!previous) return;
  if (previous.running) throw new PublicError("A transaction from this wallet is confirming");
  if (previous.signature) {
    const result = (await connection.getSignatureStatuses([previous.signature], { searchTransactionHistory: true })).value[0];
    if (!result?.err && !["confirmed", "finalized"].includes(result?.confirmationStatus)) {
      if (result || await connection.getBlockHeight() <= previous.block.lastValidBlockHeight) {
        throw new PublicError(`An earlier transaction is pending. Check ${previous.signature} before signing again.`);
      }
    }
  }
  if (pending.get(owner) === previous) pending.delete(owner);
}

async function submit({ id, transaction }) {
  const entry = drafts.get(id);
  if (!entry || entry.expires < Date.now()) throw new PublicError("The wallet request expired. Review and sign again.");
  let bytes;
  let signed;
  try {
    bytes = Buffer.from(transaction ?? "", "base64");
    signed = Transaction.from(bytes);
  } catch {
    throw new PublicError("The signed transaction could not be read. Review and sign again.");
  }
  if (!signed.serializeMessage().equals(entry.message) || !signed.verifySignatures()) {
    throw new PublicError("The signed transaction does not match the reviewed trade");
  }
  if (entry.result) return entry.result;
  if (!entry.running) {
    await assertWalletAvailable(entry.owner);
    if (entry.running) return entry.running;
    if (pending.has(entry.owner)) throw new PublicError("Another transaction from this wallet is confirming");
    pending.set(entry.owner, entry);
    entry.running = broadcast(entry, bytes).then((result) => (entry.result = result)).finally(() => {
      entry.running = null;
      if (entry.result?.confirmed || !entry.signature) pending.delete(entry.owner);
    });
  }
  return entry.running;
}

async function bodyOf(request) {
  let text = "";
  for await (const chunk of request) {
    text += chunk.toString();
    if (text.length > 4200) throw new PublicError("Request is too large");
  }
  try {
    const value = JSON.parse(text);
    if (value && typeof value === "object" && !Array.isArray(value)) return value;
  } catch {
    // The response below describes an invalid body without exposing its content.
  }
  throw new PublicError("The request must contain a JSON object");
}

function respond(response, data, status = 200) {
  response.writeHead(status, { "Content-Type": "application/json" }).end(json(data));
}

createServer(async (request, response) => {
  const url = new URL(request.url, localOrigin);
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Vary", "Origin");
  const origin = request.headers.origin;
  const allowed = origins.has(origin);
  if (allowed) response.setHeader("Access-Control-Allow-Origin", origin);
  if (request.method === "OPTIONS") {
    if (!allowed) return respond(response, { error: "Origin rejected" }, 403);
    response.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
    response.setHeader("Access-Control-Max-Age", "600");
    response.writeHead(204).end();
    return;
  }
  if (origin && !allowed) return respond(response, { error: "Origin rejected" }, 403);
  if (request.method === "GET" && url.pathname === "/healthz") {
    return respond(response, { status: "ok", cluster: "devnet" });
  }
  try {
    await issuer.refresh();
    if (request.method === "POST") {
      if (!allowed || request.headers["content-type"]?.split(";", 1)[0] !== "application/json") return respond(response, { error: "Origin rejected" }, 403);
      const body = await bodyOf(request);
      if (url.pathname === "/api/round") {
        if (!canAdmin(request)) return respond(response, { error: "Opening a market requires operator authorization" }, 403);
        return respond(response, { id: await issuer.generate(body) });
      }
      if (url.pathname === "/api/submit") return respond(response, await submit(body));
      const round = findRound(body.market);
      if (!round) throw new PublicError("Choose an active or previously traded Devnet market");
      let owner;
      try {
        owner = new PublicKey(body.wallet);
      } catch {
        return respond(response, { error: "Invalid wallet address" }, 400);
      }
      if (url.pathname === "/api/challenge") return respond(response, issuer.challenge(round, owner.toBase58()));
      if (url.pathname === "/api/fund") return respond(response, { signature: await issuer.fund(round, owner.toBase58(), body) });
      if (url.pathname === "/api/draft") return respond(response, await prepare(round, owner, body));
      return respond(response, { error: "Route not found" }, 404);
    }
    if (request.method !== "GET") return respond(response, { error: "Method not allowed" }, 405);
    if (url.pathname === "/api/markets") return respond(response, {
      operator: local && !adminToken && issuer.enabled,
      testFunding: issuer.enabled,
      markets: [...issuer.rounds().map(({ id, announcement, reference }) => ({ id, announcement, reference })),
        ...archived.map(({ id }) => ({ id, title: archivedNames[id], archived: true }))],
    });
    if (url.pathname === "/api/market") {
      const config = find(url.searchParams.get("id"));
      if (!config) return respond(response, { error: "Market not found" }, 404);
      const pubkey = url.searchParams.get("wallet");
      const before = url.searchParams.get("before");
      let owner;
      let cursor;
      try {
        owner = pubkey ? new PublicKey(pubkey) : null;
        cursor = before == null ? null : little(before);
      } catch {
        return respond(response, { error: "Invalid wallet address or fills cursor" }, 400);
      }
      const view = await marketSnapshot(connection, config, owner, cursor);
      return respond(response, { ...view, reference: config.reference, archived: !config.funded, testFunding: issuer.canPublish(config),
        claimed: owner && Boolean(config.funded?.[owner.toBase58()]), signatures: config.signatures });
    }
    if (url.pathname === "/api/settlement") {
      const config = find(url.searchParams.get("id"));
      if (!config) return respond(response, { error: "Market not found" }, 404);
      const market = new PublicKey(config.accounts.market);
      const series = new PublicKey(config.accounts.series);
      let number;
      try {
        number = little(url.searchParams.get("number"));
      } catch {
        return respond(response, { error: "Invalid fill number" }, 400);
      }
      const fillAddress = p.pda(market, "fill", series.toBuffer(), p.unsigned(number));
      const info = await connection.getAccountInfo(fillAddress);
      if (!info?.owner.equals(market)) return respond(response, { error: "Fill not found" }, 404);
      const fill = p.decodeFill(info.data);
      const signature = fill.series.equals(series) && fill.settlement !== "Pending"
        ? await settlementSignature(connection, market, fillAddress) : null;
      return respond(response, { signature });
    }
    return respond(response, { error: "Route not found" }, 404);
  } catch (error) {
    if (error instanceof PublicError) return respond(response, { error: error.message }, error.status);
    if (request.method === "GET") return respond(response, { error: "Could not read Devnet. Retry shortly." }, 503);
    return respond(response, { error: "Could not complete the Devnet request. Retry shortly." }, 503);
  }
}).listen(port, host, () => console.log(`Countertape API · ${host}:${port}`));
