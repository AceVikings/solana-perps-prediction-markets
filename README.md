# Event Sensitivity

**BTC rises 2%. If the Fed cuts, you receive 50 USDC. If the Fed holds, you receive 10. Same BTC tape, same position.**

A trader who expects BTC to rally on a rate cut and fall on a hold or hike takes **Cut up / No Cut down**. The other trader takes **Cut down / No Cut up**. Each commits a maximum loss in USDC. A fill creates a cash-settled position with a fixed maximum loss and requires no later margin.

In the approved example, limits of 34 and 25 USDC leave both orders open. At 34 and 30, each trader gets 2 USDC back and the remaining **32 and 28** fund a single trade. Its payout depends on the Fed result and BTC perp mark movement together.

| First trader’s net after the 32 USDC deposit | BTC up 2% | BTC down 2% |
| --- | ---: | ---: |
| Cut | +18 USDC | −22 USDC |
| No Cut | −22 USDC | +18 USDC |

A verified flat move pays 30 USDC to each. A void returns the retained deposits of 32 and 28.

## Demo

The Solana program holds SPL test collateral, crosses signed orders by price-time priority, and settles or refunds both traders atomically. Independent on-chain test feeds supply the Fed outcome and BTC marks. The first live series requires a qualifying native Solana Fed-cut market and a BTC perp with program-owned canonical mark history.

The demo CLI signs and submits the example transactions. The browser compares the receipts with the BTC tape held in view. Its opt-in test mode can also submit real orders with the two local test wallets.

- [Approved specification](docs/event-sensitivity-spec.md)
- [Build plan and acceptance checks](docs/build-plan.md)
- [Build and run the test-cluster demo](docs/demo.md)

Run the Rust tests with `cargo test --workspace --locked`.
