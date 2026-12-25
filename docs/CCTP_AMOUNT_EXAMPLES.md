# CCTP burn and mint amount examples

Worked reference fixtures for the Soroban CCTP path. Every number is an exact integer in base
units. Nothing here is rounded, scaled implicitly or inferred, and the examples are documentation
only: they do not change what any contract enforces.

USDC has 7 decimals on Stellar and 6 decimals on the CCTP destination. `1 USDC` is therefore
`10_000_000` Stellar base units and `1_000_000` destination base units.

## Who owns each transition

| Transition | Owner |
| --- | --- |
| Planning input: round down to an amount that survives the decimal change | SDK, using `floor_to_representable` |
| Router fee split and decimal flooring, with the retained remainder | Router, `hyperion_core::amount::compute_quote_breakdown` |
| Exact decimal conversion (refuses inexact amounts) | Router, `convert_decimals_exact` (`AmountNotRepresentable`) |
| Burn of the debited amount and the `fee_budget` ceiling | CCTP adapter (`BurnAccounted`: `source_debit`, `burned`, `retained`) |
| Destination fee deduction (`fee_executed`) | Circle, reported in the attested message |
| Mint of `burned - fee_executed` | Circle's transmitter on the destination (`MintAccounted` inbound) |

## Fixture 1: six-decimal exact amount

A planning input of `10.0000000` USDC (`100_000_000` Stellar units) with no fee.

```json
{
  "requested_amount": 100000000,
  "source_decimals": 7,
  "destination_decimals": 6,
  "retained_dust": 0,
  "destination_amount": 10000000
}
```

The amount divides by `10` with nothing left over, so the router's exact conversion succeeds and
the adapter reports `burned == source_debit` with `retained == 0`.

## Fixture 2: one fee deduction on the destination

A burn of `10.000000` USDC (`10_000_000` destination units) where Circle deducts `0.001000` USDC
from the mint. Values are the attested six-decimal values of the message.

```json
{
  "burn_amount": 10000000,
  "fee_budget": 10000,
  "fee_executed": 1000,
  "minted": 9999000
}
```

Reconcile with `minted + fee_executed == burn_amount` (`9_999_000 + 1_000 == 10_000_000`) and
`fee_executed <= fee_budget <= burn_amount`. The deduction belongs to Circle. The adapter and the
router only record it.

## Fixture 3: nonzero remainder from a mixed-precision planning input

A planning input of `12.3456789` USDC (`123_456_789` Stellar units) with a router fee of `25` bps.

```json
{
  "requested_amount": 123456789,
  "fee_bps": 25,
  "source_decimals": 7,
  "destination_decimals": 6,
  "fee": 308641,
  "net_amount": 123148140,
  "retained_dust": 8,
  "actual_debit": 123456781,
  "destination_amount": 12314814
}
```

Step by step:

1. Fee: `floor(123_456_789 * 25 / 10_000) = 308_641` (router).
2. Net before flooring: `123_456_789 - 308_641 = 123_148_148`.
3. Floor the net to six decimals: `123_148_148 -> 123_148_140`, dropping `8` units (router).
4. `retained_dust = requested - fee - net_amount = 8`. It is not debited.
5. `actual_debit = fee + net_amount = 123_456_781`, and
   `requested_amount == actual_debit + retained_dust`.
6. Destination amount: `123_148_140 / 10 = 12_314_814`.

The remainder is never swallowed: it is reported as `retained_dust` and is not debited.
