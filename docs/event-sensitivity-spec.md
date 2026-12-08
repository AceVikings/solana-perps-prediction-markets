# Event Sensitivity specification

## Trade the reaction from the Fed card

A BTC trader expects the perp to rally on a rate cut and sell off if there is no cut. They cannot express both halves by buying a Cut share and opening a BTC long. On No Cut with BTC down, both would lose even though the trader was right about the reaction. On the event card they choose **Cut up / No Cut down**, then name the most USDC they will risk. A trader who believes a cut is priced in can choose **Cut down / No Cut up**, and enter their own risk limit. Each parks at most that amount for this meeting. Matching converts the two limits into one bounded position and a fixed price. Neither trader opens a leveraged BTC position or posts margin after the fill. The same workflow can reopen for the next Fed meeting or scheduled CPI release. [Native Fed and CPI markets](https://oraclemarkets.app/?tab=economics)

### End-to-end demo

- **Take both sides.** The first wallet commits a risk limit of **34**. A **25** opposite order stops at **59 of 60 USDC** and cannot trade. Replace it with **30**. The card shows both limits, releases **2 to each wallet**, and combines **32 and 28** in one escrow. Both wallets see exact maximum loss before the releases occur. The original signed limits bound those losses.
- **Move one fact.** Draw the BTC perp tape at **+2%** and hold its line in place. On **Cut**, the first and second wallet receive **50 and 10**. Toggle only to **No Cut**, and they receive **10 and 50**. Settle the second scenario and expand its receipt to the event decision, two perp mark windows, and USDC credits. A separate replay with missing evidence refunds **32 and 28**. A valid flat price tape settles **30 and 30**. Scenario controls alter replay fixtures.

| First trader’s net on 32 deposited | BTC up 2% | BTC down 2% |
|---|---:|---:|
| Cut | **+18** | −22 |
| No Cut | −22 | **+18** |

For the first trader, an up move pays 40 more than a down move on Cut and 40 less on No Cut. A separate event share can change a row’s total, but a separately bought perp cannot change slope between rows. Custom conditional legs could recreate all four payoffs. Under identical worst-loss collateral rules, each stand-alone leg needs 60 total. In the joint order, only one branch can pay, and the pair shares 60. [Conditional asset markets precedent](https://docs.butter.markets/user-guide/how-to-trade)

## Matching loss-limit orders

**Series.** Pin the Solana event and perp program IDs and exact market accounts, event criterion, BTC reference exposure of 1,000 USDC per unit, ±3% return cap, USDC mint, announcement timestamp, entry cutoff and proof deadlines. Cut means the final decision lowered the target range’s upper bound. A finalized hold or hike means No Cut. The first launch is one qualifying Fed-cut market and one BTC perp.

**Orders.** Each wallet signs series, direction, whole-unit quantity, maximum USDC loss per unit, expiry and nonce. The order reserves the stated loss limit for each unit. Acknowledge the offer and display the amount already reserved, exact expiry, and remaining depth. The highest loss limit on each side has priority, then confirmed publication order. Either trader or an independent caller can cross the best compatible pair, without a privileged dealer. The same rule applies to a professional maker. Unfilled orders can be canceled or expire with their unused funds released.

**Cross.** Each whole unit can lose a maximum gross of 30 on either side. Let L and R be the first and second orders’ reserved limits per unit, each from 0 to 60. Only match if L+R≥60. Split the surplus L+R−60 equally, round the first refund down to the USDC unit of precision, and credit the exact remainder to the second. The positions retain deposits of L minus its refund and R minus its refund. For 34 and 30, the 4 surplus is split 2 and 2. Deposits sum to 60, stay within each trader's signed maximum, and encode a 2 USDC price paid by the first trader on valid settlement. Handle multiple units at the same per-unit calculation, using only the overlapping quantity. Consume matching quantities and move the deposits and refunds in the same transaction. An order owner cannot fill its own opposite order. The cross reads the pinned event account’s open state and rejects stale orders after the fixed entry cutoff or source finalization. If the latest orders no longer cross, leave both available balances and order quantities unchanged.

## Pay out the marked reaction

The first trader’s gross gain is 1,000 USDC times the BTC perp’s pre-to-post return after clipping at ±3%, multiplied by +1 on Cut and −1 on No Cut. Valid payouts are 30 plus gross and 30 minus gross. Round the first payout once and transfer the exact remainder to the second. The profits subtract their own matched deposits. A flat valid move gives 30 to each side, retaining the price effect. Void or missing proof returns the matched deposits. The payoff measures a reaction window, which can include unrelated news.

The event proof is the separately traded native Solana market’s terminal outcome in its own program account. The perp proof uses its venue’s program-owned canonical mark history at T−9, −8, −7, −6 minutes and T+6, +7, +8, +9 minutes. Pin the first indexed checkpoint at each anchor with a previous observation before the anchor and chosen time no more than 15 seconds after it. Divide the post-window mean by the pre-window mean and subtract one to find the return. Only launch series where both sources expose the required history and immutable definitions.

Anyone can present both proofs to finalize both USDC claims in one Solana transaction. Mark the trade paid exactly once. Expose a receipt linking the two source accounts, anchor observations, winning row and column, and USDC credits. A deadline refund uses the stored 32/28 matched deposits even if the other market never resolves. Reading the independently owned native programs means a source market’s new status takes effect at matching and settlement without waiting for downstream prices, exchange APIs or bridges. [Solana accounts and program ownership](https://solana.com/docs/core/accounts) · [Atomic settlement](https://solana.com/docs/core/transactions)
