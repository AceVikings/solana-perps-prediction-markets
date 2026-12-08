import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { api, message, type Fill, type Listings, type Market, type TradeAction } from './api';
import { Explorer, OrderBook, Positions, ProofCards, Tape, Ticket, formatTime, marketTitle, status } from './MarketViews';
import { base64, decode64, useWallet } from './wallet';

type Notice = { text: string; error?: boolean; signature?: string };
const addressLabel = (address: string) => `${address.slice(0, 4)}…${address.slice(-4)}`;

export default function App() {
  const connector = useWallet();
  const { wallet } = connector;
  const [listings, setListings] = useState<Listings>();
  const [selected, setSelected] = useState('');
  const [before, setBefore] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<{ key: string; market: Market }>();
  const [readError, setReadError] = useState('');
  const [notice, setNotice] = useState<Notice>();
  const [busy, setBusy] = useState(false);
  const [signatures, setSignatures] = useState<Record<string, string>>({});
  const gate = useRef(false);
  const request = useRef(0);
  const pending = useRef<AbortController | null>(null);
  const walletDialog = useRef<HTMLDialogElement>(null);
  const practice = useRef<HTMLDetailsElement>(null);
  const key = JSON.stringify([selected, wallet?.address, before]);
  const market = loaded?.key === key ? loaded.market : undefined;

  const pick = useCallback((id: string) => {
    const url = new URL(window.location.href);
    if (id) url.searchParams.set('market', id);
    else url.searchParams.delete('market');
    window.history.replaceState(null, '', url);
    setBefore(null);
    setSelected(id);
  }, []);

  const loadMarkets = useCallback(async (wanted?: string) => {
    const result = await api<Listings>('/markets');
    setListings(result);
    const requested = result.markets.find((entry) => entry.id === wanted);
    pick(requested?.id ?? result.markets[0]?.id ?? '');
  }, [pick]);

  useEffect(() => {
    let mounted = true;
    const wanted = new URL(window.location.href).searchParams.get('market') ?? undefined;
    void api<Listings>('/markets').then((result) => {
      if (!mounted) return;
      setListings(result);
      pick(result.markets.find((entry) => entry.id === wanted)?.id ?? result.markets[0]?.id ?? '');
    }).catch((error: unknown) => {
      if (mounted) setNotice({ text: message(error), error: true });
    });
    return () => { mounted = false; };
  }, [pick]);

  const refresh = useCallback(async () => {
    if (!selected) return;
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
        setLoaded({ key, market: next });
      }
    } catch (error) {
      if (index === request.current && !controller.signal.aborted) setReadError(message(error));
    }
  }, [selected, wallet?.address, before, key]);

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
      setNotice({ text: 'Received 75 test USDC and Devnet SOL.', signature: result.signature });
    });
  }

  function newRound(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    void run('Opening a Devnet practice round…', async () => {
      const { id } = await api<{ id: string }>('/round', fields);
      if (practice.current) practice.current.open = false;
      await loadMarkets(id);
      setNotice({ text: 'The new practice round is open for signed orders.' });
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

  const controls = { market, wallet, busy, sign };
  const displayed = readError && !busy ? { text: readError, error: true, signature: notice?.signature } : notice;
  const rounds = listings?.markets.filter((item) => !item.archived) ?? [];
  return <>
    <header className="topbar"><div className="header wrap">
      <a className="wordmark" href="/" aria-label="Countertape">Countertape<span className="mark" aria-hidden="true" /></a>
      <nav aria-label="Main"><a href="#markets">Markets</a><a href="#positions">Positions</a><a href="#replay">Replays</a></nav>
      <div className="account"><span className="network"><i /> Solana Devnet</span>
        <button id="wallet" type="button" onClick={openWallet} disabled={busy}>{wallet ? `${wallet.name} · ${addressLabel(wallet.address)}` : 'Connect wallet'}</button></div>
    </div></header>
    <main>
      <section className="hero wrap" aria-labelledby="page-title">
        <p className="mono eyebrow">Event reaction markets</p>
        <h1 id="page-title">Trade the move<br /><em>after the news.</em></h1>
        <p className="intro">Choose an event, take a view on how prices will react, and set the most you can lose.</p>
        <div className="hero-actions">
          <a href="#markets" className="cta primary">Browse markets <span aria-hidden="true">↗</span></a>
          <a href="#replay" className="cta quiet">Compare past outcomes</a>
        </div>
      </section>
      <section className="catalog" id="markets" aria-labelledby="catalog-title"><div className="wrap">
        <div><p className="mono eyebrow">Solana Devnet</p><h2 id="catalog-title">Reaction markets</h2></div>
        <div className="catalog-list">
          {rounds.map((item) => <button className="catalog-row" key={item.id} type="button"
            aria-pressed={selected === item.id} disabled={busy} onClick={() => {
              pick(item.id);
              document.getElementById('market-detail')?.scrollIntoView();
            }}>
            <span><strong>Fed decision · BTC perpetual</strong><small>{marketTitle(item)}</small></span>
            <span className="mono">View market <span aria-hidden="true">↗</span></span>
          </button>)}
          {rounds.length === 0 && <p className="muted">{listings?.readOnly ? 'Live order entry is offline. Settled Devnet markets are available below.'
            : listings ? 'No practice rounds are listed.' : 'Loading Devnet markets…'}</p>}
          <a className="catalog-row" href="#replay"><span><strong>Settled markets</strong><small>Compare Cut, Hold, flat, down, and refund receipts.</small></span>
            <span className="mono">Browse replays <span aria-hidden="true">↗</span></span></a>
        </div>
      </div></section>
      <section className="market-head wrap" id="market-detail" aria-labelledby="market-title">
        <div><p className="mono eyebrow">Selected market</p><h2 id="market-title">Fed decision · BTC perpetual</h2>
          <p className="muted">A cut lowers the Fed target range’s upper bound. A hold or hike resolves as No Cut.</p></div>
        <aside className="hero-context">
          <div className="hero-status"><span className="signal" /><strong id="phase" data-live={Boolean(market?.open)}>{status(market)}</strong></div>
          <label htmlFor="series" className="mono">MARKET</label>
          <select id="series" value={selected} disabled={busy || !listings} onChange={(event) => pick(event.target.value)}>
            {!listings && <option value="">Loading Devnet markets…</option>}
            {listings?.markets.map((item) => <option key={item.id} value={item.id}>{marketTitle(item)}</option>)}
          </select>
          <div className="time-row"><span>{market ? `Entry cutoff ${formatTime(market.book.cutoff)}` : '—'}</span>
            <button className="quiet" type="button" disabled={busy} onClick={() => selected ? void refresh() : void loadMarkets().catch((error: unknown) => setNotice({ text: message(error), error: true }))}>Refresh</button></div>
          {listings?.operator && <details ref={practice} id="practice"><summary>Start a practice round</summary>
            <form id="new-round" onSubmit={newRound}>
              <label>Test Fed result<select name="outcome"><option value="hold">Hold</option><option value="cut">Cut</option><option value="void">Void</option><option value="missing">Missing proof</option></select></label>
              <label>Test BTC tape<select name="move"><option value="up">Up 2%</option><option value="down">Down 2%</option><option value="flat">Flat</option></select></label>
              <button type="submit" disabled={busy}>Open round</button>
            </form><small>Separate on-chain test feeds provide this round’s market inputs.</small>
          </details>}
        </aside>
      </section>
      <ProofCards market={market} />
      <div className="trade-band"><div className="wrap">
        <p id="notice" className={`notice${displayed?.error ? ' error' : ''}`} role="status" aria-live="polite">{displayed?.text}{displayed?.signature && <> <Explorer label="Transaction" address={displayed.signature} transaction /></>}</p>
        <div className="trading"><div className="market-column"><Tape market={market} /><OrderBook {...controls} /></div>
          <Ticket {...controls} operator={listings?.testFunding ?? listings?.operator} fund={() => void fund()} />
        </div>
        <Positions {...controls} page={before} older={() => setBefore(market?.before ?? null)} latest={() => setBefore(null)} signatures={signatures} lookup={(fill) => void lookup(fill)} />
      </div></div>
      <section id="replay" className="panel replays wrap">
        <div className="heading"><div><p className="mono eyebrow">Verified Devnet receipts</p><h2>The same tape. Two payouts.</h2></div></div>
        <p>Compare confirmed settlements with BTC up 2%, then inspect the flat, down and refund cases.</p>
        <div id="archive" className="flex flex-wrap items-center">{listings?.markets.filter((item) => item.archived).map((item) =>
          <button key={item.id} type="button" className="quiet text-countertape-accent" aria-pressed={selected === item.id} disabled={busy} onClick={() => {
            pick(item.id);
            document.getElementById('market-detail')?.scrollIntoView();
          }}>{item.title}</button>)}</div>
      </section>
    </main>
    <dialog ref={walletDialog} id="wallet-dialog" aria-labelledby="wallet-title">
      <form method="dialog"><button className="quiet close" aria-label="Close wallet chooser">Close</button></form>
      <h2 id="wallet-title">Connect a wallet</h2><p>Use a Solana wallet with Devnet enabled.</p>
      <div id="wallets">
        {wallet && <button type="button" className="quiet" onClick={() => void choose(connector.disconnect)}>Disconnect {wallet.name}</button>}
        {connector.providers.map((provider, index) => <button key={`${provider.name}/${index}`} className="quiet" type="button" onClick={() => void choose(() => connector.connect(provider))}>{provider.name}</button>)}
        {!connector.providers.length && <p className="muted">No Devnet-capable wallet was detected.</p>}
      </div>
      <button id="practice-wallet" className="quiet" type="button" onClick={() => void choose(connector.practice)}>{connector.hasPractice ? 'Reconnect practice wallet' : 'Create a practice wallet'}</button>
      <p className="muted">The practice wallet is for test funds and lives in this tab.</p>
    </dialog>
  </>;
}
