import { useCallback, useEffect, useRef, useState, type FormEvent, type MouseEvent } from 'react';
import { api, message, type Fill, type Listings, type Market, type TradeAction } from './api';
import { HowItWorks } from './HowItWorks';
import { MarketDirectory, marketHref } from './MarketDirectory';
import { Explorer, MarketFacts, OrderBook, Positions, ReferenceLinks, SettlementSummary, Tape, Ticket, formatMarketTime, marketTitle, status } from './MarketViews';
import { base64, decode64, useWallet } from './wallet';

type Notice = { text: string; error?: boolean; signature?: string };
const name = 'Eventside';
const addressLabel = (address: string) => `${address.slice(0, 4)}…${address.slice(-4)}`;

export default function App() {
  const connector = useWallet();
  const { wallet } = connector;
  const [listings, setListings] = useState<Listings>();
  const [listingError, setListingError] = useState('');
  const [location, setLocation] = useState(() => new URL(window.location.href));
  const [before, setBefore] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<{ id: string; key: string; market: Market }>();
  const [readError, setReadError] = useState('');
  const [notice, setNotice] = useState<Notice>();
  const [busy, setBusy] = useState(false);
  const [signatures, setSignatures] = useState<Record<string, string>>({});
  const gate = useRef(false);
  const request = useRef(0);
  const pending = useRef<AbortController | null>(null);
  const walletDialog = useRef<HTMLDialogElement>(null);
  const practice = useRef<HTMLDetailsElement>(null);
  const wanted = location.searchParams.get('market');
  const detail = Boolean(wanted || ['#market-detail', '#positions'].includes(location.hash));
  const settlements = ['#settlements', '#replay'].includes(location.hash);
  const directory = ['/markets', '/markets/'].includes(location.pathname) || location.hash === '#markets' || settlements;
  const selected = detail && listings
    ? wanted ?? listings.markets.find((item) => !item.archived)?.id ?? listings.markets[0]?.id ?? ''
    : '';
  const missingMarket = Boolean(wanted && listings && !listings.markets.some((item) => item.id === wanted));
  const key = JSON.stringify([selected, wallet?.address, before]);
  const market = loaded?.key === key ? loaded.market : undefined;
  const view = loaded?.id === selected ? loaded.market : undefined;
  const reference = view?.reference ?? listings?.markets.find((item) => item.id === selected)?.reference;
  const orderEntryOpen = Boolean(view?.open && !view.archived);
  const receipt = view && !orderEntryOpen ? view.fills.find((fill) => fill.settlement !== 'Pending') : undefined;
  const hasLockedFills = view && BigInt(view.book.fillReserves) > 0n;
  const marketAnchorReady = Boolean(location.hash && view);

  const navigate = useCallback((href: string, replace = false) => {
    const url = new URL(href, window.location.origin);
    if (url.href === window.location.href) return;
    if (replace) window.history.replaceState(null, '', url);
    else window.history.pushState(null, '', url);
    setBefore(null);
    setLocation(url);
  }, []);

  function follow(event: MouseEvent<HTMLElement>) {
    if (!(event.target instanceof Element)) return;
    const link = event.target.closest<HTMLAnchorElement>('a[href]');
    if (!link || link.target || link.origin !== window.location.origin || event.defaultPrevented
      || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    if (link.href === window.location.href && link.hash) return;
    event.preventDefault();
    navigate(link.href);
  }

  useEffect(() => {
    function restore() {
      setBefore(null);
      setLocation(new URL(window.location.href));
    }
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, []);

  useEffect(() => {
    document.title = detail ? `Market · ${name}` : directory ? `Markets · ${name}` : name;
    const frame = window.requestAnimationFrame(() => {
      if (location.hash && location.hash !== '#markets') {
        const anchor = document.getElementById(settlements ? 'settlements' : location.hash.slice(1));
        if (anchor) {
          anchor.scrollIntoView();
          if (anchor.id === 'how-it-works') document.getElementById('how-title')?.focus({ preventScroll: true });
          return;
        }
      }
      window.scrollTo(0, 0);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [location, detail, directory, settlements, marketAnchorReady]);

  const loadMarkets = useCallback(async (signal?: AbortSignal) => {
    try {
      const result = await api<Listings>('/markets', undefined, signal);
      if (signal?.aborted) return;
      setListings(result);
      setListingError('');
    } catch (error) {
      if (signal?.aborted) return;
      setListingError(message(error));
      throw error;
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    if (directory || detail) void loadMarkets(controller.signal).catch(() => {});
    return () => controller.abort();
  }, [directory, detail, loadMarkets]);

  const refresh = useCallback(async () => {
    if (!selected || missingMarket) return;
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    const index = ++request.current;
    const query = new URLSearchParams({ id: selected });
    if (wallet?.address) query.set('wallet', wallet.address);
    if (before) query.set('before', before);
    try {
      const next = await api<Market>(`/market?${query}`, undefined, controller.signal);
      if (index === request.current && !controller.signal.aborted) {
        setReadError('');
        setLoaded({ id: selected, key, market: next });
      }
    } catch (error) {
      if (index === request.current && !controller.signal.aborted) setReadError(message(error));
    }
  }, [selected, wallet?.address, before, key, missingMarket]);

  useEffect(() => {
    setReadError('');
    void refresh();
    const timer = window.setInterval(() => {
      if (!gate.current && !document.hidden) void refresh();
    }, 7_000);
    return () => { window.clearInterval(timer); pending.current?.abort(); request.current++; };
  }, [refresh]);

  async function run(progress: string, action: () => Promise<void>) {
    if (gate.current) return;
    gate.current = true;
    setBusy(true);
    setNotice({ text: progress });
    try { await action(); }
    catch (error) { setNotice({ text: message(error), error: true }); }
    finally { gate.current = false; setBusy(false); }
  }

  const openWallet = () => walletDialog.current?.showModal();
  async function sign(action: TradeAction) {
    if (!wallet) { openWallet(); return; }
    const owner = wallet;
    await run('Review the transaction in your wallet…', async () => {
      const draft = await api<{ id: string; transaction: string }>('/draft', { market: selected, wallet: owner.address, ...action });
      const signed = await owner.signTransaction(decode64(draft.transaction));
      if (connector.current.current?.address !== owner.address) throw new Error('Wallet changed before submission.');
      setNotice({ text: 'Waiting for Devnet confirmation…' });
      const result = await api<{ signature: string; confirmed: boolean }>('/submit', { id: draft.id, transaction: base64(signed) });
      if (action.action === 'settle' && result.confirmed) {
        const fill = market?.fills.find((item) => item.number === action.number);
        if (fill) setSignatures((current) => ({ ...current, [fill.address]: result.signature }));
      }
      await refresh();
      setNotice({ signature: result.signature, text: result.confirmed ? 'Confirmed on Devnet.' : 'Submitted to Devnet. Check the signature before retrying.' });
    });
  }

  async function fund() {
    if (!wallet?.signMessage) return;
    const owner = wallet;
    const signMessage = wallet.signMessage;
    await run('Verify this wallet to receive Devnet funds…', async () => {
      const request = { wallet: owner.address, market: selected };
      const challenge = await api<{ nonce: string; message: string }>('/challenge', request);
      const signature = await signMessage(new TextEncoder().encode(challenge.message));
      if (connector.current.current?.address !== owner.address) throw new Error('Wallet changed before requesting funds.');
      const result = await api<{ signature: string }>('/fund', { ...request, nonce: challenge.nonce, signature: base64(signature) });
      await refresh();
      setNotice({ text: 'Received 75 Devnet USDC and SOL for network fees.', signature: result.signature });
    });
  }

  function newRound(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    void run('Opening market…', async () => {
      const { id } = await api<{ id: string }>('/round', fields);
      if (practice.current) practice.current.open = false;
      await loadMarkets();
      navigate(marketHref(id), true);
      setNotice({ text: 'Market open for orders.' });
    });
  }

  async function lookup(fill: Fill) {
    const query = new URLSearchParams({ id: selected, number: fill.number });
    try {
      const { signature } = await api<{ signature: string | null }>(`/settlement?${query}`);
      if (signature) setSignatures((current) => ({ ...current, [fill.address]: signature }));
      else setNotice({ text: 'The explorer has the fill account. Transaction history is unavailable from this RPC.' });
    } catch (error) { setNotice({ text: message(error), error: true }); }
  }

  async function choose(connect: () => void | Promise<void>) {
    try { await connect(); }
    catch (error) { setNotice({ text: message(error), error: true }); }
    finally { walletDialog.current?.close(); }
  }

  const controls = { market: readError ? undefined : market, wallet, busy, sign };
  const displayed = readError && !busy ? { text: readError, error: true, signature: notice?.signature } : notice;
  return <>
    <header className="topbar" onClick={follow}><div className="header wrap">
      <a className="wordmark" href="/"><img src="/eventside.png" width="25" height="25" alt="" />{name}<span className="mark" aria-hidden="true" /></a>
      <nav aria-label="Main"><a href="/markets" aria-current={directory && !detail ? 'page' : undefined}>Markets</a>
        <a href={selected ? marketHref(selected, '#positions') : '/markets#positions'}>Positions</a>
        {!directory && !detail && <a href="/#how-it-works">How it works</a>}
        <span className="mobile-network mono"><span className="network-chain">Solana </span>Devnet</span></nav>
      <div className="account"><span className="network"><i /> Solana Devnet</span>
        <button id="wallet" type="button" onClick={openWallet} disabled={busy}>{wallet ? `${wallet.name} · ${addressLabel(wallet.address)}` : 'Connect wallet'}</button></div>
    </div></header>
    <main onClick={follow}>
      {!detail && notice?.error && <p className="notice error wrap" role="status">{notice.text}</p>}
      {!directory && !detail && <><section className="hero wrap" aria-labelledby="page-title">
        <p className="mono eyebrow">Event reaction markets</p>
        <h1 id="page-title">Trade the move<br /><em>after the news.</em></h1>
        <p className="intro">Choose an event, take a view on how prices will react, and set the most you can lose.</p>
        <div className="hero-actions">
          <a href="/markets" className="cta primary">Browse markets <span aria-hidden="true">↗</span></a>
          <a href="/#how-it-works" className="cta quiet">How it works <span aria-hidden="true">↓</span></a>
        </div>
      </section><HowItWorks /></>}
      {directory && !detail && <MarketDirectory listings={listings} error={listingError} refresh={() => void loadMarkets().catch(() => {})} />}
      {detail && <nav className="wrap detail-back" aria-label="Market navigation"><a href="/markets">← All markets</a>
        {view && !view.archived && <a href="#positions">Market positions <span aria-hidden="true">↓</span></a>}
      </nav>}
      {detail && missingMarket && <section className="wrap"><h1>Market unavailable</h1><p>Check the shared link or choose another market.</p></section>}
      {detail && !missingMarket && <>
      <section className="market-head wrap" id="market-detail" aria-labelledby="market-title">
        <div><p className="mono eyebrow">BTC perpetual{reference && ' · Historical event'}</p><h1 id="market-title">{reference?.title ?? 'Fed decision'}</h1>
          {reference ? <p>{reference.question} <span className="market-reference-time">Original event · {formatMarketTime(reference.releasedAt)}</span></p>
            : orderEntryOpen && <p>Trade how BTC responds to a rate cut, hold, or hike.</p>}</div>
        <div className="market-context">
          <p className="market-state" data-open={orderEntryOpen}><i aria-hidden="true" /><strong id="phase" data-live={orderEntryOpen}>{status(view)}</strong></p>
          {view && orderEntryOpen && <p className="market-cutoff"><span>Orders close</span> <time dateTime={new Date(Number(view.book.cutoff) * 1_000).toISOString()}>{formatMarketTime(view.book.cutoff)}</time></p>}
        </div>
      </section>
      <div className="trade-band"><div className="wrap">
        <p id="notice" className={`notice${displayed?.error || listingError ? ' error' : ''}`} role="status" aria-live="polite">{displayed?.text ?? listingError}{displayed?.signature && <> <Explorer label="Transaction" address={displayed.signature} transaction /></>}</p>
        {view && orderEntryOpen && <div className="trading">
          <Ticket key={selected} {...controls} reference={reference} operator={market?.testFunding ?? listings?.testFunding ?? listings?.operator} fund={() => void fund()} connect={openWallet} />
          <OrderBook {...controls} market={view} busy={busy || !controls.market} />
        </div>}
        {view && !orderEntryOpen && !view.archived && (hasLockedFills || !receipt) && <p className="closed-info">{hasLockedFills
          ? view.canSettle ? 'Matched trades can now settle or refund. Review your options in Market positions.' : 'Order entry is closed. Matched trades are waiting for settlement evidence.'
          : 'This market is closed to new orders. You can still manage unfilled orders below.'}</p>}
        {view && receipt && <SettlementSummary market={view} fill={receipt} signature={signatures[receipt.address]} lookup={(fill) => void lookup(fill)} />}
        {view && <Positions {...controls} market={view.archived ? view : controls.market} expand={location.hash === '#positions'} page={before}
          older={() => setBefore(market?.before ?? null)} latest={() => setBefore(null)} signatures={signatures} lookup={(fill) => void lookup(fill)} connect={openWallet} />}
        {!view && (listingError || readError) && <button className="quiet" type="button" onClick={() => selected ? void refresh() : void loadMarkets().catch(() => {})}>Retry market data</button>}
        <details className="panel market-details"><summary>Market data and rules <span aria-hidden="true">+</span></summary>
          <div className="market-settings">
            <label htmlFor="series">Switch market<select id="series" value={selected} disabled={busy || !listings} onChange={(event) => navigate(marketHref(event.target.value, location.hash), true)}>
              {!listings && <option value="">Loading Devnet markets…</option>}
              {listings?.markets.map((item) => <option key={item.id} value={item.id}>{marketTitle(item)}</option>)}
            </select></label>
            <button className="quiet" type="button" disabled={busy} onClick={() => selected && !listingError ? void refresh() : void loadMarkets().catch(() => {})}>Refresh</button>
          </div>
          {reference ? <>
            <p className="muted">This Devnet round follows an already published event. It uses one-minute BTCUSDT perpetual mark-price candles, sampling the opening marks 9–6 minutes before and 6–9 minutes after the original event. Those samples are published at the corresponding offsets on the Devnet clock. The payout caps the move at ±3%.</p>
            <div className="receipt-links"><ReferenceLinks reference={reference} /></div>
          </> : <p className="muted">A cut lowers the Fed target range’s upper bound. A hold or hike resolves as No Cut. BTC’s price move uses four marks before and four after the decision, capped at ±3% for payout.</p>}
          {view && <><MarketFacts market={view} /><Tape market={view} /></>}
        </details>
        {listings?.operator && <details ref={practice} id="practice" className="panel market-details"><summary>Open a market</summary>
          <form id="new-round" onSubmit={newRound}>
            <label>Fed decision input<select name="outcome"><option value="hold">Hold</option><option value="cut">Cut</option><option value="void">Void</option><option value="missing">Missing proof</option></select></label>
            <label>BTC mark input<select name="move"><option value="up">Up 2%</option><option value="down">Down 2%</option><option value="flat">Flat</option></select></label>
            <button type="submit" disabled={busy}>Open market</button>
          </form>
        </details>}
      </div></div>
      </>}
    </main>
    <dialog ref={walletDialog} id="wallet-dialog" aria-labelledby="wallet-title">
      <form method="dialog"><button className="quiet close" aria-label="Close wallet chooser">Close</button></form>
      <h2 id="wallet-title">Connect a wallet</h2><p>Use a Solana wallet with Devnet enabled.</p>
      <div id="wallets">
        {wallet && <button type="button" className="quiet" onClick={() => void choose(connector.disconnect)}>Disconnect {wallet.name}</button>}
        {connector.providers.map((provider, index) => <button key={`${provider.name}/${index}`} className="quiet" type="button" onClick={() => void choose(() => connector.connect(provider))}>{provider.name}</button>)}
        {!connector.providers.length && <p className="muted">No Devnet-capable wallet was detected.</p>}
      </div>
      <button id="practice-wallet" className="quiet" type="button" onClick={() => void choose(connector.practice)}>{connector.hasPractice ? 'Reconnect browser wallet' : 'Create browser wallet'}</button>
      <p className="muted">Your browser wallet stays in this tab and uses Solana Devnet.</p>
    </dialog>
  </>;
}
