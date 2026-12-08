import { randomUUID, verify, createPublicKey } from "node:crypto";
import { readFile, writeFile, rename } from "node:fs/promises";
import { resolve } from "node:path";
import { Keypair, PublicKey, SystemProgram, SYSVAR_CLOCK_PUBKEY } from "@solana/web3.js";
import * as p from "./protocol.mjs";
import { readKey, send } from "./transactions.mjs";

const defaults = {
  market: "HEm9WA9cVtc2UMwxXGQJEmqVByyAuZZctpMnhH8fgqva",
  eventProgram: "CUPoiDhuffFBxA4vWyJWvJQKvCRvkdhUGgfk3bM1bcMx",
  markProgram: "GgrQAQcVPSTqEYdv1fZ5Yr4bwfyZisVUpySieo9HTcbS",
};
const SPKI = Buffer.from("302a300506032b6570032100", "hex");
const MAX_ADMIN_LEAD_SECONDS = 14 * 24 * 60 * 60;

export class PublicError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export async function practice(connection, directory, enable, { storage, issuer, references = {} } = {}) {
  const path = resolve(directory, "site-rounds.json");
  let rounds = [];
  try { rounds = storage ? await storage.read() : JSON.parse(await readFile(path, "utf8")); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  const payer = enable && (issuer ?? await readKey(directory, "payer"));
  const payerAddress = payer ? payer.publicKey.toBase58() : null;
  const canPublish = (round) => Boolean(payerAddress && round.funded
    && (round.issuer === payerAddress || (!storage && !round.issuer)));
  const challenges = new Map();
  const claims = new Set();
  let busy = false;
  let revision = 0;
  let lastRead = 0;
  const refresh = async () => {
    if (!storage || busy || Date.now() - lastRead < 1000) return;
    const reading = revision;
    const persisted = await storage.read({ trackVersion: false });
    if (!busy && reading === revision) {
      rounds = persisted;
      lastRead = Date.now();
    }
  };
  const save = async () => {
    if (storage) {
      await storage.write(rounds);
      return;
    }
    await writeFile(`${path}.tmp`, JSON.stringify(rounds, null, 2), { mode: 0o600 });
    await rename(`${path}.tmp`, path);
  };
  const clock = async () =>
    Number((await connection.getAccountInfo(SYSVAR_CLOCK_PUBKEY)).data.readBigInt64LE(32));
  const exclusive = async (action) => {
    if (!payer) throw new PublicError("Devnet funding is offline", 503);
    if (busy) throw new PublicError("A Devnet transaction is confirming. Try again shortly.");
    busy = true;
    revision++;
    let release;
    try {
      if (storage) {
        release = await storage.acquire();
        if (!release) throw new PublicError("Another Devnet transaction is confirming. Try again shortly.");
        rounds = await storage.read();
      }
      return await action();
    } finally {
      if (release) await release().catch(() => console.error("Could not release the hosted issuer lease"));
      busy = false;
    }
  };
  const account = async (programId, key, space) => SystemProgram.createAccount({
    fromPubkey: payer.publicKey, newAccountPubkey: key.publicKey,
    lamports: await connection.getMinimumBalanceForRentExemption(space), space, programId,
  });
  if (payer) setInterval(async () => {
    if (busy) return;
    const approximate = Date.now() / 1000;
    const isDue = (round) => canPublish(round) && round.outcome !== "missing" && !round.sourceTx
      && approximate >= round.announcement - 10 && approximate <= round.eventDeadline + 30;
    try {
      await refresh();
      if (!rounds.some(isDue)) return;
      await exclusive(async () => {
        const now = await clock();
        for (const round of rounds.filter(isDue)) {
          if (now < round.announcement || now > round.eventDeadline) continue;
          const { eventProgram, event } = round.accounts;
          const eventId = new PublicKey(event);
          const info = await connection.getAccountInfo(eventId);
          const present = info?.data[48];
          if (present) {
            round.sourceTx = "finalized";
          } else {
            round.sourceTx = await send(connection, payer, [
              p.finalize(new PublicKey(eventProgram), payer.publicKey, eventId, round.outcome),
            ]);
          }
          await save();
        }
      });
    } catch (error) {
      console.error("Practice publisher will retry:", error.message.split("\n")[0]);
    }
  }, 5_000).unref();

  return {
    enabled: Boolean(payer),
    canPublish,
    refresh,
    rounds: () => rounds,
    generate: ({ outcome, move, leadSeconds, referenceId }) => exclusive(async () => {
      const record = typeof referenceId === "string" && Object.hasOwn(references, referenceId) ? references[referenceId] : null;
      if (referenceId !== undefined && !record) throw new PublicError("Choose a published historical event");
      if (!record && (!["cut", "hold", "void", "missing"].includes(outcome) || !["up", "down", "flat"].includes(move))) {
        throw new PublicError("Choose an event outcome and BTC tape");
      }
      const settlementOutcome = record?.outcome ?? outcome;
      const now = await clock();
      if (rounds.some((round) => canPublish(round) && now < round.announcement
        && (record ? round.referenceId === referenceId : !round.referenceId && round.outcome === outcome && round.move === move))) {
        throw new PublicError("This market is already accepting orders");
      }
      if (await connection.getBalance(payer.publicKey) < 20_000_000) {
        throw new PublicError("Market opening is temporarily unavailable", 503);
      }
      const lead = Number(leadSeconds ?? process.env.EVENT_SITE_LEAD_SECONDS ?? 180);
      const maxLead = leadSeconds == null ? 3600 : MAX_ADMIN_LEAD_SECONDS;
      if (!Number.isSafeInteger(lead) || lead < 60 || lead > maxLead) throw new PublicError("Invalid market entry duration");
      const event = Keypair.generate();
      const history = Keypair.generate();
      const mint = Keypair.generate();
      const a = Object.fromEntries(Object.entries(defaults).map(([name, value]) => [name, new PublicKey(value)]));
      Object.assign(a, { event: event.publicKey, history: history.publicKey, mint: mint.publicKey });
      a.series = p.pda(a.market, "series", a.event.toBuffer(), a.history.toBuffer());
      a.vault = p.tokenAccount(a.mint, a.series);
      await send(connection, payer, [
        await account(p.TOKEN_PROGRAM_ID, mint, p.MINT_SIZE),
        p.testMint(a.mint, payer.publicKey),
        p.createTokenAccount(payer.publicKey, a.vault, a.series, a.mint),
      ], [mint]);
      const announcement = await clock() + lead;
      const eventDeadline = announcement + (settlementOutcome === "missing" ? 20 : 300);
      const markDeadline = announcement + 555;
      const prices = { up: 102_000, down: 98_000, flat: 100_000 };
      const samples = record?.marks ?? [-600, ...p.offsets].map((offset) => [offset, offset < 0 ? 100_000 : prices[move]]);
      const marks = samples.map(([offset, price]) => ({ timestamp: announcement + offset, price }));
      const setupTx = await send(connection, payer, [
        await account(a.eventProgram, event, 57),
        p.initEvent(a.eventProgram, payer.publicKey, a.event, announcement),
        await account(a.markProgram, history, 20 + marks.length * 16),
        p.initHistory(a.markProgram, payer.publicKey, a.history, announcement, marks),
        p.initialize(a, payer.publicKey, announcement, eventDeadline, markDeadline),
      ], [event, history]);
      const round = {
        id: a.series.toBase58(), outcome: settlementOutcome, announcement, eventDeadline, markDeadline,
        ...(record ? { referenceId, reference: record.reference } : { move }),
        accounts: Object.fromEntries(Object.entries(a).map(([name, value]) => [name, value.toBase58()])),
        setupTx, funded: {}, issuer: payerAddress,
      };
      rounds.unshift(round);
      await save();
      return round.id;
    }),
    challenge(round, owner) {
      if (!canPublish(round) || !round.funded) throw new PublicError("This market has no Devnet funding");
      if (Object.hasOwn(round.funded, owner)) throw new PublicError("This wallet already claimed for this market");
      if (challenges.size >= 64) {
        for (const [key, entry] of challenges) if (entry.expires < Date.now()) challenges.delete(key);
        if (challenges.size >= 64) throw new PublicError("Devnet funding is busy", 503);
      }
      const nonce = randomUUID();
      const message = `Eventside Devnet funding\nWallet ${owner}\nMarket ${round.id}\nChallenge ${nonce}\nExpires in 120 seconds. Signing approves only this message.`;
      challenges.set(nonce, { owner, id: round.id, message, expires: Date.now() + 120_000 });
      return { nonce, message };
    },
    fund: (requested, owner, { nonce, signature }) => exclusive(async () => {
      const round = rounds.find(({ id }) => id === requested.id);
      if (!round || !canPublish(round) || !round.funded) throw new PublicError("This market has no Devnet funding");
      const entry = challenges.get(nonce);
      if (!entry || entry.owner !== owner || entry.id !== round.id || entry.expires < Date.now()) {
        throw new PublicError("Funding challenge expired. Request a new one.");
      }
      challenges.delete(nonce);
      const key = new PublicKey(owner);
      const publicKey = createPublicKey({ key: Buffer.concat([SPKI, key.toBuffer()]), format: "der", type: "spki" });
      const signed = Buffer.from(signature ?? "", "base64");
      if (signed.length !== 64 || !verify(null, Buffer.from(entry.message), publicKey, signed)) {
        throw new PublicError("The wallet did not sign this funding request");
      }
      if (Object.hasOwn(round.funded, owner) || claims.has(`${round.id}/${owner}`)
        || Object.keys(round.funded).length >= 4 || await clock() >= round.announcement) {
        throw new PublicError("This wallet cannot claim more Devnet collateral for this market");
      }
      const mint = new PublicKey(round.accounts.mint);
      const ata = p.tokenAccount(mint, key);
      const claimId = `${round.id}/${owner}`;
      claims.add(claimId);
      try {
        if (storage) {
          // Reserve a hosted claim before sending tokens so a restart cannot
          // grant the same test funding twice after an ambiguous RPC response.
          round.funded[owner] = "pending";
          try {
            await save();
          } catch (error) {
            delete round.funded[owner];
            throw error;
          }
        }
        const tx = await send(connection, payer, [
          SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: key, lamports: 3_000_000 }),
          p.createTokenAccount(payer.publicKey, ata, key, mint),
          p.mintTestTokens(mint, ata, payer.publicKey, 75n * p.MICRO_USDC),
        ]);
        round.funded[owner] = tx;
        await save();
        return tx;
      } finally { claims.delete(claimId); }
    }),
  };
}
