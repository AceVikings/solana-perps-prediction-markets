# Eventside

[Open Eventside on Solana Devnet](https://eventside.onrender.com/markets)

## Event Sensitivity

**BTC +2%. Fed cuts. You get 50 USDC. Fed holds. You get 10. Same BTC tape, same position.**

At a rate decision, a BTC perp trader can be right about how the market will react and still lose twice. Buy Cut shares and go long BTC, then watch the Fed hold and BTC fall. A **Cut up / No Cut down** ticket pays for the view the trader actually had. The opposing trader buys **Cut down / No Cut up** if they expect a selloff on a priced-in cut and a rally on a surprise hold. Both choose a dollar loss limit before the release. Neither needs to leave a leveraged BTC position open through it.

## See two dollar limits become one trade

1. **Sign.** On the Fed card, pick one of the two reaction views and enter the most you will risk. Put **34 USDC** on the first view and **25** on the opposite. The card shows **59 of 60** available. Both orders are still open.
2. **Match.** Replace the 25 order with **30**. Now 64 is available. Each wallet immediately gets **2** back, and the fill states **32** and **28** as the exact maximum losses. Anyone can post the opposite view or cross two eligible orders.
3. **Flip.** In the replay, freeze the native BTC perp tape at **+2%**. Move the Fed result from **Cut** to **No Cut**. Watch the **50** and **10** labels swap between the two wallets below the chart. Settle the No Cut path and open its receipt. It shows the first wallet’s **22 USDC loss** and the two source records that selected this payoff. In the missing-proof replay, **32 / 28** returns to the original wallets.

| Net to the first trader after risking 32 | BTC up 2% | BTC down 2% |
|---|---:|---:|
| **Cut** | **+18** | −22 |
| **No Cut** | −22 | **+18** |

Each percentage point of BTC perp movement is worth 10 USDC before price, up to a 3% move. An event share can move a row up or down. A separate perp keeps the same slope in both rows. This ticket reverses the slope. You could reproduce it with two separately margined conditional legs. Their combined worst-case backing is **120 USDC**. Knowing only one branch can pay lets this match require **60**.

## Open the two market facts from the receipt

Phoenix’s BTC order book and native Fed/CPI prediction markets show both parts of this workflow already trade on Solana. The ticket reuses a qualifying prediction market’s own account and a compatible perp market’s own timestamped mark records. Before moving funds, the match reads the actual event account and rejects trades if it already finalized, even when the displayed book is stale. At settlement, one Solana transaction verifies the event and mark records against the original market addresses and credits both wallets. The receipt links to both independent sources and the USDC credits. The next eligible Fed or CPI card can reuse the same order and receipt experience. [Phoenix BTC perpetual](https://www.phoenix.trade/markets/BTC) · [Solana Fed and CPI markets](https://oraclemarkets.app/?tab=economics) · [Solana program-owned accounts](https://solana.com/docs/core/accounts) · [Solana transactions](https://solana.com/docs/core/transactions)

---

## Trade on Solana Devnet

Eventside trades use Devnet collateral. The order books cover the Fed decision, U.S. inflation, U.S. jobs, and the spot Bitcoin ETF launch. Historical markets label the original event date separately from their Devnet order cutoff. Their receipts link the original release, the BTC perpetual mark-price archive, and the on-chain source records. A mainnet series requires a qualifying native Fed-cut market and a BTC perpetual market with canonical mark history.

### How do I use it?

1. Open **Markets** and choose a market with orders available. Each market shows its entry cutoff, the two reaction views and the eligible orders. **Past settlements** shows completed markets and their receipts.
2. Connect a Solana wallet with Devnet enabled or choose **Create browser wallet**. Use **Get Devnet funds** when available to verify wallet ownership and receive collateral and SOL for network fees.
3. Pick one of the two reaction views, enter your whole-unit quantity, maximum loss per unit and expiry, then review the total reserve and sign. The order book shows eligible offers by loss limit and confirmed publication order.
4. When two orders cross, the page shows both exact matched maximum losses and the refunds. In the one-unit example, **34 + 25** stays open at **59 of 60**. Cancel the 25 order and replace it with 30. Either trader or another signer can cross the pair. Each wallet gets 2 back, and the fill locks **32 / 28**.
5. Open **Positions** to view or cancel unfilled orders, release expired reserves, and inspect matched trades. Once the required proofs arrive, use **Settle fill** and sign. The receipt shows the event outcome, the selected BTC marks and both wallet credits. A void or missing-proof settlement returns the retained deposits.

Verified browser journey on Devnet. One wallet received 75 Devnet USDC, signed an order that reserved 34, and signed its cancellation. The available balance moved from 75 to 41 and returned to 75. [Funding](https://explorer.solana.com/tx/DyM1YRRhq9wbyGNTe6zBXMeQk8nLRndAN3AE3EqHJ9jecXXy2P4KxT5dVWUhv8rqRb9XDxjnCKAVC4UNL1KT5zP?cluster=devnet) · [Place order](https://explorer.solana.com/tx/3tuVwtMTQKNbuLtRFQPi4g6GnfNdTLt6CmfTEEvodptskyAmV7wtFy9gJZF7zNvJ1hF2G6sSqffGzbSES54tPfy1?cluster=devnet) · [Cancel order](https://explorer.solana.com/tx/3LKUirAdvfuYqkWNZw2PZheBkJzyHTsD5oDGKDrigncfdReAFWBQu5PGxHBtCGbR2S7mSbU6kNiEYuUr6uBXEfJh?cluster=devnet)

### What are past settlements?

These markets completed on Solana Devnet. Amounts are shown in Devnet USDC in the order **Cut up / No Cut down**, then **Cut down / No Cut up**. For the refund rows, the BTC move describes the source tape and each wallet receives its retained deposit.

| Fed event outcome | BTC perp move | Credits or refunds | Public receipt |
| --- | ---: | --- | --- |
| Cut | +2% | 50 / 10 credited | [Settlement](https://explorer.solana.com/tx/4qSTBvj274rWVU4SaKBVDgGkAbyh9x4Zy6SabNaNBYzUyhL3W7pdx6kGQSXNm9BC5qwWiTT5s9DVHo267H2AmKoA?cluster=devnet) |
| No Cut | +2% | 10 / 50 credited | [Settlement](https://explorer.solana.com/tx/5Xsd2nr1L1eRTWjL5xUf6c6YGn35pLr4AFosAiwZZMkK13NKnp2SAMwjzbCwvNyXc9iLHjUCxpnEJtduPizo1fDr?cluster=devnet) |
| Cut | −2% | 10 / 50 credited | [Settlement](https://explorer.solana.com/tx/3yx8CaqjNw2v1C9LSMGCAjibUNg3kdmaCAGPdDrP7ZRsayN43EssLgL83MFLn9dYNjKrQhvda59KxNqb8xoGrUtP?cluster=devnet) |
| No Cut | 0% | 30 / 30 credited | [Settlement](https://explorer.solana.com/tx/4ZVdyRuvDCo4PLaeYMe2Re64oAkV8KJXQga3kVy63BiLmFzFRZ2AwsgQ3kritWFyTeW7c4udH6Mis2LPgvKFVNSq?cluster=devnet) |
| Event source void | +2% source tape | 32 / 28 refunded | [Settlement](https://explorer.solana.com/tx/yTaGafMZev5vjNyMHSBuGeThowDd7DKEn9t6wwGRre4ELJ1dJSYJUVbEKEBQwVSzuugUJcQrTiyabj1rcTjY1cT?cluster=devnet) |
| Event proof deadline elapsed | +2% source tape | 32 / 28 refunded | [Settlement](https://explorer.solana.com/tx/5Fm3MPv3KQ2crhe45CF9f9JiyLLozLAsgoKEPVXwAkA8KGay6RGzoo6M96MaifCGJxATg7pS6V4Gv8rFExtRHWSk?cluster=devnet) |

Two browser wallets also funded, matched and settled the U.S. inflation market. With CPI below 3.0% and BTC perpetual marks up 1.36%, the fill credited **43.577533** and **16.422467** Devnet USDC. [Inflation receipt](https://eventside.onrender.com/markets?market=5ZpeGLg9VGoi7s3CquEu7Lroer9hiTfz9ki6nhjPuTW4) · [Settlement transaction](https://explorer.solana.com/tx/61USTMN8Y7QsUdFzXs6qVSUem73KqudUjAKo2KSSvMWBzqLd8yvGAAWzyZ95GUk5cygdtDr9TZ77hKGK415XQmFq?cluster=devnet)

### Why can the same +2% BTC move give different payouts?

The event determines which direction each side bought. Before fees, a +2% move shifts 20 Devnet USDC from one side’s 30-unit starting credit to the other. Side A receives the extra credit on Cut, and Side B receives it on No Cut. The credits flip from **50 / 10** to **10 / 50**. Side A has the same 32 Devnet USDC deposit in both examples, so its net moves from **+18** to **−22**.

### Can I lose more than the match cap?

The matched deposit fixes the maximum trading loss. For the 34 and 30 limits, Side A can lose at most 32 Devnet USDC and Side B at most 28. The program escrows 60 per matched unit. Each side’s credit is bounded from 0 to 60 per unit, and the position requires no later margin. Wallet transaction fees are paid separately in Devnet SOL.

### Main-track judging questions

The main track asks whether people would actually use the product. It considers the user and problem, the working end-to-end flow, the reason to build on Solana and execution quality. [Official main-track judging criteria](https://hackathons.solana.com/hackathons/perps-and-prediction-markets#judging)

**Who would use this and what problem does it solve?** BTC perp traders who have a view on the market’s reaction to a Fed decision can express both branches in a single bounded position. Someone who expects a rally on a cut and a selloff on a hold can commit their loss limit before the announcement and know the exact trading loss once filled.

**Which end-to-end flow works today?** Two independent browser wallets signed and managed their orders on Solana Devnet, replaced the 25 limit with 30, crossed and settled the matched fill. No Cut with BTC up 2% credited the wallets 10 and 50 Devnet USDC. The six settled markets above cover both sides of the +2% comparison, flat and down tapes, and both refund paths. [Browser-signed settlement](https://explorer.solana.com/tx/GzyPGWNoVwqmdeUnia9XXGMokxKoyspHmECDDsypaCDXboxg24HzPNhpyaELgPMG4d8rP9EzyRbkvnLpMWkC38U?cluster=devnet)

**Why does this belong on Solana?** A single transaction can read the independent source records, enforce the fill terms and credit two wallets together. The on-chain order book gives either trader or an independent signer the same right to cross eligible orders and submit settlement evidence. The published receipt gives both traders a common record of the decision and transfers.

**What shows execution quality?** The flow confirms a non-cross at 59, the exact refund and retained deposits at 64, the 50/10 to 10/50 payout reversal, and flat, void and deadline behavior. Settlement records the eight eligible BTC observations and pays each fill once. The interface exposes the cutoff, wallet confirmation and the trade’s receipt.

### Architecture

| Part | Role |
| --- | --- |
| Browser frontend | Shows markets, price windows, orders, exact loss previews, positions and receipts. The wallet signs orders and other trader actions in the browser. |
| API | Reads confirmed market state, prepares transactions for wallet review and relays a transaction after verifying the wallet signature against the reviewed message. |
| Durable market state | Retains the market directory and published round metadata so readers can recover the same market after a reload. Solana records order quantities, fills, custody and credits. |
| Independent sources | An on-chain record supplies the event outcome, and a second record supplies the BTC perpetual marks. Historical markets publish original release and price archive references alongside the Devnet records. |
| Solana settlement program | Enforces loss-limit priority and cutoff, escrows the matched deposits, checks the pinned source records and releases both credits or refunds atomically. A terminal receipt guards against duplicate payouts. |

## Local verification

From the repository root, run:

```sh
cargo test --workspace --locked
npm --prefix frontend ci
npm --prefix frontend run build
npm --prefix backend ci
npm --prefix backend run check
```

See the [settlement specification](docs/event-sensitivity-spec.md) for the order, escrow and receipt rules.
