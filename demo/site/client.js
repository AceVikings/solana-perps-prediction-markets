import { getWallets } from "@wallet-standard/app";
import { Keypair, Transaction } from "@solana/web3.js";

const $ = (id) => document.getElementById(id);
const chain = "solana:devnet";
const registry = getWallets();
const practiceStore = "countertape.devnet.practice";
const practiceActive = "countertape.devnet.practice.active";
const unit = 1_000_000n;
const sides = ["Cut up / No Cut down", "Cut down / No Cut up"];
const formatter = new Intl.NumberFormat("en-US");
const encoder = new TextEncoder();
const base64 = (bytes) => btoa(String.fromCharCode(...bytes));
const bytes = (text) => Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
const short = (address) => `${address.slice(0, 4)}…${address.slice(-4)}`;
const time = (seconds) => new Date(Number(seconds) * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "UTC" }) + " UTC";
const directions = ["flat", "up"];
let wallet;
let disconnectEvents;
let market;
let list;
let selected;
let before;
let busy = false;
let reading = 0;
const settlements = new Map();

async function api(path, body) {
  const response = await fetch(path, body === undefined ? undefined : {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}

function amount(value) {
  const n = BigInt(value);
  const sign = n < 0n ? "−" : "";
  const magnitude = n < 0n ? -n : n;
  const part = String(magnitude % unit).padStart(6, "0").replace(/0+$/, "");
  return sign + formatter.format(magnitude / unit) + (part ? `.${part}` : "");
}

function node(tag, text, cls) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (cls) el.className = cls;
  return el;
}

function action(text, handler, cls = "quiet") {
  const el = node("button", text, cls);
  el.type = "button";
  el.addEventListener("click", handler);
  return el;
}

function link(text, address, kind = "address") {
  const el = node("a", text + " ↗");
  el.href = `https://explorer.solana.com/${kind}/${address}?cluster=devnet`;
  el.target = "_blank";
  el.rel = "noopener noreferrer";
  return el;
}

function notice(text = "", error = false, signature) {
  $("notice").replaceChildren(text);
  $("notice").classList.toggle("error", error);
  if (signature) $("notice").append(" ", link("Transaction", signature, "tx"));
}

async function refresh() {
  if (!selected) return;
  const request = ++reading;
  const query = new URLSearchParams({ id: selected });
  if (wallet) query.set("wallet", wallet.address);
  if (before) query.set("before", before);
  try {
    const state = await api(`/api/market?${query}`);
    if (request === reading) { market = state; render(); }
  } catch (error) {
    if (request === reading && !market) notice(error.message, true);
  }
}

async function pick(id) {
  selected = id;
  before = undefined;
  market = undefined;
  reading++;
  $("series").value = id;
  const url = new URL(location.href);
  url.searchParams.set("market", id);
  history.replaceState(null, "", url);
  render();
  await refresh();
}

async function markets(wanted) {
  list = await api("/api/markets");
  $("practice").hidden = !list.operator;
  $("series").replaceChildren(...list.markets.map((item) => {
    const option = node("option", item.title ?? `Fed practice · ${time(item.announcement)}`);
    option.value = item.id;
    return option;
  }));
  $("archive").replaceChildren(...list.markets.filter((item) => item.archived)
    .map((item) => action(item.title, async () => { await pick(item.id); $("market").scrollIntoView(); })));
  const valid = list.markets.some((item) => item.id === wanted);
  await pick(valid ? wanted : list.markets[0]?.id);
}

function setWallet(next) {
  wallet = next;
  market = undefined;
  renderingAccount();
  render();
  refresh();
}

function renderingAccount() {
  $("wallet").textContent = wallet ? `${wallet.name} · ${short(wallet.address)}` : "Connect wallet";
}

function localPractice(key) {
  return {
    name: "Practice", address: key.publicKey.toBase58(),
    async signTransaction(raw) {
      const tx = Transaction.from(raw);
      tx.partialSign(key);
      return tx.serialize();
    },
    async signMessage(message) {
      const der = Uint8Array.from([48, 46, 2, 1, 0, 48, 5, 6, 3, 43, 101, 112, 4, 34, 4, 32, ...key.secretKey.subarray(0, 32)]);
      const signingKey = await crypto.subtle.importKey("pkcs8", der, "Ed25519", false, ["sign"]);
      return new Uint8Array(await crypto.subtle.sign("Ed25519", signingKey, message));
    },
  };
}

function chooseStandard(provider, accounts) {
  const account = accounts.find((item) => item.chains.includes(chain) && item.features.includes("solana:signTransaction"));
  if (!account) return null;
  return {
    name: provider.name, address: account.address,
    async signTransaction(transaction) {
      const [result] = await provider.features["solana:signTransaction"].signTransaction({ account, chain, transaction });
      return result.signedTransaction;
    },
    signMessage: provider.features["solana:signMessage"] && (async (message) => {
      const [result] = await provider.features["solana:signMessage"].signMessage({ account, message });
      return result.signature;
    }),
  };
}

function walletChoices() {
  const items = registry.get().filter((wallet) => wallet.chains.includes(chain)
    && wallet.features["standard:connect"] && wallet.features["solana:signTransaction"]);
  const buttons = items.map((provider) => action(provider.name, async () => {
    try {
      const { accounts } = await provider.features["standard:connect"].connect();
      const selectedWallet = chooseStandard(provider, accounts);
      if (!selectedWallet) throw new Error("Switch your wallet to Solana Devnet and reconnect");
      disconnectEvents?.();
      disconnectEvents = provider.features["standard:events"]?.on("change", (change) => {
        if (change.accounts) setWallet(chooseStandard(provider, change.accounts));
      });
      sessionStorage.removeItem(practiceActive);
      setWallet(selectedWallet);
      $("wallet-dialog").close();
    } catch (error) { notice(error.message, true); $("wallet-dialog").close(); }
  }));
  if (!buttons.length) buttons.push(node("p", "No Devnet-capable wallet was detected.", "muted"));
  if (wallet) buttons.unshift(action("Disconnect " + wallet.name, () => {
    disconnectEvents?.();
    disconnectEvents = undefined;
    sessionStorage.removeItem(practiceActive);
    setWallet(undefined);
    $("wallet-dialog").close();
  }));
  $("wallets").replaceChildren(...buttons);
  $("practice-wallet").textContent = sessionStorage.getItem(practiceStore)
    ? "Reconnect practice wallet" : "Create a practice wallet";
}

async function withStatus(label, task) {
  if (busy) return;
  busy = true;
  notice(label);
  render();
  try { return await task(); }
  catch (error) { notice(error.message, true); }
  finally { busy = false; render(); }
}

async function sign(actionName, details) {
  if (!wallet) { $("wallet").click(); return; }
  const signer = wallet;
  const marketId = selected;
  await withStatus("Review the transaction in your wallet…", async () => {
    const draft = await api("/api/draft", { market: marketId, wallet: signer.address, action: actionName, ...details });
    const signed = await signer.signTransaction(bytes(draft.transaction));
    if (wallet?.address !== signer.address) throw new Error("Wallet changed before submission");
    notice("Waiting for Devnet confirmation…");
    const result = await api("/api/submit", { id: draft.id, transaction: base64(signed) });
    if (actionName === "settle" && result.confirmed) {
      const fill = market?.fills.find((item) => item.number === details.number);
      if (fill) settlements.set(fill.address, result.signature);
    }
    await refresh();
    notice(result.confirmed ? "Confirmed on Devnet." : "Submitted to Devnet. Check the signature before retrying.", false, result.signature);
  });
}

function formValues() {
  const { limit, units, side, expiry } = Object.fromEntries(new FormData($("ticket")));
  if (!/^\d{1,2}(\.\d{1,6})?$/.test(limit) || !/^[1-9]\d{0,6}$/.test(units)) return null;
  const [whole, fraction = ""] = limit.split(".");
  const loss = BigInt(whole) * unit + BigInt(fraction.padEnd(6, "0"));
  const size = BigInt(units);
  if (loss > 60n * unit || size > 1_000_000n) return null;
  const cutoff = BigInt(market?.book.cutoff ?? 0);
  const proposed = BigInt(market?.now ?? 0) + BigInt(expiry === "cutoff" ? 0 : expiry);
  const end = expiry === "cutoff" || cutoff < proposed ? cutoff : proposed;
  return { side: Number(side), units, limit: String(loss), expiry: String(end), reserve: size * loss };
}

function renderTicket() {
  const form = formValues();
  $("reserve").textContent = form ? `${amount(form.reserve)} USDC` : "—";
  $("balance").textContent = market?.balance ? amount(market.balance.collateral) : "—";
  $("sol").textContent = market?.balance ? `${market.balance.sol / 1e9} Devnet SOL for fees and account rent` : "";
  $("fund").hidden = !(wallet?.signMessage && list?.operator && market?.open && !market.claimed && !market.archived);
  $("fund").disabled = busy;
  const insufficient = market?.balance && form && BigInt(market.balance.collateral) < form.reserve;
  $("ticket-state").textContent = !market ? "Waiting for current market state."
    : market.archived ? "This replay shows a completed Devnet trade."
      : !market.open ? "The entry cutoff has passed."
        : !wallet ? "Connect a Devnet wallet to place an order."
          : insufficient ? "Your available collateral is below this reserve."
            : form ? `Expires at ${time(form.expiry)}.` : "Enter a whole quantity and a loss limit from 0 to 60.";
  $("place").disabled = busy || !form || !market?.open || market.archived || !wallet || insufficient;
}

function renderBook() {
  const orders = market?.book.orders ?? [];
  const eligible = orders.filter((order) => BigInt(order.expiry) > BigInt(market.now));
  $("depth").textContent = `${eligible.length} open orders`;
  $("book").replaceChildren(...sides.map((title, side) => {
    const column = node("div");
    column.append(node("h3", title));
    const matching = eligible.filter((o) => o.side === side)
      .sort((a, b) => Number(BigInt(b.limit) - BigInt(a.limit) || BigInt(a.sequence) - BigInt(b.sequence)));
    if (!matching.length) column.append(node("p", "No eligible orders", "muted"));
    for (const order of matching.slice(0, 6)) {
      const row = node("div", undefined, "book-row");
      row.append(node("span", `${order.units} units${wallet?.address === order.owner ? " · Yours" : ""}`), node("strong", amount(order.limit)));
      column.append(row);
    }
    return column;
  }));
  const match = market?.match;
  const note = $("quote");
  if (match?.deposits) {
    note.replaceChildren(node("strong", `Locked maximum loss · ${match.deposits.map(amount).join(" / ")} test USDC`),
      node("p", `${match.units} matched units. Refunds on cross · ${match.refunds.map(amount).join(" / ")}.`));
  } else {
    note.textContent = match ? `${amount(match.total)} of 60 test USDC per unit. Both orders stay open.`
      : "Two eligible opposite orders are needed to cross.";
  }
  $("cross").disabled = busy || !market?.open || !match?.deposits;
}

function renderPositions() {
  const expanded = new Set([...$("positions-list").querySelectorAll("details[open]")]
    .map((details) => details.dataset.fill));
  const mine = market?.book.orders.filter((order) => order.owner === wallet?.address) ?? [];
  $("own-orders").replaceChildren(...mine.map((order) => {
    const row = node("div", undefined, "position");
    const info = node("div");
    info.append(node("h3", sides[order.side]), node("small",
      `${order.units} unfilled · ${amount(BigInt(order.units) * BigInt(order.limit))} reserved · expires ${time(order.expiry)}`));
    const cancel = action(BigInt(order.expiry) > BigInt(market.now) ? "Cancel order" : "Release expired order",
      () => sign("release", { sequence: order.sequence }));
    cancel.disabled = busy;
    row.append(info, cancel);
    return row;
  }));
  const fills = market?.fills ?? [];
  $("positions-list").replaceChildren(...fills.map((fill) => {
    const wrapper = node("div", undefined, "position");
    const info = node("div");
    const yours = wallet && [fill.first, fill.second].includes(wallet.address);
    info.append(node("h3", `Fill ${fill.number} · ${fill.settlement}${yours ? " · Yours" : ""}`),
      node("small", `${fill.units} unit(s) · deposited ${fill.deposits.map(amount).join(" / ")} test USDC`));
    if (fill.settlement !== "Pending") {
      const net = fill.credits.map((credit, index) => amount(BigInt(credit) - BigInt(fill.deposits[index])));
      const paid = ["Cut", "No Cut"].includes(fill.settlement);
      info.append(node("small", paid
        ? `Credits ${fill.credits.map(amount).join(" / ")} · Net ${net.join(" / ")} test USDC · BTC ${directions[fill.btcDirection] ?? "down"}`
        : `Refunded ${fill.credits.map(amount).join(" / ")} test USDC to the original wallets`));
    }
    const links = node("div", undefined, "receipt-links");
    links.append(link("Receipt account", fill.address), link("Fed source", market.accounts.event), link("BTC source", market.accounts.history));
    const signature = market.signatures?.settle || settlements.get(fill.address);
    if (signature) {
      links.append(link("Settlement", signature, "tx"));
    } else if (fill.settlement !== "Pending") {
      const id = selected;
      links.append(action("Find settlement transaction", async () => {
        const query = new URLSearchParams({ id, number: fill.number });
        try {
          const result = await api(`/api/settlement?${query}`);
          if (!result.signature) { notice("The explorer has the fill account. Transaction history is unavailable from this RPC."); return; }
          settlements.set(fill.address, result.signature);
          renderPositions();
        } catch (error) { notice(error.message, true); }
      }));
    }
    const marks = fill.observations.map((i) => market.marks.find((mark) => mark.index === i));
    if (fill.observations.some(Boolean) && marks.every(Boolean)) {
      const details = node("details");
      details.dataset.fill = fill.address;
      details.open = expanded.has(fill.address);
      details.append(node("summary", "Eight selected mark observations"),
        ...marks.map((mark) => node("small", `Index ${mark.index} · ${time(mark.timestamp)} · ${formatter.format(BigInt(mark.price))}`)));
      info.append(details);
    }
    info.append(links);
    wrapper.append(info);
    if (fill.settlement === "Pending") {
      const settle = action("Settle fill", () => sign("settle", { number: fill.number }));
      settle.disabled = busy || !market.canSettle;
      wrapper.append(settle);
    }
    return wrapper;
  }));
  if (!fills.length && !mine.length) $("positions-list").append(node("p", "Signed orders and matched receipts appear here.", "muted"));
  $("older").hidden = !market?.before;
}

const canvas = $("chart");
function draw() {
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  const dpr = devicePixelRatio || 1;
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  const ctx = canvas.getContext("2d");
  ctx.scale(dpr, dpr);
  const style = getComputedStyle(document.documentElement);
  const color = (name) => style.getPropertyValue(name).trim();
  const x = (time) => 12 + (time + 600) / 1155 * (w - 24);
  ctx.fillStyle = color("--mint");
  for (const [a, b] of [[-540, -360], [360, 555]]) ctx.fillRect(x(a) - 5, 0, x(b) - x(a) + 10, h);
  ctx.strokeStyle = color("--line");
  for (const k of [.25, .5, .75]) {
    ctx.beginPath(); ctx.moveTo(0, h * k); ctx.lineTo(w, h * k); ctx.stroke();
  }
  ctx.strokeStyle = color("--muted");
  ctx.setLineDash([4, 4]); ctx.beginPath(); ctx.moveTo(x(0), 0); ctx.lineTo(x(0), h); ctx.stroke(); ctx.setLineDash([]);
  const marks = market?.marks ?? [];
  $("move").textContent = "—";
  if (!marks.length) return;
  const values = marks.map((item) => Number(item.price));
  const min = Math.min(...values);
  const span = Math.max(Math.max(...values) - min, min * .015);
  const y = (price) => h * .72 - ((price - min) / span) * h * .48;
  ctx.strokeStyle = color("--plot"); ctx.fillStyle = color("--plot"); ctx.lineWidth = 2.8;
  const t = (mark) => Number(mark.timestamp) - Number(market.book.announcement);
  ctx.beginPath();
  marks.forEach((mark, i) => i ? ctx.lineTo(x(t(mark)), y(values[i])) : ctx.moveTo(x(t(mark)), y(values[i])));
  ctx.stroke();
  marks.forEach((mark, i) => { ctx.beginPath(); ctx.arc(x(t(mark)), y(values[i]), 3.7, 0, Math.PI * 2); ctx.fill(); });
  if (market.marksReady) {
    const selected = market.selected.map((index) => Number(marks.find((mark) => mark.index === index).price));
    const sum = (list) => list.reduce((a, b) => a + b);
    const move = (sum(selected.slice(4)) / sum(selected.slice(0, 4)) - 1) * 100;
    $("move").textContent = `${move > 0 ? "+" : ""}${move.toFixed(2)}%`;
  }
}

function renderMarketFacts() {
  if (!market) {
    for (const id of ["stat-orders", "stat-reserve", "stat-escrow", "stat-proof"]) $(id).textContent = "—";
    $("credits").hidden = true;
    return;
  }
  const count = market.book.orders.filter((order) => BigInt(order.expiry) > BigInt(market.now)).length;
  const anchors = market.selected.filter((index) => index !== null).length;
  $("stat-orders").textContent = String(count);
  $("stat-reserve").textContent = amount(market.book.orderReserves);
  $("stat-escrow").textContent = amount(market.book.fillReserves);
  $("stat-proof").textContent = `${anchors}/8`;
  const ticker = `FOMC · ${market.outcome.toUpperCase()}  /  ${count} ELIGIBLE ORDERS  /  ${amount(market.book.fillReserves)} TEST USDC IN ESCROW  /  ${anchors} OF 8 MARKS VERIFIED  /  SOLANA DEVNET`;
  for (const id of ["ticker-live", "ticker-copy"]) if ($(id).textContent !== ticker) $(id).textContent = ticker;
  const fill = market.fills[0];
  const strip = $("credits");
  strip.hidden = !fill;
  if (!fill) return;
  const version = `${fill.address}/${fill.settlement}`;
  if (strip.dataset.version === version) return;
  strip.dataset.version = version;
  const pending = fill.settlement === "Pending";
  const paid = ["Cut", "No Cut"].includes(fill.settlement);
  strip.replaceChildren(...sides.map((side, index) => {
    const card = node("div", undefined, "credit-card");
    card.append(node("p", side, "mono"),
      node("strong", amount((pending ? fill.deposits : fill.credits)[index])),
      node("small", pending ? "Test USDC locked" : paid ? "Test USDC credited" : "Test USDC refunded"));
    return card;
  }));
}

function render() {
  const allPaid = market?.fills.length && BigInt(market.book.nextFill) === BigInt(market.fills.length)
    && market.fills.every((fill) => fill.settlement !== "Pending");
  $("phase").textContent = !market ? "Loading market" : market.archived ? "Verified replay"
    : market.open ? "Open for orders" : allPaid ? "Settled"
      : market.canSettle ? "Settlement available" : "Entry closed · collecting proof";
  $("announcement").textContent = market ? `Entry cutoff ${time(market.book.cutoff)}` : "—";
  $("event-state").textContent = market ? `Fed source · ${market.outcome}` : "Fed source pending";
  $("proof-state").textContent = market?.marksReady ? "Eight mark anchors verified" : market?.missing ? "Source proof overdue"
    : market ? `Final mark window ${time(BigInt(market.book.announcement) + 540n)}` : "Waiting for marks";
  renderTicket(); renderBook(); renderPositions(); renderMarketFacts(); draw();
}

$("wallet").addEventListener("click", () => { walletChoices(); $("wallet-dialog").showModal(); });
$("practice-wallet").addEventListener("click", () => {
  const stored = sessionStorage.getItem(practiceStore);
  const key = stored ? Keypair.fromSecretKey(bytes(stored)) : Keypair.generate();
  sessionStorage.setItem(practiceStore, base64(key.secretKey));
  sessionStorage.setItem(practiceActive, "1");
  disconnectEvents?.();
  setWallet(localPractice(key));
  $("wallet-dialog").close();
});
registry.on("register", () => { if ($("wallet-dialog").open) walletChoices(); });
$("series").addEventListener("change", (event) => pick(event.target.value));
$("refresh").addEventListener("click", refresh);
$("older").addEventListener("click", () => { before = market.before; refresh(); });
$("ticket").addEventListener("input", renderTicket);
$("ticket").addEventListener("submit", (event) => {
  event.preventDefault();
  const form = formValues();
  if (form) { const { reserve, ...fields } = form; sign("place", fields); }
});
$("cross").addEventListener("click", () => {
  const match = market?.match;
  if (match?.deposits) sign("cross", { first: match.pair[0].sequence, second: match.pair[1].sequence, overlap: match.units });
});
$("fund").addEventListener("click", () => withStatus("Verify this wallet to receive Devnet funds…", async () => {
  const signer = wallet;
  const common = { market: selected, wallet: signer.address };
  const { nonce, message } = await api("/api/challenge", common);
  const signature = await signer.signMessage(encoder.encode(message));
  const result = await api("/api/fund", { ...common, nonce, signature: base64(signature) });
  await refresh();
  notice("Received 75 test USDC and Devnet SOL.", false, result.signature);
}));
$("new-round").addEventListener("submit", (event) => {
  event.preventDefault();
  const fields = Object.fromEntries(new FormData(event.currentTarget));
  withStatus("Opening a Devnet practice round…", async () => {
    const { id } = await api("/api/round", fields);
    $("practice").open = false;
    await markets(id);
    notice("The new practice round is open for signed orders.");
  });
});

new ResizeObserver(draw).observe(canvas);
const restored = sessionStorage.getItem(practiceActive) && sessionStorage.getItem(practiceStore);
if (restored) { wallet = localPractice(Keypair.fromSecretKey(bytes(restored))); renderingAccount(); }
markets(new URL(location.href).searchParams.get("market")).catch((error) => notice(error.message, true));
setInterval(() => { if (!busy && !document.hidden) refresh(); }, 7000);
