# Soroban router read examples

These examples inspect the deployed router through Stellar Testnet RPC. Every command uses
`--send=no`, so it simulates a read and does not sign or submit a transaction. Set the contract
IDs and the public address of an existing testnet account for the CLI simulation source.
Replace all three placeholders; no secret key is needed:

```sh
export ROUTER="C..."
export TOKEN="C..."
export STELLAR_ACCOUNT="G..."
```

The `stellar contract invoke` CLI reads the router's Soroban specification and encodes each named
argument using its declared type. In the examples below, route tags are `u32` values (`0` CCTP,
`1` Axelar ITS, `2` Axelar GMP, `3` Allbridge), claim IDs are `u64`, amounts are signed `i128`
base units, and decimal counts are `u32`.

## Route checks

Check whether a route is enabled and whether it supports the paid dispatch entrypoint:

```sh
stellar contract invoke --id "$ROUTER" --network testnet --send=no -- \
  is_route_enabled --route 0

stellar contract invoke --id "$ROUTER" --network testnet --send=no -- \
  supports_paid_route --route 0
```

Inspect the configured adapter, rail receiver, and route policy for the same route:

```sh
stellar contract invoke --id "$ROUTER" --network testnet --send=no -- \
  get_adapter --route 0

stellar contract invoke --id "$ROUTER" --network testnet --send=no -- \
  get_rail_receiver --route 0

stellar contract invoke --id "$ROUTER" --network testnet --send=no -- \
  get_route_config --route 0
```

Replace `0` with another route tag when checking a different rail. These are observations only;
they do not enable, disable, configure, or dispatch a route.

## Fee and destination quotes

Request quotes for all routes using a token amount in its source decimal base. This example uses
`1000000000` source units and `6` destination decimals (the native USDC representation on the
configured EVM destinations):

```sh
stellar contract invoke --id "$ROUTER" --network testnet --send=no -- \
  quote_routes --token "$TOKEN" --amount 1000000000 --destination_decimals 6
```

To include the exact destination-chain policy in the quote, pass the optional Soroban `String`
value as a plain argument. Use the router's canonical destination (`sepolia`), not a rail's
provider-specific alias:

```sh
stellar contract invoke --id "$ROUTER" --network testnet --send=no -- \
  quote_routes_for_destination \
  --token "$TOKEN" \
  --amount 1000000000 \
  --destination_decimals 6 \
  --destination_chain sepolia
```

Each returned `RouteQuote` includes `gross_amount`, `fee`, `net_amount`,
`destination_amount`, `flow_available`, `available`, and a refusal `reason` when the route cannot
currently dispatch. `quote_routes` and `quote_routes_for_destination` never move funds.

For a precondition-bound transfer, obtain the route fingerprint separately. It is a 32-byte value
that can be placed into `OutboundPreconditions.quote_fingerprint` by a client; this read does not
create or submit those preconditions:

```sh
stellar contract invoke --id "$ROUTER" --network testnet --send=no -- \
  quote_fingerprint --route 0 --token "$TOKEN" --destination_decimals 6
```

## Recovery and claim inspection

Use a decimal `u64` claim ID to inspect its current lifecycle, saved payout record, source
provenance, and recipient eligibility:

```sh
export CLAIM_ID=1

stellar contract invoke --id "$ROUTER" --network testnet --send=no -- \
  claim_history --id "$CLAIM_ID"

stellar contract invoke --id "$ROUTER" --network testnet --send=no -- \
  audit_claim --id "$CLAIM_ID"

stellar contract invoke --id "$ROUTER" --network testnet --send=no -- \
  get_claim_provenance --id "$CLAIM_ID"

stellar contract invoke --id "$ROUTER" --network testnet --send=no -- \
  preview_claim_recipient --id "$CLAIM_ID"
```

`claim_history` distinguishes `Live`, `Archived`, and `Unavailable`. `audit_claim` is the
read-only evidence view and does not extend the claim's TTL. `preview_claim_recipient` is only a
best-effort diagnostic; settlement remains the source of truth.

To compare all tracked liabilities for a token with the router's current token balance, run:

```sh
stellar contract invoke --id "$ROUTER" --network testnet --send=no -- \
  claim_liability --token "$TOKEN"

stellar contract invoke --id "$TOKEN" --network testnet --send=no -- \
  balance --id "$ROUTER"
```

These recovery commands inspect state only. They do not settle a claim, transfer tokens, restore
storage, or grant recovery authority.
