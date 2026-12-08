import { randomBytes } from "node:crypto";
import { readFile, rename, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { PublicKey } from "@solana/web3.js";
import * as p from "./protocol.mjs";
import { readKey, send } from "./transactions.mjs";

const scenarios = new Set(["cut", "hold", "missing", "void"]);
const actions = new Set(["place", "cancel", "cross", "finalize", "settle"]);

function lossLimit(value) {
  if (typeof value !== "string" || !/^\d{1,2}(\.\d{1,6})?$/.test(value)) {
    throw new Error("Enter a loss limit from 0 to 60, with up to six decimal places.");
  }
  const [whole, decimal = ""] = value.split(".");
  const limit = BigInt(whole) * p.MICRO_USDC + BigInt(decimal.padEnd(6, "0"));
  if (limit > 60n * p.MICRO_USDC) throw new Error("The maximum is 60 test USDC per unit.");
  return limit;
}

function quantity(value) {
  if (typeof value !== "string" || !/^[1-9]\d{0,8}$/.test(value)) {
    throw new Error("Enter a positive whole number of units.");
  }
  return BigInt(value);
}

function requestedOrder(book, owner, nonce) {
  return book.orders.find((order) => order.owner.equals(owner.publicKey) && String(order.nonce) === nonce);
}

export async function trade(connection, directory, network, request) {
  const { action, outcome } = request;
  if (!actions.has(action) || !scenarios.has(outcome)) throw new Error("Choose a demo action and scenario.");
  if (["place", "cancel"].includes(action) && !["first", "second"].includes(request.trader)) {
    throw new Error("Choose one of the two test traders.");
  }
  const path = resolve(directory, `${network}-${outcome}-up.json`);
  const state = JSON.parse(await readFile(path, "utf8"));
  const a = Object.fromEntries(Object.entries(state.accounts)
    .map(([name, address]) => [name, new PublicKey(address)]));
  const [payer, first, second] = await Promise.all(
    ["payer", "first", "second"].map((name) => readKey(directory, name)),
  );
  if (state.network !== network || state.outcome !== outcome
      || state.traders?.first !== first.publicKey.toBase58()
      || state.traders?.second !== second.publicKey.toBase58()) {
    throw new Error("This replay is read-only for the configured test signers.");
  }
  const key = request.trader === "second" ? second : first;
  const wallet = key === second ? a.secondWallet : a.firstWallet;
  const seriesAccount = await connection.getAccountInfo(a.series);
  if (!seriesAccount?.owner.equals(a.market)) throw new Error("The series account is unavailable.");
  const book = p.decodeSeries(seriesAccount.data);
  if (["event", "eventProgram", "history", "markProgram", "mint", "vault"]
    .some((name) => !book[name].equals(a[name]))) {
    throw new Error("The test metadata does not match the pinned series.");
  }
  let signature;

  switch (action) {
    case "place": {
      if (!["0", "1"].includes(request.side)) throw new Error("Choose one of the two reaction views.");
      const nonce = randomBytes(8).readBigUInt64LE();
      signature = await send(connection, payer, [p.place(
        a, key.publicKey, wallet, Number(request.side), quantity(request.units),
        lossLimit(request.limit), state.announcement, nonce,
      )], [key]);
      state.signatures[request.trader === "second" ? "secondOrder" : "firstOrder"] = signature;
      break;
    }
    case "cancel": {
      const order = requestedOrder(book, key, request.nonce);
      if (!order) throw new Error("This order is no longer open.");
      signature = await send(connection, payer,
        [p.release(a, key.publicKey, key.publicKey, wallet, order.nonce)], [key]);
      state.signatures.release = signature;
      break;
    }
    case "cross": {
      const up = book.orders.find((order) => order.side === 0 && String(order.sequence) === request.first);
      const down = book.orders.find((order) => order.side === 1 && String(order.sequence) === request.second);
      if (!up || !down) throw new Error("Select one open order on each side.");
      const walletFor = (owner) => {
        if (owner.equals(first.publicKey)) return a.firstWallet;
        if (owner.equals(second.publicKey)) return a.secondWallet;
        throw new Error("Choose orders from the two funded test wallets.");
      };
      const ordered = { ...a, firstWallet: walletFor(up.owner), secondWallet: walletFor(down.owner) };
      signature = await send(connection, payer, [p.cross(
        ordered, payer.publicKey, up.sequence, down.sequence, book.nextFill,
      )]);
      state.accounts.fill = p.pda(a.market, "fill", a.series.toBuffer(), p.unsigned(book.nextFill)).toString();
      state.accounts.focusFirstWallet = ordered.firstWallet.toString();
      state.accounts.focusSecondWallet = ordered.secondWallet.toString();
      state.signatures.cross = signature;
      delete state.signatures.settle;
      break;
    }
    case "finalize": {
      if (outcome === "missing") throw new Error("This replay keeps the external test event open.");
      signature = await send(connection, payer,
        [p.finalize(a.eventProgram, payer.publicKey, a.event, outcome)]);
      state.signatures.finalizeEvent = signature;
      break;
    }
    case "settle": {
      const ordered = {
        ...a,
        firstWallet: a.focusFirstWallet ?? a.firstWallet,
        secondWallet: a.focusSecondWallet ?? a.secondWallet,
      };
      signature = await send(connection, payer, [p.settle(ordered, a.fill)]);
      state.signatures.settle = signature;
      break;
    }
  }

  state.interactive = true;
  await writeFile(`${path}.tmp`, JSON.stringify(state, null, 2), { mode: 0o600 });
  await rename(`${path}.tmp`, path);
  return { signature };
}
