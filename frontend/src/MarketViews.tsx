import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { Fill, Market, MarketListing, MarketReference, Order, TradeAction } from './api';
import type { Wallet } from './wallet';

export const unit = 1_000_000n;
export const sides = ['Cut up / No Cut down', 'Cut down / No Cut up'];
const directions = [['rises', 'falls'], ['falls', 'rises']] as const;
const integers = new Intl.NumberFormat('en-US');
const prices = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 8 });
const marketDate = new Intl.DateTimeFormat('en-US', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

export function formatAmount(value: bigint | string) {
  const n = BigInt(value);
  const magnitude = n < 0n ? -n : n;
  const fraction = String(magnitude % unit).padStart(6, '0').replace(/0+$/, '');
  return `${n < 0n ? '−' : ''}${integers.format(magnitude / unit)}${fraction ? `.${fraction}` : ''}`;
}

export function formatTime(seconds: number | bigint | string) {
  return `${new Date(Number(seconds) * 1_000).toLocaleTimeString('en-GB', {
    hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'UTC', hourCycle: 'h23',
  })} UTC`;
}

export function formatMarketTime(seconds: number | string) {
  return `${formatMarketDate(seconds)} · ${formatTime(seconds)}`;
}

export function formatMarketDate(seconds: number | string) {
  return marketDate.format(Number(seconds) * 1_000);
}

export function outcomeLabel(outcome: string, reference?: MarketReference) {
  if (reference && outcome === 'Cut') return reference.outcomes[0];
  if (reference && outcome === 'No Cut') return reference.outcomes[1];
  return outcome;
}

function sideLabel(index: number, reference?: MarketReference) {
  if (!reference) return sides[index];
  return `${reference.outcomes[0]} ${index ? '↓' : '↑'} / ${reference.outcomes[1]} ${index ? '↑' : '↓'}`;
}

export function ReferenceLinks({ reference }: { reference: MarketReference }) {
  return <><a href={reference.eventUrl} target="_blank" rel="noopener noreferrer">{reference.eventSource} <span aria-hidden="true">↗</span></a>
    <a href={reference.marksUrl} target="_blank" rel="noopener noreferrer">Binance mark-price archive <span aria-hidden="true">↗</span></a></>;
}

export function Explorer({ label, address, transaction = false }: { label: string; address: string; transaction?: boolean }) {
  return <a href={`https://explorer.solana.com/${transaction ? 'tx' : 'address'}/${encodeURIComponent(address)}?cluster=devnet`}
    target="_blank" rel="noopener noreferrer">{label} <span aria-hidden="true">↗</span></a>;
}

export function marketTitle(item: MarketListing) {
  const title = item.reference?.title ?? 'Fed decision';
  return item.title ?? (item.announcement ? `${title} · ${formatMarketTime(item.announcement)}` : title);
}

export function activeOrders(market?: Market) {
  if (!market) return [];
  if (!market.open) return [];
  return market.book.orders.filter((order) => BigInt(order.units) > 0n && BigInt(order.expiry) > BigInt(market.now));
}

export function status(market?: Market) {
  if (!market) return 'Loading market';
  if (market.archived) return 'Verified settlement';
  if (market.open) return 'Open for orders';
  if (BigInt(market.book.fillReserves) === 0n) {
    return BigInt(market.book.nextFill) > 0n ? 'Settled' : 'Entry closed';
  }
  return market.canSettle ? 'Settlement available' : 'Entry closed · collecting proof';
}

export function MarketFacts({ market }: { market: Market }) {
  const facts = [
    ['BTC return cap', '±3%'],
    ['USDC reserved by orders', formatAmount(market.book.orderReserves)],
    ['USDC escrowed for fills', formatAmount(market.book.fillReserves)],
    [market.reference ? 'Devnet samples verified' : 'Price marks verified', `${market.selected.filter((index) => index !== null).length}/8`],
  ];
  return <dl className="market-facts">
    {facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
  </dl>;
}

export function moveValue(market?: Market) {
  if (!market?.marksReady) return null;
  const selected = market.selected.map((index) => market.marks.find((mark) => mark.index === index));
  if (selected.some((mark) => !mark)) return null;
  const values = selected.map((mark) => Number(mark?.price));
  const sum = (items: number[]) => items.reduce((a, b) => a + b, 0);
  const before = sum(values.slice(0, 4));
  if (!before) return null;
  const move = Math.round((sum(values.slice(4)) / before - 1) * 10_000) / 100;
  return `${move > 0 ? '+' : ''}${move.toFixed(2)}%`;
}

export function Tape({ market }: { market?: Market }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const move = moveValue(market);
  useEffect(() => {
    const surface = canvas.current;
    const context = surface?.getContext('2d');
    if (!surface || !context) return;
    function draw() {
      if (!surface || !context) return;
      const { clientWidth: width, clientHeight: height } = surface;
      if (!width || !height) return;
      const scale = window.devicePixelRatio || 1;
      surface.width = width * scale;
      surface.height = height * scale;
      context.scale(scale, scale);
      const settings = getComputedStyle(document.documentElement);
      const color = (token: string) => settings.getPropertyValue(token).trim();
      const x = (time: number) => 12 + (time + 600) / 1155 * (width - 24);
      context.fillStyle = color('--mint');
      for (const [a, b] of [[-540, -360], [360, 555]]) context.fillRect(x(a) - 5, 0, x(b) - x(a) + 10, height);
      context.strokeStyle = color('--line');
      for (const fraction of [.25, .5, .75]) {
        context.beginPath(); context.moveTo(0, height * fraction); context.lineTo(width, height * fraction); context.stroke();
      }
      context.strokeStyle = color('--muted');
      context.setLineDash([4, 4]); context.beginPath(); context.moveTo(x(0), 0); context.lineTo(x(0), height); context.stroke(); context.setLineDash([]);
      if (!market?.marks.length) return;
      const prices = market.marks.map((mark) => Number(mark.price));
      const floor = Math.min(...prices);
      const spread = Math.max(Math.max(...prices) - floor, floor * .015, 1);
      const point = (index: number): [number, number] => [
        x(Number(market.marks[index].timestamp) - Number(market.book.announcement)),
        height * .72 - (prices[index] - floor) / spread * height * .48,
      ];
      context.strokeStyle = color('--plot'); context.fillStyle = color('--plot'); context.lineWidth = 2.8;
      context.beginPath();
      market.marks.forEach((_, i) => i ? context.lineTo(...point(i)) : context.moveTo(...point(i)));
      context.stroke();
      market.marks.forEach((_, i) => { context.beginPath(); context.arc(...point(i), 3.7, 0, Math.PI * 2); context.fill(); });
    }
    const resize = new ResizeObserver(draw);
    resize.observe(surface);
    draw();
    return () => resize.disconnect();
  }, [market]);

  const proof = market?.marksReady ? 'Eight mark anchors verified' : market?.missing ? 'Source proof overdue'
    : market ? `Final mark window ${formatTime(BigInt(market.book.announcement) + 540n)}` : 'Waiting for marks';

  const hasMarks = Boolean(market?.marks.length);
  return <section className="tape">
    <div className="heading"><h3>BTC price marks</h3>{move && <output id="move">{move}</output>}</div>
    {hasMarks && <><div className="plot"><canvas ref={canvas} id="chart" role="img" aria-label={`BTC mark observations for the reaction window${move ? `. Return ${move}` : ''}`} /></div>
      <div className="axis mono"><span>9–6 min before</span><span>{market?.reference ? 'Event' : 'Decision'}</span><span>6–9 min after</span></div></>}
    <div className="feed"><span>{market ? `${market.reference ? 'Event record' : 'Fed source'} · ${outcomeLabel(market.outcome, market.reference)}` : 'Event record pending'}</span><span>{proof}</span></div>
  </section>;
}

type ControlProps = { market?: Market; wallet: Wallet | null; busy: boolean; sign: (action: TradeAction) => void };
type ReceiptProps = { market: Market; fill: Fill; signature?: string; lookup: (fill: Fill) => void };
const wasPaid = (fill: Fill) => fill.settlement === 'Cut' || fill.settlement === 'No Cut';

function ReceiptLinks({ market, fill, signature, lookup }: ReceiptProps) {
  const settlement = market.signatures?.settle ?? signature;
  return <div className="receipt-links"><Explorer label="Receipt account" address={fill.address} />
    <Explorer label={market.reference ? 'Devnet event record' : 'Fed source'} address={market.accounts.event} /><Explorer label={market.reference ? 'Devnet price marks' : 'BTC source'} address={market.accounts.history} />
    {settlement ? <Explorer label="Settlement transaction" address={settlement} transaction />
      : fill.settlement !== 'Pending' && <button className="quiet" type="button" onClick={() => lookup(fill)}>Find settlement transaction</button>}
    {market.reference && <ReferenceLinks reference={market.reference} />}
  </div>;
}

export function SettlementSummary({ market, fill, signature, lookup }: ReceiptProps) {
  const paid = wasPaid(fill);
  const move = paid ? moveValue(market) : null;
  const reference = market.reference;
  const event = reference ? outcomeLabel(fill.settlement, reference) : fill.settlement === 'Cut' ? 'Fed cut rates' : 'Fed did not cut rates';
  const refund = fill.settlement === 'Source void' ? 'The event source was voided.' : 'A source proof missed its deadline.';
  const total = BigInt(fill.credits[0]) + BigInt(fill.credits[1]);
  return <section className="settlement-summary" id="credits" aria-labelledby="settlement-summary-title">
    <div className="settlement-story">
      <p className="mono">{paid ? 'Settled on Devnet' : 'Refunded on Devnet'} · Fill {fill.number}</p>
      <h2 id="settlement-summary-title">{paid ? event : 'Deposits returned'}</h2>
      {move && <p className="settlement-move"><strong>{move}</strong><span>BTC perpetual move</span></p>}
      <p>{paid ? reference ? reference.result : 'The Fed result and BTC move determined the payout.' : `${refund} Each trader got their matched deposit back.`}</p>
    </div>
    <div className="settlement-payouts">
      <dl>{sides.map((name, index) => {
        const net = BigInt(fill.credits[index]) - BigInt(fill.deposits[index]);
        return <div key={name}><dt>Side {index === 0 ? 'A' : 'B'}<small>{sideLabel(index, reference)}</small></dt>
          <dd><strong>{formatAmount(fill.credits[index])}</strong> <span>USDC {paid ? 'credited' : 'refunded'}</span>
            {paid && <small>{net > 0n ? '+' : ''}{formatAmount(net)} USDC net</small>}</dd></div>;
      })}</dl>
      <div className="reaction-bar" aria-hidden="true"><i style={{ width: `${total > 0n ? Number(BigInt(fill.credits[0])) / Number(total) * 100 : 0}%` }} /></div>
      <ReceiptLinks market={market} fill={fill} signature={signature} lookup={lookup} />
    </div>
  </section>;
}

export function OrderBook({ market, wallet, busy, sign }: ControlProps) {
  const eligible = activeOrders(market);
  const quote = market?.open ? market.match : null;
  const order = (a: Order, b: Order) => Number(BigInt(b.limit) - BigInt(a.limit) || BigInt(a.sequence) - BigInt(b.sequence));
  return <section className="panel book" id="order-book" aria-labelledby="order-book-title">
    <div className="heading"><h2 id="order-book-title">Order book</h2><span id="depth" className="mono">{eligible.length} open {eligible.length === 1 ? 'order' : 'orders'}</span></div>
    <p className="muted book-intro">Opposing orders can match when their loss limits add up to at least 60 USDC per unit.</p>
    <div className="orders" id="book">{sides.map((side, index) => {
      const matching = eligible.filter((item) => item.side === index).sort(order);
      return <div key={side}><h3>Side {index === 0 ? 'A' : 'B'}<small>{sideLabel(index, market?.reference)}</small></h3>{matching.length ? <>
        <div className="book-labels mono"><span>Units</span><span>Limit / unit</span></div>
        {matching.slice(0, 6).map((item) => <div className="book-row" key={item.sequence}><span>{item.units}{wallet?.address === item.owner ? ' · Yours' : ''}</span><strong>{formatAmount(item.limit)} USDC</strong></div>)}
        {matching.length > 6 && <small className="muted">Showing the first 6 orders</small>}
      </> : <p className="muted">No open orders</p>}</div>;
    })}</div>
    {quote && <div className="quote" id="quote">{quote.deposits
      ? <><strong>{quote.units} {quote.units === '1' ? 'unit' : 'units'} ready to match</strong>
        <p>Total max loss (A / B) · {quote.deposits.map(formatAmount).join(' / ')} USDC</p>
        <p>Total refund (A / B) · {quote.refunds?.map(formatAmount).join(' / ')} USDC</p>
        <button id="cross" type="button" className="primary" disabled={busy}
          onClick={() => sign({ action: 'cross', first: quote.pair[0].sequence, second: quote.pair[1].sequence, overlap: quote.units })}>Match these orders</button></>
      : <><strong>{formatAmount(quote.total)} of 60 USDC per unit</strong><p>Both orders stay open until a pair meets the matching threshold.</p></>}</div>}
  </section>;
}

export function Ticket({ market, reference, wallet, busy, sign, operator, fund, connect }: ControlProps & {
  reference?: MarketReference; operator?: boolean; fund: () => void; connect: () => void;
}) {
  const [limit, setLimit] = useState('34');
  const [units, setUnits] = useState('1');
  const [side, setSide] = useState(0);
  const [expiry, setExpiry] = useState('cutoff');
  const valid = /^\d{1,2}(\.\d{1,6})?$/.test(limit) && /^[1-9]\d{0,6}$/.test(units);
  const [whole, fraction = ''] = limit.split('.');
  const loss = valid ? BigInt(whole) * unit + BigInt(fraction.padEnd(6, '0')) : 0n;
  const size = valid ? BigInt(units) : 0n;
  const cutoff = BigInt(market?.book.cutoff ?? 0);
  const proposed = BigInt(market?.now ?? 0) + BigInt(expiry === 'cutoff' ? 0 : expiry);
  const end = expiry === 'cutoff' || cutoff < proposed ? cutoff : proposed;
  const complete = valid && loss <= 60n * unit && size <= 1_000_000n;
  const reserve = loss * size;
  const insufficient = market?.balance && complete && BigInt(market.balance.collateral) < reserve;
  const canPlace = !busy && complete && market?.open && wallet && !insufficient;
  const canFund = wallet?.signMessage && operator && market?.open && !market.claimed;
  const note = !market ? 'Updating market data…' : !complete ? 'Enter 1–1,000,000 whole units and a loss limit from 0 to 60 USDC.'
    : insufficient ? 'Your available USDC is below this reserve.' : null;
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (canPlace) sign({ action: 'place', side, units, limit: String(loss), expiry: String(end) });
  };
  return <section className="panel ticket" id="trade-ticket" aria-labelledby="trade-ticket-title">
    <h2 id="trade-ticket-title">Place an order</h2>
    <form id="ticket" onSubmit={submit}>
      <fieldset className="reaction-picker"><legend>Which BTC reaction are you backing?</legend>
        {directions.map(([cut, noCut], index) => <label key={cut} className={`side ${index ? 'second' : 'first'}`}>
          <span className="side-name"><input type="radio" name="side" value={index} checked={side === index} onChange={() => setSide(index)} />
            <strong>Side {index ? 'B' : 'A'}</strong></span>
          {[{ label: reference?.outcomes[0] ?? 'Fed cuts', direction: cut }, { label: reference?.outcomes[1] ?? 'Fed holds or hikes', direction: noCut }].map(({ label, direction }) => <span className="side-outcome" key={label}>
            <small>{label}</small><strong data-direction={direction}><span aria-hidden="true">{direction === 'rises' ? '↗' : '↘'}</span> BTC {direction}</strong>
          </span>)}
        </label>)}
      </fieldset>
      <div className="fields"><label>Max loss per unit<input name="limit" inputMode="decimal" value={limit} required onChange={(event) => setLimit(event.target.value)} /><small>0–60 USDC</small></label>
        <label>Whole units<input name="units" type="number" min="1" max="1000000" step="1" value={units} required onChange={(event) => setUnits(event.target.value)} /></label></div>
      <div className="reserved"><span>USDC to reserve</span><output id="reserve">{complete ? `${formatAmount(reserve)} USDC` : '—'}</output></div>
      {wallet && <div className="ticket-balance"><span>Available</span><strong id="balance">{market?.balance ? `${formatAmount(market.balance.collateral)} USDC` : '—'}</strong></div>}
      {note && <p className="muted" id="ticket-state" role="status">{note}</p>}
      {!wallet ? <button className="primary" type="button" disabled={busy} onClick={connect}>Connect Devnet wallet</button>
        : canFund && insufficient ? <button id="fund" className="primary" type="button" disabled={busy} onClick={fund}>Get Devnet funds</button>
        : <button id="place" className="primary" type="submit" disabled={!canPlace}>Review and sign order</button>}
      <p className="muted">A match sets your maximum loss and returns any unused reserve.</p>
      <details className="ticket-expiry"><summary>Order expiry <span>{market ? formatTime(end) : 'At cutoff'}</span></summary>
        <label>Change expiry<select name="expiry" value={expiry} onChange={(event) => setExpiry(event.target.value)}>
          <option value="cutoff">Market cutoff</option><option value="60">In 1 minute</option><option value="300">In 5 minutes</option>
        </select></label></details>
      {market?.balance && <p className="muted">{market.balance.sol / 1e9} Devnet SOL available for network fees.</p>}
      {canFund && !insufficient && <button id="fund" className="quiet" type="button" disabled={busy} onClick={fund}>Get Devnet funds</button>}
    </form>
  </section>;
}

export function Positions({ market, wallet, busy, sign, page, older, latest, signatures, lookup, connect, expand }: ControlProps & {
  page: string | null; older: () => void; latest: () => void; signatures: Record<string, string>;
  lookup: (fill: Fill) => void; connect: () => void; expand: boolean;
}) {
  const mine = market?.book.orders.filter((order) => order.owner === wallet?.address) ?? [];
  const fills = market?.fills ?? [];
  const reference = market?.reference;
  const pagination = <div className="flex flex-wrap items-center">
    {page && <button type="button" className="quiet" onClick={latest}>Latest fills</button>}
    {market?.before && <button id="older" type="button" className="quiet" onClick={older}>Older fills</button>}
  </div>;
  const entries = <>
    <div id="own-orders">{mine.map((order) => <div className="position" key={order.sequence}>
      <div><h3>{sideLabel(order.side, reference)}</h3><small>{order.units} unfilled · {formatAmount(BigInt(order.units) * BigInt(order.limit))} reserved · expires {formatTime(order.expiry)}</small></div>
      <button type="button" className="quiet" disabled={busy} onClick={() => sign({ action: 'release', sequence: order.sequence })}>
        {BigInt(order.expiry) > BigInt(market?.now ?? 0) ? 'Cancel order' : 'Release expired order'}
      </button>
    </div>)}</div>
    <div id="positions-list">{market && fills.map((fill) => {
      const resolved = fill.settlement !== 'Pending';
      const paid = wasPaid(fill);
      const marks = fill.observations.map((index) => market.marks.find((mark) => mark.index === index));
      const yours = wallet && [fill.first, fill.second].includes(wallet.address);
      return <div className="position" key={fill.address}>
        <div><h3>Fill {fill.number} · {outcomeLabel(fill.settlement, reference)}{yours ? ' · Yours' : ''}</h3>
          <small>{fill.units} {fill.units === '1' ? 'unit' : 'units'} · {fill.deposits.map(formatAmount).join(' / ')} USDC deposited (A / B)</small>
          {resolved && (paid ? <small>Credits {fill.credits.map(formatAmount).join(' / ')} · Net {fill.credits.map((credit, index) => formatAmount(BigInt(credit) - BigInt(fill.deposits[index]))).join(' / ')} USDC · BTC {fill.btcDirection ? (fill.btcDirection > 0 ? 'up' : 'down') : 'flat'}</small>
            : <small>Refunded {fill.credits.map(formatAmount).join(' / ')} USDC to the original wallets</small>)}
          {paid && marks.length === 8 && marks.every(Boolean) && <details className="mark-observations"><summary>Eight selected price marks</summary>
            {reference && <small>Times shown are from the historical source.</small>}
            {marks.map((mark) => mark && <small key={mark.index}>Index {mark.index} · {formatTime(reference ? Number(mark.timestamp) - Number(market.book.announcement) + reference.releasedAt : mark.timestamp)} · {reference ? prices.format(Number(mark.price) / 10 ** reference.markDecimals) : integers.format(BigInt(mark.price))}</small>)}
          </details>}
          <ReceiptLinks market={market} fill={fill} signature={signatures[fill.address]} lookup={lookup} />
        </div>
        {!resolved && <button type="button" className="quiet" disabled={busy || !market.canSettle} onClick={() => sign({ action: 'settle', number: fill.number })}>Settle fill</button>}
      </div>;
    })}{!fills.length && !mine.length && <div className="position-empty">
      <p className="muted">{!market ? 'Checking market positions…' : wallet ? 'You have no open orders in this market. Matched trades will appear here.' : 'Connect your wallet to see your orders in this market.'}</p>
      {!wallet && market && <button className="quiet" type="button" onClick={connect}>Connect wallet</button>}
    </div>}</div>
  </>;
  return market?.archived
    ? <details id="positions" className="panel positions market-details" open={expand || undefined}>
      <summary>Fill details and price observations <span aria-hidden="true">+</span></summary>{pagination}{entries}
    </details>
    : <section id="positions" className="panel positions" aria-labelledby="positions-title">
      <div className="heading"><h2 id="positions-title">Market positions</h2>{pagination}</div>{entries}
    </section>;
}
