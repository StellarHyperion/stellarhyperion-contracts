# Check a paid USDC burn before a Stellar release

A messenger mock records the arguments the adapter sends. This example also
checks what Circle actually emits on the Stellar Testnet → Sepolia lane. It runs
each router/adapter pair against the same saved ledger, with a new local sender
and fresh state for each amount. The default build uses Kanatoko's offline replay
feature. The separate Cargo workspace keeps the contracts on their existing SDK.

## Build the two pairs

Use two checkouts with **separate Cargo target directories**. From the baseline
checkout's `soroban` directory, with Stellar CLI 30.0.1 and Rust 1.96.0
(`wasm32v1-none` installed), run

```sh
export CARGO_TARGET_DIR="$PWD/target"
stellar contract build --locked --package hyperion-router --out-dir "$PWD/target/lane"
stellar contract build --locked --package hyperion-adapter-cctp --out-dir "$PWD/target/lane"
export BASELINE="$PWD/target/lane"
```

From the candidate checkout's `soroban` directory in the same shell, run

```sh
export CARGO_TARGET_DIR="$PWD/target"
stellar contract build --locked --package hyperion-router --out-dir "$PWD/target/lane"
stellar contract build --locked --package hyperion-adapter-cctp --out-dir "$PWD/target/lane"
export CANDIDATE="$PWD/target/lane"
cd replay-cctp
```

## Capture once and compare offline

Check the [lane addresses](src/main.rs) against the current deployment first.
Capture reads Testnet and needs a new filename. Keep the JSON local. Fetch
the Rust dependencies once before disconnecting.

```sh
cargo fetch --locked
cargo run --locked --features capture -- lane.json seed-local "$BASELINE"
cargo run --offline --locked -- lane.json seed-local "$BASELINE" "$CANDIDATE"
```

Use `seed-local` for the older lane that predates revisioned mappings. Each
case installs the baseline adapter locally, writes revisions 1 and 2, then
installs the pair under test. Once the network has a revisioned USDC mapping,
use `configured` in both commands with a fresh file to read its revision
without seeding. Only `seed-local` was verified on this deployment. A new
storage read can require a new capture. A missing entry fails offline.

## Check the output

On Testnet ledger 6,525,093 (protocol 30), baseline `9b57cdb` and candidate
`3aa75b6` both produced the following integer values. Compare each printed
Wasm hash with its build output, and check that all four ledger hashes match.

| Sender debit (7 decimals) | Treasury (30 bps) | SAC burn / adapter debit | Circle amount (6 decimals) | Fee budget (7) | Circle max fee (6) |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 3000000 | 9000 | 2991000 | 299100 | 2700000 | 270000 |
| 4000000 | 12000 | 3988000 | 398800 | 1000000 | 100000 |

The runner checks each case against these lane assumptions. It matches the
router nonce to the adapter event, checks the recipient, domain and forwarding
hook, and requires zero retained amount, zero allowance and unchanged router
and adapter balances. Both amounts convert exactly. The maximum fee is a cap.

Sender funds, authorization and code replacements are local. No transaction
is submitted. This checks Stellar-side behavior only. Keep the normal size,
upgrade authorization and destination delivery checks. The local candidate
router was 67,757 bytes, above the 65,536-byte project limit.
