import { useState } from 'react';
import { marketExamples, reactionCredits } from './market-examples';
import './how-it-works.css';

const events = [
  { name: 'Fed rate decision', asset: 'BTC', outcomes: ['Fed cuts', 'Fed holds'] },
  ...marketExamples,
] as const;
const move = 2;
const deposit = 32;
const { credits } = reactionCredits(move);
const receipts = ['/markets?market=cut', '/markets?market=hold'];

export function HowItWorks() {
  const [eventIndex, setEventIndex] = useState(0);
  const [outcomeIndex, setOutcomeIndex] = useState(0);
  const { asset, outcomes } = events[eventIndex];
  const [yourCredit, otherCredit] = credits[outcomeIndex];
  const net = yourCredit - deposit;
  const signedNet = net >= 0 ? `+${net}` : `−${Math.abs(net)}`;

  return <section id="how-it-works" className="how-band" aria-labelledby="how-title">
    <div className="wrap how-grid">
      <div className="how-intro">
        <h2 id="how-title" tabIndex={-1}>How it works</h2>
        <p>Trade how an asset reacts to an event, with a loss limit you set before the news.</p>
      </div>
      <section className="how-payout" aria-labelledby="how-payout-title">
        <div className="how-payout-head">
          <h3 id="how-payout-title">See the payout flip</h3>
          <span className="mono">USDC per matched unit</span>
        </div>
        <label className="how-event" htmlFor="how-event"><span>Event example</span>
          <select id="how-event" value={eventIndex} onChange={(event) => setEventIndex(Number(event.target.value))}>
            {events.map(({ name }, index) => <option key={name} value={index}>{name}</option>)}
          </select>
        </label>
        <div className="how-move">
          <div><b>{asset} perpetual</b><p>Same price move in both outcomes</p></div>
          <strong>+{move}%</strong>
        </div>
        <fieldset className="how-outcome">
          <legend>Switch the event outcome</legend>
          <div className="how-options">
            {outcomes.map((outcome, index) => <label key={outcome}>
              <input type="radio" name="how-outcome" checked={index === outcomeIndex} onChange={() => setOutcomeIndex(index)} />
              <span>{outcome}</span>
            </label>)}
          </div>
        </fieldset>
        <p className="how-view">Your side backs {asset} <strong>up</strong> if the outcome is “{outcomes[0]}” and <strong>down</strong> if it’s “{outcomes[1]}”.</p>
        <dl className="how-credits">
          <div><dt>You receive</dt><dd>{yourCredit}</dd></div>
          <div><dt>Other side receives</dt><dd>{otherCredit}</dd></div>
        </dl>
        <div className="how-credit-bar" aria-hidden="true"><span style={{ width: `${yourCredit / (yourCredit + otherCredit) * 100}%` }} /></div>
        <div className="how-net"><span>Your net after {deposit} USDC deposited</span><strong data-loss={net < 0}>{signedNet} USDC</strong></div>
        <p className="sr-only" aria-live="polite">{outcomes[outcomeIndex]}. You receive {yourCredit} USDC. Your net is {signedNet} USDC.</p>
        <a className="how-link" href={eventIndex === 0 ? receipts[outcomeIndex] : '/markets#examples'}>
          {eventIndex === 0 ? 'View the Devnet settlement' : 'Try more price moves'} <span aria-hidden="true">↗</span>
        </a>
      </section>
      <ol className="how-steps">
        <li><h3>Pick a reaction</h3><p>Choose an event and how you expect the asset to move in both outcomes. One side backs BTC up on a rate cut and down on a hold or hike. The other side backs the reverse.</p></li>
        <li><h3>Set your loss limit</h3><p>Sign before the cutoff. Opposing orders can match when their limits add up to at least 60 USDC per unit. With limits of 34 and 30, each side gets 2 USDC back. Your maximum trading loss is 32 USDC.</p></li>
        <li><h3>Settle from Positions</h3><p>The event outcome sets which direction favors your side. The price move sets how much you receive. Verify both in the receipt. If either proof misses its deadline, you get your matched deposit back.</p></li>
      </ol>
    </div>
  </section>;
}
