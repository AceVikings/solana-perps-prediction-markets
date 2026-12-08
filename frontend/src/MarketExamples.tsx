import { useState } from 'react';

const examples = [
  {
    name: 'Inflation report',
    asset: 'BTC',
    question: 'Does the inflation reading come in below the published forecast?',
    outcomes: ['Below forecast', 'At or above forecast'],
  },
  {
    name: 'Spot SOL ETF decision',
    asset: 'SOL',
    question: 'Is the spot SOL ETF approved by the decision deadline?',
    outcomes: ['Approved by deadline', 'No approval by deadline'],
  },
  {
    name: 'Ethereum upgrade',
    asset: 'ETH',
    question: 'Does the network upgrade activate by the agreed deadline?',
    outcomes: ['Activates by deadline', 'Misses deadline'],
  },
] as const;

const moves = [-4, -2, 0, 2, 4];
const percent = (move: number) => `${move > 0 ? '+' : move < 0 ? '−' : ''}${Math.abs(move)}%`;

export function MarketExamples() {
  const [eventIndex, setEventIndex] = useState(0);
  const [move, setMove] = useState(2);
  const example = examples[eventIndex];
  const appliedMove = Math.max(-3, Math.min(3, move));
  const shift = 10 * appliedMove;
  const credits = [[30 + shift, 30 - shift], [30 - shift, 30 + shift]];

  return <section id="examples" aria-labelledby="examples-title">
    <div className="directory-heading"><div><h2 id="examples-title">Market examples</h2>
      <p>Apply the same payout rule to different events. These hypothetical markets are for exploring payouts.</p></div></div>
    <div className="example-grid">
      <fieldset className="example-events">
        <legend className="mono">Choose an event</legend>
        {examples.map(({ name, asset }, index) =>
          <label className="example-option" key={name}>
            <input type="radio" name="example-event" checked={index === eventIndex} onChange={() => setEventIndex(index)} />
            <span><strong>{name}</strong><small>{asset} perpetual</small></span>
          </label>)}
      </fieldset>
      <div className="example-results">
        <h3>{example.question}</h3>
        <fieldset className="example-moves">
          <legend className="mono">{example.asset} perpetual move</legend>
          <div className="example-move-options">{moves.map((value) => <label className="example-option" key={value}>
            <input type="radio" name="example-move" checked={value === move} onChange={() => setMove(value)} />
            <span>{percent(value)}</span>
          </label>)}</div>
        </fieldset>
        <p className="example-cap">{move === appliedMove ? 'Payouts use a ±3% cap.'
          : `The ${percent(move)} move counts as ${percent(appliedMove)} for payout.`}</p>
        <p className="sr-only" aria-live="polite">{`${example.asset} ${percent(move)}. ${example.outcomes[0]} pays ${credits[0][0]} USDC to Side A. ${example.outcomes[1]} pays ${credits[1][0]} USDC to Side A.`}</p>
        <table className="example-credits">
          <caption className="mono">USDC credits per matched unit</caption>
          <thead><tr><th scope="col">Event outcome</th><th scope="col">Side A</th><th scope="col">Side B</th></tr></thead>
          <tbody>
            {example.outcomes.map((outcome, index) => <tr key={outcome}>
              <th scope="row">{outcome}<small>Side A benefits if {example.asset} {index === 0 ? 'rises' : 'falls'}</small></th>
              <td>{credits[index][0]}</td><td>{credits[index][1]}</td>
            </tr>)}
          </tbody>
        </table>
      </div>
    </div>
  </section>;
}
