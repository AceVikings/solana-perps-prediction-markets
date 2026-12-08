export const marketExamples = [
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

export function reactionCredits(move: number) {
  const appliedMove = Math.max(-3, Math.min(3, move));
  const shift = 10 * appliedMove;
  return { appliedMove, credits: [[30 + shift, 30 - shift], [30 - shift, 30 + shift]] };
}
