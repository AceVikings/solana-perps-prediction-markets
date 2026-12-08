import { useEffect, useState } from 'react';
import { api, type Fill, type Listings, type Market, type MarketListing } from './api';
import { MarketExamples } from './MarketExamples';
import { activeOrders, formatAmount, formatTime, marketTitle, moveValue, status } from './MarketViews';

const date = new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const archiveOrder = ['cut', 'hold', 'down', 'flat', 'void', 'missing'];
const actionArrow = <span aria-hidden="true">↗</span>;
const roundTime = (seconds: number | string) => {
  const timestamp = Number(seconds);
  return `${date.format(timestamp * 1000)} · ${formatTime(timestamp)}`;
};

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
  const event = market?.outcome === 'Cut' ? 'Fed cuts' : market?.outcome === 'No Cut' ? 'Fed holds' : 'Fed decision';
  const title = item.id === 'void' ? 'Event source void' : item.id === 'missing' ? 'Missing proof' : event;
  return <a className="archive-card" href={marketHref(item.id)}>
    <div className="archive-card-top"><span className="archive-state mono" data-refund={refunded}>
      {snapshot === 'unavailable' ? 'Data unavailable' : refunded ? 'Refunded' : market ? 'Settled' : 'Checking receipt'}</span>{actionArrow}</div>
    <h3>{title}</h3>
    <p className="archive-move" data-trend={movement?.startsWith('+') ? 'up' : movement?.startsWith('-') ? 'down' : 'neutral'}>{movement ?? '—'}</p>
    <p className="mono archive-subtitle">BTC perpetual move</p>
    {fill ? <><Credits fill={fill} /><p className="mono archive-source">USDC · On-chain receipt</p></>
      : <p className="archive-placeholder">{snapshot === 'unavailable' ? 'Open the market to try again.' : 'Reading the devnet fill…'}</p>}
  </a>;
}

function PracticeCard({ item, snapshot }: { item: MarketListing; snapshot?: Snapshot }) {
  const market = snapshot === 'unavailable' ? undefined : snapshot;
  const announcement = market?.book.announcement ?? item.announcement;
  const fill = market?.fills[0];
  return <a className="practice-card" href={marketHref(item.id)}>
    <div className="practice-topic"><span className="practice-symbol" aria-hidden="true">₿</span>
      <div><h3>Fed decision · BTC perpetual</h3><p>{announcement ? roundTime(announcement) : marketTitle(item)}</p></div>
    </div>
    <div className="practice-fact"><span className="mono">Entry cutoff</span><strong>{market ? formatTime(market.book.cutoff) : '—'}</strong></div>
    <div className="practice-fact"><span className="mono">{market?.open ? 'Eligible orders' : 'BTC window move'}</span>
      <strong>{market?.open ? activeOrders(market).length : moveValue(market) ?? '—'}</strong></div>
    <div className="practice-action"><span className="archive-state mono" data-open={market?.open}>
      {snapshot === 'unavailable' ? 'Data unavailable' : status(market)}</span>
      <span>{market?.open ? 'Open order book' : fill ? 'View market receipt' : 'View market'} {actionArrow}</span>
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
    const ordered = [...listings.markets].sort((a, b) => Number(Boolean(b.archived)) - Number(Boolean(a.archived))
      || archiveOrder.indexOf(a.id) - archiveOrder.indexOf(b.id));
    const rounds = listings.markets.filter((item) => !item.archived);
    setChecking(true);
    void read(ordered).finally(() => { if (!controller.signal.aborted) setChecking(false); });
    const timer = window.setInterval(() => {
      if (!document.hidden) void read(rounds);
    }, 20_000);
    return () => { window.clearInterval(timer); controller.abort(); };
  }, [listings]);

  const rounds = listings?.markets.filter((item) => !item.archived) ?? [];
  const archive = [...listings?.markets.filter((item) => item.archived) ?? []]
    .sort((a, b) => archiveOrder.indexOf(a.id) - archiveOrder.indexOf(b.id));
  return <div className="directory">
    <section className="directory-intro wrap" aria-labelledby="directory-title">
      <div><p className="mono eyebrow">Solana Devnet</p><h1 id="directory-title">Markets<span>.</span></h1>
        <p>Pick how a price might react to an event. Each side flips direction depending on the outcome.</p></div>
      <div className="directory-links"><a href="#order-books">Order books <span aria-hidden="true">↓</span></a>
        <a href="#settlements">Past settlements <span aria-hidden="true">↓</span></a>
        <a href="#examples">Market examples <span aria-hidden="true">↓</span></a></div>
    </section>
    <div className="wrap"><Comparison cut={snapshots.cut} hold={snapshots.hold} /></div>
    <div className="directory-body wrap">
      <section id="order-books" aria-labelledby="order-books-title">
        <div className="directory-heading"><div><h2 id="order-books-title">Order books</h2>
          <p>Trade the BTC perpetual reaction to a Fed decision on Solana Devnet.</p></div>
          <button className="quiet" type="button" onClick={refresh} disabled={checking}>Refresh data</button></div>
        <div className="practice-list">
          {error ? <p className="directory-empty" role="status">{error}</p> : rounds.length
            ? rounds.map((item) => <PracticeCard key={item.id} item={item} snapshot={snapshots[item.id]} />)
            : <p className="directory-empty" role="status">{listings?.readOnly ? 'Order entry is temporarily unavailable. Past settlements are available below.'
              : listings ? 'No markets are listed.' : 'Loading Devnet markets…'} {listings?.operator && <a href="/markets#market-detail">Open a market {actionArrow}</a>}</p>}
        </div>
      </section>
      <section id="settlements" aria-labelledby="settlements-title">
        <div className="directory-heading"><div><h2 id="settlements-title">Past settlements</h2>
          <p>See how each market resolved, what BTC did, and who received the payout.</p></div></div>
        <div className="archive-grid">{archive.map((item) => <ArchiveCard key={item.id} item={item} snapshot={snapshots[item.id]} />)}</div>
      </section>
      <MarketExamples />
      <section className="directory-guide" aria-labelledby="guide-title">
        <h2 id="guide-title">How the payout works</h2>
        <ol>
          <li><strong>Pick a side</strong><p>In the Fed market, Side A is BTC up after a cut or down after no cut. Side B takes the opposite view.</p></li>
          <li><strong>Read the move</strong><p>Four price marks before and four after the announcement give the percentage move. The payout calculation caps it at ±3%.</p></li>
          <li><strong>Check the credit</strong><p>Each side’s starting payout is 30 USDC per unit. The move shifts it between sides. A void event or missing proof returns their original deposits.</p></li>
        </ol>
      </section>
    </div>
  </div>;
}
