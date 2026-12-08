import assert from "node:assert/strict";
import { mkdir, readFile, writeFile, rename } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import {
  ComputeBudgetProgram,
  Keypair,
  PublicKey,
  SystemProgram,
  SYSVAR_CLOCK_PUBKEY,
} from "@solana/web3.js";
import * as p from "./protocol.mjs";
import { connect, readKey, send as submit } from "./transactions.mjs";

const args = process.argv.slice(2);
const command = args[0];
const outcome = args[1] ?? "hold";
const move = args[2] ?? "up";
if (!["prepare", "match", "finish", "status", "all"].includes(command)
    || !["cut", "hold", "void", "missing"].includes(outcome)
    || !["up", "down", "flat"].includes(move)) {
  throw new Error("Usage: npm run demo -- <prepare|match|finish|status|all> <cut|hold|void|missing> <up|down|flat>");
}

const testDir = resolve(process.env.EVENT_DEMO_DIR ?? "../.context/devnet");
const network = process.env.EVENT_DEMO_NETWORK ?? "devnet";
const statePath = resolve(testDir, `${network}-${outcome}-${move}.json`);
const connection = await connect(network);
const json = (value) => JSON.stringify(value, (_, item) => typeof item === "bigint" ? item.toString() : item, 2);
const devnetExplorer = (type, address) => `https://explorer.solana.com/${type}/${address}?cluster=devnet`;
const showTx = (signature) => network === "devnet" ? devnetExplorer("tx", signature) : signature;
const testUsdc = (amount) => BigInt(amount) * p.MICRO_USDC;

const key = (name) => readKey(testDir, name);
const send = (payer, instructions, signers) => submit(connection, payer, instructions, signers);

async function save(state) {
  await mkdir(dirname(statePath), { recursive: true, mode: 0o700 });
  await writeFile(`${statePath}.tmp`, json(state), { mode: 0o600 });
  await rename(`${statePath}.tmp`, statePath);
}

async function clock() {
  const account = await connection.getAccountInfo(SYSVAR_CLOCK_PUBKEY);
  assert(account, "Solana Clock sysvar is missing");
  return Number(account.data.readBigInt64LE(32));
}

async function waitUntil(timestamp) {
  for (;;) {
    const now = await clock();
    if (now >= timestamp) return;
    await pause(Math.min((timestamp - now) * 1_000, 12_000));
  }
}

async function createAccount(payer, program, keypair, space) {
  return SystemProgram.createAccount({
    fromPubkey: payer.publicKey,
    newAccountPubkey: keypair.publicKey,
    lamports: await connection.getMinimumBalanceForRentExemption(space),
    space,
    programId: program,
  });
}

function accounts(state) {
  return Object.fromEntries(Object.entries(state.accounts).map(([name, value]) => [name, new PublicKey(value)]));
}

async function fetchProgramAccount(address, owner) {
  const record = await connection.getAccountInfo(address);
  assert(record?.owner.equals(owner), `Missing or incorrect owner for ${address}`);
  return record.data;
}

async function readFill(a) {
  return p.decodeFill(await fetchProgramAccount(a.fill, a.market));
}

async function balances(a) {
  const records = await connection.getMultipleAccountsInfo([a.firstWallet, a.secondWallet, a.vault]);
  return records.map((record) => p.readTokenAmount(record, a.mint));
}

async function rejected(payer, instruction, code) {
  const budget = ComputeBudgetProgram.setComputeUnitLimit({ units: 150_000 });
  await assert.rejects(() => send(payer, [budget, instruction]), (error) => {
    return String(error).includes(`custom program error: 0x${code.toString(16)}`);
  });
}

async function prepare(payer, first, second) {
  const [market, eventProgram, markProgram] = await Promise.all(["market", "event", "mark"]
    .map(async (name) => (await key(name)).publicKey));
  for (const program of [market, eventProgram, markProgram]) {
    assert((await connection.getAccountInfo(program))?.executable, `Program ${program} is not deployed on ${network}`);
  }
  const event = Keypair.generate();
  const history = Keypair.generate();
  const series = p.pda(market, "series", event.publicKey.toBuffer(), history.publicKey.toBuffer());
  const fill = p.pda(market, "fill", series.toBuffer(), p.unsigned(0));

  // This legacy SPL test mint provides real Token Program transfers on the selected
  // test cluster. It substitutes for obtaining Circle's external Devnet test USDC.
  const mintKey = Keypair.generate();
  const mint = mintKey.publicKey;
  await send(payer, [
    await createAccount(payer, p.TOKEN_PROGRAM_ID, mintKey, p.MINT_SIZE),
    p.testMint(mint, payer.publicKey),
  ], [mintKey]);
  const owners = [first.publicKey, second.publicKey, series];
  const [firstWallet, secondWallet, vault] = owners.map((owner) =>
    p.tokenAccount(mint, owner),
  );
  await send(payer, [
    ...[first.publicKey, second.publicKey].map((owner) => SystemProgram.transfer({
      fromPubkey: payer.publicKey, toPubkey: owner, lamports: 2_000_000,
    })),
    ...[firstWallet, secondWallet, vault].map((account, index) =>
      p.createTokenAccount(payer.publicKey, account, owners[index], mint),
    ),
    p.mintTestTokens(mint, firstWallet, payer.publicKey, testUsdc(75)),
    p.mintTestTokens(mint, secondWallet, payer.publicKey, testUsdc(75)),
  ]);

  const lead = Number(process.env.EVENT_DEMO_LEAD_SECONDS ?? 80);
  assert(Number.isSafeInteger(lead) && lead >= 30, "Use at least 30 seconds for the entry window");
  const announcement = await clock() + lead;
  const eventDeadline = announcement + (outcome === "missing" ? 15 : 360);
  const markDeadline = announcement + 555;
  const post = { up: 102_000, down: 98_000, flat: 100_000 }[move];
  const marks = [-600, ...p.offsets].map((offset) => ({
    timestamp: announcement + offset, price: offset < 0 ? 100_000 : post,
  }));
  const sourceTx = await send(payer, [
    await createAccount(payer, eventProgram, event, 57),
    p.initEvent(eventProgram, payer.publicKey, event.publicKey, announcement),
    await createAccount(payer, markProgram, history, 20 + 16 * marks.length),
    p.initHistory(markProgram, payer.publicKey, history.publicKey, announcement, marks),
  ], [event, history]);

  const a = {
    market, eventProgram, markProgram, event: event.publicKey, history: history.publicKey,
    series, fill, mint, firstWallet, secondWallet, vault,
  };
  const initTx = await send(payer, [p.initialize(a, payer.publicKey, announcement, eventDeadline, markDeadline)]);
  const state = {
    network, outcome, move, announcement, eventDeadline, markDeadline,
    traders: { first: first.publicKey.toString(), second: second.publicKey.toString() },
    accounts: Object.fromEntries(Object.entries(a).map(([name, value]) => [name, value.toBase58()])),
    signatures: { eventSource: sourceTx, markSource: sourceTx, series: initTx },
  };
  await save(state);
  console.log(`Series ${series} opens until ${new Date(announcement * 1_000).toISOString()}`);
  return state;
}

async function match(state, payer, first, second) {
  const a = accounts(state);
  const expiry = state.announcement;
  const signatures = state.signatures;
  signatures.firstOrder = await send(payer,
    [p.place(a, first.publicKey, a.firstWallet, 0, 1, testUsdc(34), expiry, 0)], [first]);
  signatures.lowOrder = await send(payer,
    [p.place(a, second.publicKey, a.secondWallet, 1, 1, testUsdc(25), expiry, 0)], [second]);
  await rejected(payer, p.cross(a, payer.publicKey, 0, 1, 0), 4);
  assert.equal(await connection.getAccountInfo(a.fill), null);
  assert.deepEqual(await balances(a), [testUsdc(41), testUsdc(50), testUsdc(59)]);
  console.log("34 + 25 stays open. The attempted cross created no fill and left balances intact.");

  signatures.release = await send(payer,
    [p.release(a, second.publicKey, second.publicKey, a.secondWallet, 0)], [second]);
  signatures.secondOrder = await send(payer,
    [p.place(a, second.publicKey, a.secondWallet, 1, 1, testUsdc(30), expiry, 1)], [second]);
  signatures.cross = await send(payer, [p.cross(a, payer.publicKey, 0, 2, 0)]);
  assert.deepEqual((await readFill(a)).deposits, [testUsdc(32), testUsdc(28)]);
  assert.deepEqual(await balances(a), [testUsdc(43), testUsdc(47), testUsdc(60)]);
  const series = p.decodeSeries(await fetchProgramAccount(a.series, a.market));
  assert.equal(series.orders.length, 0);
  assert.equal(series.orderReserves, 0n);
  assert.equal(series.fillReserves, testUsdc(60));
  await save(state);
  console.log(`34 + 30 crossed. Both wallets got 2 back. The fill holds 32 and 28. ${showTx(signatures.cross)}`);
}

async function finish(state, payer) {
  const a = accounts(state);
  assert(state.signatures.cross, "Cross the two orders before settlement");
  if (!state.signatures.finalizeEvent && state.outcome !== "missing") {
    await waitUntil(state.announcement);
    state.signatures.finalizeEvent = await send(payer,
      [p.finalize(a.eventProgram, payer.publicKey, a.event, state.outcome)]);
    await save(state);
    console.log(`Event source finalized. ${showTx(state.signatures.finalizeEvent)}`);
  }

  const target = { void: state.announcement, missing: state.eventDeadline + 1 }[state.outcome]
    ?? state.announcement + p.offsets[7];
  if (!state.signatures.settle) {
    console.log(`Solana Clock must reach ${new Date(target * 1_000).toISOString()} for this settlement.`);
    await waitUntil(target);
    state.signatures.settle = await send(payer, [p.settle(a, a.fill)]);
    await save(state);
  }
  const fill = await readFill(a);
  const firstCredit = ["void", "missing"].includes(state.outcome)
    ? 32
    : 30 + ({ cut: 1, hold: -1 }[state.outcome] * { up: 20, flat: 0, down: -20 }[state.move]);
  assert.deepEqual(fill.credits, [testUsdc(firstCredit), testUsdc(60 - firstCredit)]);
  assert.deepEqual(await balances(a), [testUsdc(43 + firstCredit), testUsdc(107 - firstCredit), 0n]);
  await rejected(payer, p.settle(a, a.fill), 5);
  state.verified = true;
  await save(state);
  console.log(`Settled exactly once. ${showTx(state.signatures.settle)}`);
  console.log(json(fill));
}

async function status(state) {
  const a = accounts(state);
  const series = p.decodeSeries(await fetchProgramAccount(a.series, a.market));
  const fill = await connection.getAccountInfo(a.fill) ? await readFill(a) : null;
  console.log(json({
    ...state, series, fill, balances: await balances(a),
    explorer: network === "devnet"
      ? Object.fromEntries(Object.entries(state.accounts).map(([name, address]) => [name, devnetExplorer("address", address)]))
      : undefined,
  }));
}

if (command === "status") {
  await status(JSON.parse(await readFile(statePath, "utf8")));
} else {
  const [payer, first, second] = await Promise.all(["payer", "first", "second"].map(key));
  if (command === "prepare" || command === "all") {
    const state = await prepare(payer, first, second);
    if (command === "all") {
      await match(state, payer, first, second);
      await finish(state, payer);
    }
  } else {
    const state = JSON.parse(await readFile(statePath, "utf8"));
    if (command === "match") await match(state, payer, first, second);
    if (command === "finish") await finish(state, payer);
  }
}
