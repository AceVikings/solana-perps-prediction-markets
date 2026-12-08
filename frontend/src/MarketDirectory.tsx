import { useEffect, useState } from 'react';
import { api, type Fill, type Listings, type Market, type MarketListing } from './api';
import { MarketExamples } from './MarketExamples';
import { activeOrders, formatAmount, formatMarketDate, formatMarketTime, marketTitle, moveValue, outcomeLabel, status } from './MarketViews';

const archiveOrder = ['cut', 'hold', 'down', 'flat', 'void', 'missing'];
const actionArrow = <span aria-hidden="true">↗</span>;

type Snapshot = Market | 'unavailable';

function Credits({ fill }: { fill: Fill }) {
  const refund = fill.settlement === 'Missing proof' || fill.settlement === 'Source void';
  return <dl className="directory-credits">
    {fill.credits.map((amount, index) => <div key={index}>
      <dt>{refund ? 'Refund' : 'Credit'} to side {index === 0 ? 'A' : 'B'}</dt>
      <dd>{formatAmount(amount)}</dd>
    </div>)}
  </dl>;
}

function Comparison({ cut, hold }: { cut?: Snapshot; hold?: Snapshot }) {
  const first = cut && cut !== 'unavailable' ? cut : undefined;
  const second = hold && hold !== 'unavailable' ? hold : undefined;
  const cutFill = first?.fills[0];
  const holdFill = second?.fills[0];
  const firstMove = moveValue(first);
  const ready = cutFill && holdFill && firstMove && firstMove === moveValue(second)
    && cutFill.settlement === 'Cut' && holdFill.settlement === 'No Cut';

  return <aside className="reaction-feature" aria-labelledby="comparison-title">
    <div className="reaction-lead">
      <p className="mono eyebrow">Settlement comparison</p>
      <h2 id="comparison-title">Same BTC move.<br />Different payouts.</h2>
      <strong className="reaction-number">{ready ? firstMove : '—'}</strong>
      <p>BTC perpetual move in both markets</p>
    </div>
    {ready ? <div className="reaction-results">
      <div className="reaction-legend mono"><span><i /> Side A</span><span><i /> Side B</span><span>USDC credits</span></div>
      {[{ id: 'cut', label: 'Fed cuts', fill: cutFill }, { id: 'hold', label: 'Fed holds', fill: holdFill }].map(({ id, label, fill }) => {
        const firstCredit = BigInt(fill.credits[0]);
        const total = firstCredit + BigInt(fill.credits[1]);
        return <a className="reaction-result" href={marketHref(id)} key={id}>
          <span className="reaction-result-title">{label} {actionArrow}</span>
          <span className="reaction-bar" aria-hidden="true"><i style={{ width: `${total > 0n ? Number(firstCredit) / Number(total) * 100 : 0}%` }} /></span>
          <span className="reaction-values mono"><span>{formatAmount(fill.credits[0])} to A</span><span>{formatAmount(fill.credits[1])} to B</span></span>
        </a>;
      })}
    </div> : <p className="reaction-loading" role="status">{cut && hold ? 'Comparison data is unavailable. Open either market to retry.' : 'Checking the two settlement receipts…'}</p>}
  </aside>;
}

function ArchiveCard({ item, snapshot }: { item: MarketListing; snapshot?: Snapshot }) {
  const market = snapshot === 'unavailable' ? undefined : snapshot;
  const fill = market?.fills[0];
  const movement = moveValue(market);
  const settlement = fill?.settlement;
  const refunded = settlement === 'Missing proof' || settlement === 'Source void';
  const reference = market?.reference ?? item.reference;
  const event = reference ? settlement ? outcomeLabel(settlement, reference) : reference.title
    : market?.outcome === 'Cut' ? 'Fed cuts' : market?.outcome === 'No Cut' ? 'Fed holds' : 'Fed decision';
  const title = item.id === 'void' ? 'Event source void' : item.id === 'missing' ? 'Missing proof' : event;
  return <a className="archive-card" href={marketHref(item.id)}>
    <div className="archive-card-top"><span className="archive-state mono" data-refund={refunded}>
      {snapshot === 'unavailable' ? 'Data unavailable' : refunded ? 'Refunded' : market ? 'Settled' : 'Checking receipt'}</span>{actionArrow}</div>
    <h3>{title}</h3>
    {reference && <p className="muted">{reference.title}</p>}
    <p className="archive-move" data-trend={movement?.startsWith('+') ? 'up' : movement?.startsWith('-') ? 'down' : 'neutral'}>{movement ?? '—'}</p>
    <p className="mono archive-subtitle">BTC perpetual move</p>
    {fill ? <><Credits fill={fill} /><p className="mono archive-source">USDC · On-chain receipt</p></>
      : <p className="archive-placeholder">{snapshot === 'unavailable' ? 'Open the market to try again.' : 'Reading the devnet fill…'}</p>}
  </a>;
}

function MarketRow({ item, snapshot }: { item: MarketListing; snapshot?: Snapshot }) {
  const market = snapshot === 'unavailable' ? undefined : snapshot;
  const announcement = market?.book.announcement ?? item.announcement;
  const reference = market?.reference ?? item.reference;
  const depth = activeOrders(market).length;
  return <a className="market-row" href={marketHref(item.id)}>
    <div className="market-topic"><span className="market-symbol" aria-hidden="true">₿</span>
      <div><h3>{reference?.title ?? 'Fed decision'} · BTC perpetual</h3>
        {reference ? <p>Historical event · {formatMarketDate(reference.releasedAt)}</p>
          : !market?.open && <p>{announcement ? formatMarketTime(announcement) : marketTitle(item)}</p>}</div>
    </div>
    <div className="market-row-fact">{market?.open && <><span>Orders close</span><strong>{formatMarketTime(market.book.cutoff)}</strong>
      <span>{depth} open {depth === 1 ? 'order' : 'orders'}</span></>}</div>
    <div className="market-row-action"><span className="archive-state mono" data-open={market?.open}>
      {snapshot === 'unavailable' ? 'Data unavailable' : status(market)}</span>
      <span>{market?.open ? 'Trade market' : 'View market'} {actionArrow}</span>
    </div>
  </a>;
}

export function marketHref(id: string, hash = '') {
  return `/markets?market=${encodeURIComponent(id)}${hash}`;
}

export function MarketDirectory({ listings, error, refresh }: { listings?: Listings; error: string; refresh: () => void }) {
  const [snapshots, setSnapshots] = useState<Record<string, Snapshot>>({});
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    if (!listings) return;
    const controller = new AbortController();
    const read = async (entries: MarketListing[]) => {
      for (let index = 0; index < entries.length && !controller.signal.aborted; index += 2) {
        await Promise.all(entries.slice(index, index + 2).map(async ({ id }) => {
          const state = await api<Market>(`/market?id=${encodeURIComponent(id)}`, undefined, controller.signal)
            .catch(() => 'unavailable' as const);
          if (!controller.signal.aborted) setSnapshots((saved) => ({ ...saved, [id]: state }));
        }));
      }
    };
    const rounds = listings.markets.filter((item) => !item.archived).sort((a, b) => (b.announcement ?? 0) - (a.announcement ?? 0));
    const archives = listings.markets.filter((item) => item.archived).sort((a, b) => archiveOrder.indexOf(a.id) - archiveOrder.indexOf(b.id));
    let readingRounds = false;
    async function readRounds() {
      if (readingRounds || controller.signal.aborted) return;
      readingRounds = true;
      try { await read(rounds); }
      finally { readingRounds = false; }
    }
    setChecking(true);
    void readRounds().finally(() => { if (!controller.signal.aborted) setChecking(false); });
    void read(archives);
    const timer = window.setInterval(() => {
      if (!document.hidden) void readRounds();
    }, 20_000);
    return () => { window.clearInterval(timer); controller.abort(); };
  }, [listings]);

  const rounds = listings?.markets.filter((item) => !item.archived) ?? [];
  const hasOrders = ({ id }: MarketListing) => {
    const snapshot = snapshots[id];
    return snapshot && snapshot !== 'unavailable' ? activeOrders(snapshot).length > 0 : false;
  };
  const open = rounds.filter(({ id }) => {
    const snapshot = snapshots[id];
    return snapshot && snapshot !== 'unavailable' && snapshot.open && !snapshot.archived;
  }).sort((a, b) => Number(hasOrders(b)) - Number(hasOrders(a)) || (b.announcement ?? 0) - (a.announcement ?? 0));
  const settled = rounds.filter(({ id }) => {
    const snapshot = snapshots[id];
    return snapshot && snapshot !== 'unavailable' && !snapshot.open && BigInt(snapshot.book.fillReserves) === 0n
      && snapshot.fills.some((fill) => fill.settlement !== 'Pending');
  });
  const other = rounds.filter((item) => !open.includes(item) && !settled.includes(item));
  const unavailable = other.some(({ id }) => snapshots[id] === 'unavailable');
  const archive = [...listings?.markets.filter((item) => item.archived) ?? []]
    .sort((a, b) => archiveOrder.indexOf(a.id) - archiveOrder.indexOf(b.id));
  return <div className="directory">
    <section className="directory-intro wrap" aria-labelledby="directory-title">
      <div><h1 id="directory-title">Markets</h1>
        <p>Choose an event and trade how you expect its outcome to move the price.</p></div>
      <nav className="directory-links" aria-label="Markets sections"><a href="#settlements">Past settlements <span aria-hidden="true">↓</span></a>
        <a href="#examples">Payout examples <span aria-hidden="true">↓</span></a>
        <a href="/#how-it-works">How it works {actionArrow}</a></nav>
    </section>
    <div className="directory-body wrap">
      <section id="order-books" aria-labelledby="order-books-title">
        <div className="directory-heading"><h2 id="order-books-title">Open markets</h2>
          <button className="quiet" type="button" onClick={refresh} disabled={checking}>Refresh</button></div>
        <div className="market-list">
          {error && <p className="directory-empty" role="status">{error}</p>}
          {open.length ? open.map((item) => <MarketRow key={item.id} item={item} snapshot={snapshots[item.id]} />)
            : !error && <p className="directory-empty" role="status">{listings?.readOnly ? 'Order entry is temporarily unavailable. You can still view past settlements.'
              : !listings || checking ? 'Checking which markets are open…' : unavailable ? 'Some market states are unavailable. Open an order book below to check it directly.' : 'No markets are currently open.'}
              {listings?.operator && <> <a href="/markets#market-detail">Open a market {actionArrow}</a></>}</p>}
        </div>
        {other.length > 0 && <details className="market-history"><summary>Other order books <span>{other.length}</span></summary>
          <div className="market-list">{other.map((item) => <MarketRow key={item.id} item={item} snapshot={snapshots[item.id]} />)}</div>
        </details>}
      </section>
      <section id="settlements" aria-labelledby="settlements-title">
        <div className="directory-heading"><div><h2 id="settlements-title">Past settlements</h2>
          <p>See how each market resolved, what BTC did, and who received the payout.</p></div></div>
        <div className="archive-grid">{[...settled, ...archive].map((item) => <ArchiveCard key={item.id} item={item} snapshot={snapshots[item.id]} />)}</div>
        {archive.some((item) => item.id === 'cut') && archive.some((item) => item.id === 'hold') && <Comparison cut={snapshots.cut} hold={snapshots.hold} />}
      </section>
      <MarketExamples />
    </div>
  </div>;
}
