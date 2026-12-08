import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { Fill, Market, MarketListing, Order, TradeAction } from './api';
import type { Wallet } from './wallet';

export const unit = 1_000_000n;
export const sides = ['Cut up / No Cut down', 'Cut down / No Cut up'];
const integers = new Intl.NumberFormat('en-US');

export function formatAmount(value: bigint | string) {
  const n = BigInt(value);
  const magnitude = n < 0n ? -n : n;
  const fraction = String(magnitude % unit).padStart(6, '0').replace(/0+$/, '');
  return `${n < 0n ? '−' : ''}${integers.format(magnitude / unit)}${fraction ? `.${fraction}` : ''}`;
}

export function formatTime(seconds: number | bigint | string) {
  return `${new Date(Number(seconds) * 1_000).toLocaleTimeString([], {
    hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'UTC',
  })} UTC`;
}

export function Explorer({ label, address, transaction = false }: { label: string; address: string; transaction?: boolean }) {
  return <a href={`https://explorer.solana.com/${transaction ? 'tx' : 'address'}/${encodeURIComponent(address)}?cluster=devnet`}
    target="_blank" rel="noopener noreferrer">{label} <span aria-hidden="true">↗</span></a>;
}

export function marketTitle(item: MarketListing) {
  return item.title ?? `Fed practice · ${formatTime(item.announcement ?? 0)}`;
}

export function activeOrders(market?: Market) {
  if (!market) return [];
  if (!market.open) return [];
  return market.book.orders.filter((order) => BigInt(order.units) > 0n && BigInt(order.expiry) > BigInt(market.now));
}

export function status(market?: Market) {
  if (!market) return 'Loading market';
  if (market.archived) return 'Verified replay';
  if (market.open) return 'Open for orders';
  if (BigInt(market.book.fillReserves) === 0n) {
    return BigInt(market.book.nextFill) > 0n ? 'Settled' : 'Entry closed';
  }
  return market.canSettle ? 'Settlement available' : 'Entry closed · collecting proof';
}

export function ProofCards({ market }: { market?: Market }) {
  const cards = [
    ['BTC return cap', '±3%'],
    ['Eligible orders', market && String(activeOrders(market).length)],
    ['Test USDC reserved', market && formatAmount(market.book.orderReserves)],
    ['Test USDC escrowed', market && formatAmount(market.book.fillReserves)],
    ['Anchors verified', market && `${market.selected.filter((index) => index !== null).length}/8`],
  ];
  return <div className="proof-grid wrap" aria-label="Key market figures">
    {cards.map(([label, value]) => <div key={label} className="proof-card"><strong>{value ?? '—'}</strong><span className="mono">{label}</span></div>)}
  </div>;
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
  const newest = market?.fills[0];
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

  return <section className="panel tape">
    <div className="traffic" aria-hidden="true"><i /><i /><i /></div>
    <div className="heading"><div><p className="mono eyebrow">Source-owned marks</p><h2>BTC perp tape</h2></div><output id="move">{move ?? '—'}</output></div>
    <div className="plot"><canvas ref={canvas} id="chart" role="img" aria-label={`BTC mark observations for the Fed reaction window${move ? `. Return ${move}` : ''}`} /></div>
    <div className="axis mono"><span>PRE · T−9 TO −6</span><span>DECISION</span><span>POST · T+6 TO +9</span></div>
    <div className="feed"><span>{market ? `Fed source · ${market.outcome}` : 'Fed source pending'}</span><span>{proof}</span></div>
    {newest && <div className="credit-strip" id="credits" key={`${newest.address}/${newest.settlement}`}>
      {sides.map((side, index) => <div className="credit-card" key={side}>
        <p className="mono">{side}</p><strong>{formatAmount((newest.settlement === 'Pending' ? newest.deposits : newest.credits)[index])}</strong>
        <small>Test USDC {newest.settlement === 'Pending' ? 'locked' : ['Cut', 'No Cut'].includes(newest.settlement) ? 'credited' : 'refunded'}</small>
      </div>)}
    </div>}
  </section>;
}

type ControlProps = { market?: Market; wallet: Wallet | null; busy: boolean; sign: (action: TradeAction) => void };

export function OrderBook({ market, wallet, busy, sign }: ControlProps) {
  const eligible = activeOrders(market);
  const quote = market?.match;
  const order = (a: Order, b: Order) => Number(BigInt(b.limit) - BigInt(a.limit) || BigInt(a.sequence) - BigInt(b.sequence));
  return <section className="panel book">
    <div className="heading"><div><p className="mono eyebrow">Price-time priority</p><h2>Order book</h2></div><span id="depth" className="mono">{eligible.length} open orders</span></div>
    <div className="orders" id="book">{sides.map((side, index) => {
      const matching = eligible.filter((item) => item.side === index).sort(order);
      return <div key={side}><h3>{side}</h3>{matching.length ? matching.slice(0, 6).map((item) =>
        <div className="book-row" key={item.sequence}><span>{item.units} units{wallet?.address === item.owner ? ' · Yours' : ''}</span><strong>{formatAmount(item.limit)}</strong></div>,
      ) : <p className="muted">No eligible orders</p>}</div>;
    })}</div>
    <div className="quote" id="quote">{quote?.deposits
      ? <><strong>Locked maximum loss · {quote.deposits.map(formatAmount).join(' / ')} test USDC</strong><p>{quote.units} matched units. Refunds on cross · {quote.refunds?.map(formatAmount).join(' / ')}.</p></>
      : quote ? `${formatAmount(quote.total)} of 60 test USDC per unit. Both orders stay open.` : 'Two eligible opposite orders are needed to cross.'}</div>
    <button id="cross" type="button" className="primary" disabled={busy || !market?.open || !quote?.deposits}
      onClick={() => quote && sign({ action: 'cross', first: quote.pair[0].sequence, second: quote.pair[1].sequence, overlap: quote.units })}>Cross eligible orders</button>
  </section>;
}

export function Ticket({ market, wallet, busy, sign, operator, fund }: ControlProps & { operator?: boolean; fund: () => void }) {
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
  const canPlace = !busy && complete && market?.open && !market.archived && wallet && !insufficient;
  const note = !market ? 'Waiting for current market state.' : market.archived ? 'This replay shows a completed Devnet trade.'
    : !market.open ? 'The entry cutoff has passed.' : !wallet ? 'Connect a Devnet wallet to place an order.'
    : insufficient ? 'Your available collateral is below this reserve.' : complete ? `Expires at ${formatTime(end)}.`
    : 'Enter a whole quantity and a loss limit from 0 to 60.';
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (canPlace) sign({ action: 'place', side, units, limit: String(loss), expiry: String(end) });
  };
  return <aside className="panel ticket" id="trade-ticket">
    <div className="heading"><div><p className="mono eyebrow">Loss-limit order</p><h2>Place your view</h2></div></div>
    <div className="balance"><span>Available test USDC</span><strong id="balance">{market?.balance ? formatAmount(market.balance.collateral) : '—'}</strong>
      {market?.balance && <small>{market.balance.sol / 1e9} Devnet SOL for fees and account rent</small>}</div>
    {wallet?.signMessage && operator && market?.open && !market.claimed && !market.archived
      && <button id="fund" className="quiet fund" type="button" disabled={busy} onClick={fund}>Get test funds</button>}
    <form id="ticket" onSubmit={submit}>
      <fieldset><legend className="mono">REACTION VIEW</legend>{sides.map((label, index) => <label key={label} className={`side ${index ? 'second' : 'first'}`}>
        <input type="radio" name="side" value={index} checked={side === index} onChange={() => setSide(index)} />
        <span><strong>{label}</strong><small>BTC {index ? 'falls' : 'rallies'} on a cut.</small></span>
      </label>)}</fieldset>
      <div className="fields"><label>Max loss per unit<input name="limit" inputMode="decimal" value={limit} required onChange={(event) => setLimit(event.target.value)} /><small>0–60 test USDC</small></label>
        <label>Whole units<input name="units" type="number" min="1" max="1000000" step="1" value={units} required onChange={(event) => setUnits(event.target.value)} /></label></div>
      <label>Order expiry<select name="expiry" value={expiry} onChange={(event) => setExpiry(event.target.value)}>
        <option value="cutoff">Market cutoff</option><option value="60">In 1 minute</option><option value="300">In 5 minutes</option>
      </select></label>
      <div className="reserved"><span>Total reserve</span><output id="reserve">{complete ? `${formatAmount(reserve)} USDC` : '—'}</output></div>
      <p className="muted" id="ticket-state">{note}</p>
      <button id="place" className="primary" type="submit" disabled={!canPlace}>Sign loss-limit order</button>
      <small className="muted">Orders reserve test collateral. Each match sets the exact maximum loss for both traders.</small>
    </form>
  </aside>;
}

export function Positions({ market, wallet, busy, sign, page, older, latest, signatures, lookup }: ControlProps & {
  page: string | null; older: () => void; latest: () => void; signatures: Record<string, string>; lookup: (fill: Fill) => void;
}) {
  const mine = market?.book.orders.filter((order) => order.owner === wallet?.address) ?? [];
  const fills = market?.fills ?? [];
  return <section id="positions" className="panel positions">
    <div className="heading"><div><p className="mono eyebrow">Orders and fills</p><h2>Positions</h2></div>
      <div className="flex flex-wrap items-center">{page && <button type="button" className="quiet" onClick={latest}>Latest fills</button>}
      {market?.before && <button id="older" type="button" className="quiet" onClick={older}>Older fills</button>}</div>
    </div>
    <div id="own-orders">{mine.map((order) => <div className="position" key={order.sequence}>
      <div><h3>{sides[order.side]}</h3><small>{order.units} unfilled · {formatAmount(BigInt(order.units) * BigInt(order.limit))} reserved · expires {formatTime(order.expiry)}</small></div>
      <button type="button" className="quiet" disabled={busy} onClick={() => sign({ action: 'release', sequence: order.sequence })}>
        {BigInt(order.expiry) > BigInt(market?.now ?? 0) ? 'Cancel order' : 'Release expired order'}
      </button>
    </div>)}</div>
    <div id="positions-list">{market && fills.map((fill) => {
      const resolved = fill.settlement !== 'Pending';
      const paid = ['Cut', 'No Cut'].includes(fill.settlement);
      const signature = market.signatures?.settle ?? signatures[fill.address];
      const marks = fill.observations.map((index) => market.marks.find((mark) => mark.index === index));
      const yours = wallet && [fill.first, fill.second].includes(wallet.address);
      return <div className="position" key={fill.address}>
        <div><h3>Fill {fill.number} · {fill.settlement}{yours ? ' · Yours' : ''}</h3>
          <small>{fill.units} unit(s) · deposited {fill.deposits.map(formatAmount).join(' / ')} test USDC</small>
          {resolved && (paid ? <small>Credits {fill.credits.map(formatAmount).join(' / ')} · Net {fill.credits.map((credit, index) => formatAmount(BigInt(credit) - BigInt(fill.deposits[index]))).join(' / ')} test USDC · BTC {fill.btcDirection ? (fill.btcDirection > 0 ? 'up' : 'down') : 'flat'}</small>
            : <small>Refunded {fill.credits.map(formatAmount).join(' / ')} test USDC to the original wallets</small>)}
          {fill.observations.some(Boolean) && marks.every(Boolean) && <details><summary>Eight selected mark observations</summary>
            {marks.map((mark) => mark && <small key={mark.index}>Index {mark.index} · {formatTime(mark.timestamp)} · {integers.format(BigInt(mark.price))}</small>)}
          </details>}
          <div className="receipt-links"><Explorer label="Receipt account" address={fill.address} /><Explorer label="Fed source" address={market.accounts.event} /><Explorer label="BTC source" address={market.accounts.history} />
            {signature ? <Explorer label="Settlement" address={signature} transaction /> : resolved && <button className="quiet" type="button" onClick={() => lookup(fill)}>Find settlement transaction</button>}
          </div>
        </div>
        {!resolved && <button type="button" className="quiet" disabled={busy || !market.canSettle} onClick={() => sign({ action: 'settle', number: fill.number })}>Settle fill</button>}
      </div>;
    })}{!fills.length && !mine.length && <p className="muted">Signed orders and matched receipts appear here.</p>}</div>
  </section>;
}
