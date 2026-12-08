# Run the Event Sensitivity demo

The browser replay compares the Cut and No Cut receipts with the same +2% BTC tape. Use **Reserve**, **Match**, and **Settle** to advance at your own pace. **Refresh** rereads the programs’ accounts. The CLI and the opt-in browser signing mode use two separate test wallets.

```bash
npm --prefix demo ci --ignore-scripts
npm --prefix demo run replay
```

Open `http://127.0.0.1:4173`. The replay reads Solana Devnet by default. With `EVENT_DEMO_NETWORK=local`, it reads the local validator and uses the local replay data from the CLI.

For public RPC throttling, set `EVENT_DEMO_RPC=https://rpc.magicblock.app/devnet` before running the CLI or browser server. The client checks that any custom endpoint shares the official Devnet genesis before opening test keys.

## Build a fresh test deployment

Tested tools include Solana CLI 4.0.0, platform-tools 1.53, Node 22, and Rust 1.96 for host tests. Devnet enables the sBPFv3 requirement for new programs. The program accepts the two demo source IDs embedded at build time. The following commands create their keys along with the payer and trader keys in an ignored directory. Reuse an existing directory to retain your Devnet program IDs.

```bash
export EVENT_DEMO_DIR="$PWD/.context/devnet"
mkdir -p "$EVENT_DEMO_DIR"
chmod 700 "$EVENT_DEMO_DIR"
for name in payer first second event mark market event-buffer mark-buffer market-buffer; do
  file="$EVENT_DEMO_DIR/$name-keypair.json"
  if ! test -f "$file"; then
    solana-keygen new --silent --no-bip39-passphrase -o "$file"
  fi
done
export EVENT_DEMO_PROGRAM="$(solana-keygen pubkey "$EVENT_DEMO_DIR/event-keypair.json")"
export MARK_DEMO_PROGRAM="$(solana-keygen pubkey "$EVENT_DEMO_DIR/mark-keypair.json")"
cargo build-sbf --arch v3 --workspace --sbf-out-dir target/deploy-v3 -- --locked
```

Fund the dedicated payer with Devnet SOL. The two source deployments use the same small binary under separate program IDs. At series creation, the test event publisher signs the immutable configuration. On-chain order and settlement paths only accept the declared account owners and exact source addresses.

```bash
for name in event mark market; do
  binary=event_sensitivity_demo_source
  if test "$name" = market; then binary=event_sensitivity_market; fi
  solana --url devnet --keypair "$EVENT_DEMO_DIR/payer-keypair.json" program deploy \
    --use-rpc --program-id "$EVENT_DEMO_DIR/$name-keypair.json" \
    --buffer "$EVENT_DEMO_DIR/$name-buffer-keypair.json" "target/deploy-v3/$binary.so"
done
```

Solana recommends Devnet for application development. It currently rejects legacy executable formats for new program deployments. [Solana clusters](https://solana.com/developers/docs/references/clusters) · [sBPFv3 deployment requirement](https://solana.com/es/upgrades/sbpfv3-programs)

## Run a trade

```bash
npm --prefix demo run demo -- all hold up
npm --prefix demo run demo -- status hold up
```

`all` prepares a new series and SPL test mint, then submits two signed orders, tests the 59 USDC non-cross, cancels and replaces the second order, crosses the pair, and waits for settlement. It prints transaction links, checks both wallet credits and the vault balance, and attempts a second settlement to verify the program rejects it.

Run `all cut up` for the opposite Fed result with the same percentage move. Use `all missing up` for a deadline refund, `all void up` for an explicit void, `all hold flat` for neutral credits, or `all cut down` for a BTC selloff on Cut. The browser can read all six recordings.

The final BTC checkpoint is **nine minutes after the announcement**. Use `prepare`, `match`, and `finish` to run the stages separately. Start matching before the fixed cutoff. The publisher submits the terminal event during the configured proof window. `status` reads recorded chain state. The SPL test mint is issued by the demo and uses six decimals.

## Sign from the browser

```bash
EVENT_DEMO_LEAD_SECONDS=300 npm --prefix demo run demo -- prepare hold up
EVENT_DEMO_WRITE=1 npm --prefix demo run replay
```

In the browser’s **Fed holds** case, choose trader A, **Cut up / No Cut down**, one unit and a limit of 34. As trader B, sign the opposite view with a limit of 25. Cancel trader B’s order and sign a replacement at 30. The card shows both maximum losses before the cross. Select **Cross eligible orders** before the cutoff. After the announcement, refresh and use **Publish test event**. Use **Settle shown fill** after the final checkpoint. The signing mode requires your prepared local metadata and test keys, accepts requests from the loopback page, and leaves the default public-receipt viewer read-only.

## Local validator

Build using the same source IDs with `--arch v0 --sbf-out-dir target/deploy` for Solana CLI 4.0.0’s local validator. Run this in a separate terminal with the same `EVENT_DEMO_DIR` value.

```bash
solana-test-validator --ledger "$EVENT_DEMO_DIR/local-ledger" \
  --mint "$(solana-keygen pubkey "$EVENT_DEMO_DIR/payer-keypair.json")" \
  --bpf-program "$EVENT_DEMO_DIR/event-keypair.json" target/deploy/event_sensitivity_demo_source.so \
  --bpf-program "$EVENT_DEMO_DIR/mark-keypair.json" target/deploy/event_sensitivity_demo_source.so \
  --bpf-program "$EVENT_DEMO_DIR/market-keypair.json" target/deploy/event_sensitivity_market.so
EVENT_DEMO_NETWORK=local npm --prefix demo run demo -- all void up
```

The same order, SPL escrow, and settlement instructions run on both clusters. The external demo source programs let you choose the event result and price path. Source qualification for any live series is tracked in the [build plan](build-plan.md).

## Devnet deployment

| Program | Devnet account |
| --- | --- |
| Event Sensitivity book and escrow | [HEm9WA9…gqva](https://explorer.solana.com/address/HEm9WA9cVtc2UMwxXGQJEmqVByyAuZZctpMnhH8fgqva?cluster=devnet) |
| Fed decision test feed | [CUPoiDh…bcMx](https://explorer.solana.com/address/CUPoiDhuffFBxA4vWyJWvJQKvCRvkdhUGgfk3bM1bcMx?cluster=devnet) |
| BTC mark test feed | [GgrQAQc…5HTcbS](https://explorer.solana.com/address/GgrQAQcVPSTqEYdv1fZ5Yr4bwfyZisVUpySieo9HTcbS?cluster=devnet) |

The downloaded market executable matched the built sBPFv3 file. Its SHA-256 is `2f5a8331435156a5943025c3def83aac8924b2fd39ace12caa45414d556de774`. The two test feed programs have separate owners and program IDs, with upgrade authority on the dedicated test payer.

### Verified receipts

Each replay used a single unit with 32 and 28 test USDC deposited. The Devnet program credited both wallets in one settlement transaction and rejected a second settlement attempt.

| Case | Credits to the two traders | Devnet evidence |
| --- | --- | --- |
| Fed Cut, BTC +2% | 50 / 10 | [Settlement](https://explorer.solana.com/tx/4qSTBvj274rWVU4SaKBVDgGkAbyh9x4Zy6SabNaNBYzUyhL3W7pdx6kGQSXNm9BC5qwWiTT5s9DVHo267H2AmKoA?cluster=devnet) |
| Fed Hold, BTC +2% | 10 / 50 | [Settlement](https://explorer.solana.com/tx/5Xsd2nr1L1eRTWjL5xUf6c6YGn35pLr4AFosAiwZZMkK13NKnp2SAMwjzbCwvNyXc9iLHjUCxpnEJtduPizo1fDr?cluster=devnet) |
| Fed Hold, BTC flat | 30 / 30 | [Settlement](https://explorer.solana.com/tx/4ZVdyRuvDCo4PLaeYMe2Re64oAkV8KJXQga3kVy63BiLmFzFRZ2AwsgQ3kritWFyTeW7c4udH6Mis2LPgvKFVNSq?cluster=devnet) |
| Fed Cut, BTC −2% | 10 / 50 | [Settlement](https://explorer.solana.com/tx/3yx8CaqjNw2v1C9LSMGCAjibUNg3kdmaCAGPdDrP7ZRsayN43EssLgL83MFLn9dYNjKrQhvda59KxNqb8xoGrUtP?cluster=devnet) |
| Missing event proof at deadline | 32 / 28 refunded | [Settlement](https://explorer.solana.com/tx/5Fm3MPv3KQ2crhe45CF9f9JiyLLozLAsgoKEPVXwAkA8KGay6RGzoo6M96MaifCGJxATg7pS6V4Gv8rFExtRHWSk?cluster=devnet) |
| Explicit source void, signed from the browser | 32 / 28 refunded | [Settlement](https://explorer.solana.com/tx/yTaGafMZev5vjNyMHSBuGeThowDd7DKEn9t6wwGRre4ELJ1dJSYJUVbEKEBQwVSzuugUJcQrTiyabj1rcTjY1cT?cluster=devnet) |

The replay’s committed manifest contains public account addresses and transaction signatures. It loads without test wallets or local setup records.
