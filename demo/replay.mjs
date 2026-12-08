import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { PublicKey, SYSVAR_CLOCK_PUBKEY } from "@solana/web3.js";
import { decodeFill, decodeSeries } from "./protocol.mjs";
import { trade } from "./trader.mjs";
import { connect } from "./transactions.mjs";

const network = process.env.EVENT_DEMO_NETWORK ?? "devnet";
if (!["devnet", "local"].includes(network)) throw new Error("Choose devnet or local");
const connection = await connect(network);
const dataDirectory = resolve(process.env.EVENT_DEMO_DIR ?? "../.context/devnet");
const port = Number(process.env.EVENT_DEMO_PORT ?? 4173);
const origin = `http://127.0.0.1:${port}`;
const canTrade = process.env.EVENT_DEMO_WRITE === "1";
const cases = [
  { id: "cut", outcome: "cut", move: "up" },
  { id: "hold", outcome: "hold", move: "up" },
  { id: "missing", outcome: "missing", move: "up" },
  { id: "void", outcome: "void", move: "up" },
  { id: "flat", outcome: "hold", move: "flat" },
  { id: "down", outcome: "cut", move: "down" },
];
const files = {
  "/": ["index.html", "text/html"],
  "/style.css": ["style.css", "text/css"],
  "/view.js": ["view.js", "text/javascript"],
};
const serialize = (value) => JSON.stringify(
  value, (_, item) => typeof item === "bigint" ? item.toString() : item,
);
let signing = false;

async function replay({ id, outcome, move }) {
  let state;
  let localState = true;
  try {
    state = JSON.parse(await readFile(resolve(dataDirectory, `${network}-${outcome}-${move}.json`), "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    localState = false;
    if (network !== "devnet") return { id };
    try {
      const archive = JSON.parse(await readFile(new URL("./devnet-replays.json", import.meta.url), "utf8"));
      state = archive[id];
    } catch (archiveError) {
      if (archiveError.code !== "ENOENT") throw archiveError;
    }
    if (!state) return { id };
  }
  const { series, fill, history, event, market, markProgram, eventProgram } = state.accounts;
  const records = await connection.getMultipleAccountsInfo(
    [series, fill, history, event, SYSVAR_CLOCK_PUBKEY].map((address) => new PublicKey(address)),
  );
  const [seriesAccount, fillAccount, marksAccount, eventAccount, clock] = records;
  if (
    seriesAccount?.owner.toString() !== market
    || (fillAccount && fillAccount.owner.toString() !== market)
    || marksAccount?.owner.toString() !== markProgram
    || eventAccount?.owner.toString() !== eventProgram
  ) {
    throw new Error("One replay account is missing or has the wrong owner");
  }
  if (marksAccount.data.subarray(0, 8).toString() !== "BTCMARK1"
      || eventAccount.data.subarray(0, 8).toString() !== "FEDCUT01") {
    throw new Error("Replay inputs have an unexpected account layout");
  }
  const book = decodeSeries(seriesAccount.data);
  const receipt = fillAccount ? decodeFill(fillAccount.data) : null;
  for (const key of ["event", "eventProgram", "history", "markProgram", "mint", "vault"]) {
    if (book[key].toBase58() !== state.accounts[key]) throw new Error("Replay sources differ from the pinned series");
  }
  if (receipt && receipt.series.toBase58() !== series) {
    throw new Error("Replay fill belongs to a different series");
  }
  if (book.announcement !== marksAccount.data.readBigInt64LE(8)
      || book.announcement !== eventAccount.data.readBigInt64LE(40)) {
    throw new Error("Replay source timestamps differ from the pinned series");
  }
  const announcement = Number(book.announcement);
  const tape = Array.from({ length: marksAccount.data.readUInt32LE(16) }, (_, index) => ({
    time: Number(marksAccount.data.readBigInt64LE(20 + index * 16)) - announcement,
    price: Number(marksAccount.data.readBigUInt64LE(28 + index * 16)),
  }));

  return {
    id,
    canTrade: move === "up" && localState && canTrade && Boolean(state.traders),
    interactive: state.interactive ?? false,
    traders: state.traders,
    now: Number(clock.data.readBigInt64LE(32)),
    announcement,
    cutoff: Number(book.cutoff),
    eventOutcome: ["Open", "Cut", "No Cut", "Void"][eventAccount.data[48]],
    series: book,
    fill: receipt,
    tape,
    addresses: { series, fill, event, history, mint: state.accounts.mint },
    signatures: state.signatures,
  };
}

async function signedAction(request, response) {
  const validOrigin = request.headers.origin === origin && `http://${request.headers.host}` === origin;
  if (!canTrade || !validOrigin || request.headers["content-type"] !== "application/json") {
    response.writeHead(403).end();
    return;
  }
  if (signing) {
    response.writeHead(409).end("A test transaction is still confirming.");
    return;
  }
  signing = true;
  try {
    let body = "";
    for await (const chunk of request) {
      body += chunk.toString();
      if (body.length > 2_000) throw new Error("The request is too large.");
    }
    const result = await trade(connection, dataDirectory, network, JSON.parse(body));
    response.writeHead(200, { "Content-Type": "application/json" }).end(serialize(result));
  } catch (error) {
    const detail = String(error.message).split("\n", 1)[0];
    const code = /custom program error: 0x(\d+)/.exec(detail)?.[1];
    const text = ({
      1: "The event entry window is closed.",
      2: "The on-chain book is full.",
      3: "The live book changed. Refresh the orders and try again.",
      4: "The best eligible orders do not cross.",
      5: "This fill already settled.",
      6: "The required event and BTC mark proofs are still pending.",
    })[code] ?? detail;
    response.writeHead(400, { "Content-Type": "text/plain" }).end(text);
  } finally {
    signing = false;
  }
}

const server = createServer(async (request, response) => {
  const pathname = new URL(request.url, origin).pathname;
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Content-Security-Policy", "default-src 'self'; frame-ancestors 'none'");
  if (request.method === "POST" && pathname === "/api/trade") {
    await signedAction(request, response);
    return;
  }
  if (request.method !== "GET") {
    response.writeHead(405).end();
    return;
  }
  try {
    if (pathname === "/api/replays") {
      const replays = await Promise.all(cases.map(replay));
      response.writeHead(200, { "Content-Type": "application/json" })
        .end(serialize({ network, replays }));
    } else if (pathname === "/favicon.ico") {
      response.writeHead(204).end();
    } else if (Object.hasOwn(files, pathname)) {
      const [filename, type] = files[pathname];
      const content = await readFile(new URL(`./web/${filename}`, import.meta.url));
      response.writeHead(200, { "Content-Type": `${type}; charset=utf-8` }).end(content);
    } else {
      response.writeHead(404).end();
    }
  } catch {
    response.writeHead(503, { "Content-Type": "text/plain" }).end("Solana replay data is unavailable. Try again.");
  }
});

server.listen(port, "127.0.0.1", () => {
  console.log(`Event Sensitivity ${network} at ${origin}`);
});
