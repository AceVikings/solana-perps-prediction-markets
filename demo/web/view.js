const element = (id) => document.getElementById(id);
const canvas = element("tape");
const context = canvas.getContext("2d");
const money = new Intl.NumberFormat("en-US", { maximumFractionDigits: 6 });
const buttons = [...document.querySelectorAll("button[data-outcome]")];
const steps = [...document.querySelectorAll("button[data-step]")];
const colors = getComputedStyle(document.documentElement);
const color = (name) => colors.getPropertyValue(name).trim();

let outcome = "hold";
let step = "settle";
let store = null;
let unavailable = false;
let signing = false;

const selected = () => store?.replays.find((item) => item.id === outcome);

function usdc(amount) {
  const value = BigInt(amount);
  const sign = value < 0n ? "−" : "";
  const magnitude = value < 0n ? -value : value;
  const whole = money.format(magnitude / 1_000_000n);
  const fraction = String(magnitude % 1_000_000n).padStart(6, "0").replace(/0+$/, "");
  return sign + whole + (fraction ? `.${fraction}` : "");
}

function draw(tape) {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  const pixelRatio = window.devicePixelRatio || 1;
  canvas.width = width * pixelRatio;
  canvas.height = height * pixelRatio;
  context.scale(pixelRatio, pixelRatio);
  element("tape-empty").hidden = Boolean(tape?.length);
  if (!tape?.length) {
    element("move").textContent = "—";
    canvas.setAttribute("aria-label", "No price observations available");
    return;
  }

  const firstTime = tape[0].time;
  const lastTime = tape.at(-1).time;
  const priceRange = tape.map((point) => point.price);
  const minPrice = Math.min(...priceRange);
  const span = Math.max(Math.max(...priceRange) - minPrice, minPrice * 0.005);
  const x = (time) => 10 + (time - firstTime) * (width - 20) / (lastTime - firstTime);
  const y = (price) => height * 0.76 - (price - minPrice) * height * 0.54 / span;
  const datum = x(0);
  const pre = tape.filter((point) => point.time < 0).slice(-4);
  const post = tape.filter((point) => point.time > 0).slice(0, 4);

  context.fillStyle = color("--mint");
  for (const window of [pre, post]) {
    context.fillRect(x(window[0].time) - 8, 0, x(window.at(-1).time) - x(window[0].time) + 16, height);
  }
  context.strokeStyle = color("--line");
  for (const level of [0.2, 0.5, 0.8]) {
    context.beginPath();
    context.moveTo(0, height * level);
    context.lineTo(width, height * level);
    context.stroke();
  }
  context.strokeStyle = color("--muted");
  context.setLineDash([3, 5]);
  context.beginPath();
  context.moveTo(datum, 0);
  context.lineTo(datum, height);
  context.stroke();
  context.setLineDash([]);
  context.strokeStyle = color("--plot");
  context.fillStyle = color("--plot");
  context.lineWidth = 2.75;
  context.beginPath();
  tape.forEach((point, index) => {
    if (index === 0) context.moveTo(x(point.time), y(point.price));
    else context.lineTo(x(point.time), y(point.price));
  });
  context.stroke();
  for (const point of [...pre, ...post]) {
    context.beginPath();
    context.arc(x(point.time), y(point.price), 3.6, 0, Math.PI * 2);
    context.fill();
  }

  const average = (marks) => marks.reduce((sum, mark) => sum + mark.price, 0) / marks.length;
  const change = (average(post) / average(pre) - 1) * 100;
  element("move").textContent = `${change > 0 ? "+" : ""}${money.format(change)}%`;
  canvas.setAttribute("aria-label", `BTC perp tape changes ${money.format(change)} percent between the plotted observation windows`);
}

function setOutput(id, value) {
  const output = element(id);
  if (output.textContent === value) return;
  output.classList.remove("reveal");
  output.textContent = value;
  requestAnimationFrame(() => output.classList.add("reveal"));
}

function amounts(label, values, details, explanation) {
  element("stage-label").textContent = label;
  setOutput("first", values[0]);
  setOutput("second", values[1]);
  element("first-detail").textContent = details[0];
  element("second-detail").textContent = details[1];
  element("explanation").textContent = explanation;
}

function showPosition(replay) {
  if (!replay?.addresses) {
    amounts("Trade", ["—", "—"], ["", ""],
      unavailable ? "The receipt could not be loaded. Use Refresh to retry." : "This replay has no recorded trade yet.");
    return;
  }
  const fill = replay.fill;
  if (step === "reserve" && replay.interactive) {
    const pair = bestPair(replay);
    amounts("Open loss limits", pair ? pair.map((order) => usdc(order.limit)) : ["—", "—"],
      ["Test USDC per unit", "Test USDC per unit"], pair
        ? "The book reads both signed limits. The program requires 60 test USDC per unit to cross."
        : "The book needs an eligible order from each side.");
  } else if (step === "reserve" && replay.signatures.lowOrder) {
    amounts("Signed maximum loss", ["34", "25"], ["USDC reserved", "USDC reserved"],
      "59 USDC is reserved. Both orders remain open until the two limits reach 60.");
  } else if (step === "match" && fill) {
    const explanation = replay.interactive
      ? `The program holds ${usdc(BigInt(fill.deposits[0]) + BigInt(fill.deposits[1]))} test USDC in this fill.`
      : "Replacing the 25 limit with 30 brought the total to 64. The cross returned 2 to each trader and held 60 in escrow.";
    amounts("Matched deposits", fill.deposits.map(usdc), ["USDC at risk", "USDC at risk"], explanation);
  } else if (step === "settle" && fill && fill.settlement !== "Pending") {
    const noPayout = ["Source void", "Missing proof"].includes(fill.settlement);
    const details = fill.credits.map((credit, index) => {
      const net = BigInt(credit) - BigInt(fill.deposits[index]);
      return noPayout ? "USDC returned" : `${net > 0n ? "+" : ""}${usdc(net)} USDC net`;
    });
    const label = noPayout ? "Matched deposits refunded" : "Settlement credits · USDC";
    const descriptions = {
      "Missing proof": "The event proof deadline elapsed while the test market was still open. Both traders received their matched deposits back.",
      "Source void": "The source market returned an explicit void. Both traders received their matched deposits back.",
    };
    let explanation = descriptions[fill.settlement];
    if (!explanation) {
      const fed = fill.settlement === "Cut" ? "The Fed cut" : "The Fed held";
      if (fill.btcDirection === 0) {
        explanation = `${fed} and BTC was flat. Each trader receives 30 test USDC per unit.`;
      } else {
        const direction = fill.btcDirection > 0 ? "rose" : "fell";
        const winner = BigInt(fill.credits[0]) > BigInt(fill.credits[1]) ? "first" : "second";
        explanation = `${fed} and BTC ${direction}. The ${winner} trader’s reaction view receives the larger credit.`;
      }
    }
    amounts(label, fill.credits.map(usdc), details, explanation);
  } else {
    amounts("Awaiting the next on-chain step", ["—", "—"], ["", ""],
      fill?.settlement === "Pending"
        ? "This trade has crossed. Solana Clock must reach the last required checkpoint before it can settle."
        : "Refresh after submitting the corresponding trade step.");
  }
}

function evidenceLabel(parent, label, kind, address) {
  if (!address) return;
  const node = document.createElement(store.network === "devnet" ? "a" : "span");
  node.textContent = label;
  if (node instanceof HTMLAnchorElement) {
    node.href = `https://explorer.solana.com/${kind}/${address}?cluster=devnet`;
    node.target = "_blank";
    node.rel = "noopener noreferrer";
  } else {
    node.title = address;
  }
  parent.append(node);
}

function showReceipt(replay) {
  const evidence = element("evidence");
  const observations = element("observations");
  evidence.replaceChildren();
  observations.replaceChildren();
  element("marks-detail").hidden = true;
  element("event-result").textContent = replay?.eventOutcome ?? "—";
  if (!replay?.addresses) return;

  evidenceLabel(evidence, "Fed source ↗", "address", replay.addresses.event);
  evidenceLabel(evidence, "BTC mark source ↗", "address", replay.addresses.history);
  evidenceLabel(evidence, "SPL test mint ↗", "address", replay.addresses.mint);
  if (step === "reserve") {
    evidenceLabel(evidence, "First signed order ↗", "tx", replay.signatures.firstOrder);
    evidenceLabel(evidence, "Second signed order ↗", "tx", replay.signatures.lowOrder);
  } else {
    evidenceLabel(evidence, "Cross transaction ↗", "tx", replay.signatures.cross);
  }
  if (step === "settle" && replay.fill) {
    evidenceLabel(evidence, "Fill account ↗", "address", replay.addresses.fill);
    evidenceLabel(evidence, "Settlement transaction ↗", "tx", replay.signatures.settle);
    if (replay.fill.observations.every((index) => index > 0)) {
      for (const index of replay.fill.observations) {
        const mark = replay.tape[index];
        const item = document.createElement("li");
        const time = mark.time / 60;
        item.textContent = `T${time < 0 ? "−" : "+"}${Math.abs(time)}m · ${money.format(mark.price)} · index ${index}`;
        observations.append(item);
      }
      element("marks-detail").hidden = false;
    }
  }
}

function bestPair(replay) {
  const active = replay.series.orders.filter((order) => Number(order.expiry) > replay.now);
  const sorted = (side) => active.filter((order) => order.side === side)
    .sort((a, b) => Number(BigInt(b.limit) - BigInt(a.limit))
      || Number(BigInt(a.sequence) - BigInt(b.sequence)));
  const first = sorted(0);
  const second = sorted(1);
  if (!first.length || !second.length) return null;
  if (first[0].owner !== second[0].owner) return [first[0], second[0]];

  const candidates = [
    [first[0], second.find((order) => order.owner !== first[0].owner)],
    [first.find((order) => order.owner !== second[0].owner), second[0]],
  ].filter((pair) => pair.every(Boolean));
  candidates.sort((a, b) => {
    const total = (pair) => BigInt(pair[0].limit) + BigInt(pair[1].limit);
    const seq = (pair) => pair.map((order) => BigInt(order.sequence)).sort((x, y) => Number(y - x));
    const [laterA, earlierA] = seq(a);
    const [laterB, earlierB] = seq(b);
    return Number(total(b) - total(a)) || Number(laterA - laterB) || Number(earlierA - earlierB);
  });
  return candidates[0] ?? null;
}

function showTrade(replay) {
  element("trade").hidden = !replay?.canTrade;
  if (!replay?.canTrade) return;
  const open = replay.eventOutcome === "Open" && replay.now < replay.cutoff;
  element("expiry").textContent = `Cutoff ${new Date(replay.cutoff * 1000).toISOString().slice(11, 19)} UTC`;
  const book = element("open-orders");
  book.replaceChildren();
  for (const order of replay.series.orders) {
    const trader = Object.keys(replay.traders).find((name) => replay.traders[name] === order.owner);
    const row = document.createElement("div");
    row.className = "open-order";
    const label = document.createElement("span");
    const direction = order.side === 0 ? "Cut up / No Cut down" : "Cut down / No Cut up";
    const reserve = usdc(BigInt(order.limit) * BigInt(order.units));
    label.textContent = `${direction} · ${order.units} unit(s) · ${reserve} test USDC reserved`;
    row.append(label);
    if (trader) {
      const cancel = document.createElement("button");
      cancel.type = "button";
      cancel.textContent = "Cancel order";
      cancel.disabled = signing;
      cancel.addEventListener("click", () => transact({ action: "cancel", trader, nonce: order.nonce }));
      row.append(cancel);
    }
    book.append(row);
  }
  const pair = bestPair(replay);
  const combined = pair ? BigInt(pair[0].limit) + BigInt(pair[1].limit) : 0n;
  const canCross = combined >= 60_000_000n;
  const quote = element("match-quote");
  if (canCross) {
    const [first, second] = pair;
    const surplus = combined - 60_000_000n;
    const firstRefund = surplus / 2n;
    const firstUnits = BigInt(first.units);
    const secondUnits = BigInt(second.units);
    const units = firstUnits < secondUnits ? firstUnits : secondUnits;
    const firstLoss = (BigInt(first.limit) - firstRefund) * units;
    const secondLoss = (BigInt(second.limit) - (surplus - firstRefund)) * units;
    quote.textContent = `Maximum loss after this cross · ${usdc(firstLoss)} / ${usdc(secondLoss)} test USDC`;
  } else {
    quote.textContent = pair ? `${usdc(combined)} of 60 test USDC per unit. Both orders stay open.` : "";
  }
  element("place-order").querySelector("button").disabled = signing || !open;
  element("cross-live").disabled = signing || !open || !canCross;
  element("finalize-live").disabled = signing || replay.now < replay.announcement
    || outcome === "missing" || replay.eventOutcome !== "Open";
  element("settle-live").disabled = signing || replay.fill?.settlement !== "Pending";
}

async function transact(values) {
  if (signing) return;
  signing = true;
  const status = element("trade-status");
  status.textContent = "Waiting for Solana confirmation…";
  showTrade(selected());
  try {
    const response = await fetch("/api/trade", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...values, outcome }),
    });
    if (!response.ok) throw new Error((await response.text()) || "Test signing is unavailable.");
    await refresh();
    status.textContent = "Confirmed on Solana.";
  } catch (error) {
    status.textContent = error.message;
  } finally {
    signing = false;
    showTrade(selected());
  }
}

function render() {
  const replay = selected();
  for (const button of buttons) button.setAttribute("aria-pressed", button.dataset.outcome === outcome);
  for (const button of steps) button.setAttribute("aria-pressed", button.dataset.step === step);
  draw(replay?.tape);
  showPosition(replay);
  showReceipt(replay);
  showTrade(replay);
}

async function refresh() {
  const button = element("refresh");
  if (button.disabled) return;
  button.disabled = true;
  element("status").textContent = "Reading Solana accounts…";
  try {
    const response = await fetch("/api/replays");
    if (!response.ok) throw new Error("RPC unavailable");
    store = await response.json();
    unavailable = false;
    element("cluster").textContent = store.network === "devnet" ? "Solana Devnet" : "Local validator";
    element("status").textContent = "";
  } catch {
    unavailable = true;
    element("status").textContent = "Solana RPC is unavailable. Refresh to try again.";
  } finally {
    button.disabled = false;
    render();
  }
}

for (const button of buttons) {
  button.addEventListener("click", () => {
    outcome = button.dataset.outcome;
    render();
  });
}
for (const button of steps) {
  button.addEventListener("click", () => {
    step = button.dataset.step;
    render();
  });
}
element("refresh").addEventListener("click", refresh);
element("place-order").addEventListener("submit", (event) => {
  event.preventDefault();
  transact({ ...Object.fromEntries(new FormData(event.currentTarget)), action: "place" });
});
element("cross-live").addEventListener("click", () => {
  const pair = bestPair(selected());
  if (pair) transact({ action: "cross", first: pair[0].sequence, second: pair[1].sequence });
});
element("finalize-live").addEventListener("click", () => transact({ action: "finalize" }));
element("settle-live").addEventListener("click", () => transact({ action: "settle" }));
new ResizeObserver(() => draw(selected()?.tape)).observe(canvas);
refresh();
