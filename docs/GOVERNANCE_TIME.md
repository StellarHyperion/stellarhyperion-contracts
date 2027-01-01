# Governance ledger time and UTC

The Soroban router compares timelock actions against ledger close time, not against a local
workstation clock and not against ledger sequence. This page explains how a reported `ReadyAt`
value relates to UTC, how much tolerance polling needs, and when a timestamp belongs to a local
simulation rather than an executable network action.

## Where governance time comes from

`timelock.rs` reads `env.ledger().timestamp()` when an action is queued and when it is executed.
Soroban ledger timestamps are whole Unix seconds since `1970-01-01T00:00:00Z`; that is directly
UTC. The values are unsigned 64-bit seconds, so an ISO 8601 UTC instant such as
`2026-10-28T14:07:05.000Z` and the integer `1793196425` denote the same instant.

For an action queued at `queued_at` with the configured `timelock_delay`:

```text
eta        = queued_at + timelock_delay
expires_at = eta + GRACE_PERIOD          (GRACE_PERIOD = 604800 seconds, 7 days)
```

The delay itself is bounded by `MIN_TIMELOCK_DELAY` (3600 seconds) and `MAX_TIMELOCK_DELAY`
(2592000 seconds). The router reports `eta` as the earliest execution time and `expires_at` as the
last execution time. Its rules are inclusive at both boundaries:

| Condition | State | Execute result |
| --- | --- | --- |
| `now < eta` | `Pending` | `TimelockNotReady` |
| `eta <= now <= expires_at` | `Ready` | executable by the admin |
| `now > expires_at` | `Expired` | `TimelockExpired`; requeue with a new delay |

One second before `eta` is still early. One second after `expires_at` is already expired. Ledger
sequence and flow-window length are separate quantities; a flow window is measured in ledgers,
while governance delays and `ReadyAt` are measured in ledger-close seconds. `created_ledger` on a
transfer record is the sequence number and `created_at` is its timestamp; do not interchange them.

## Interpreting a reported ReadyAt value

`ReadyAt` is the operator-facing name for an action's `eta`. It is the earliest ledger close time at
which the action can be executed. It is not an automatic execution time, not a promise that the
admin has broadcast anything, and not a deadline.

When reading evidence or tool output:

- A bare integer or decimal string such as `"1793196425"` is Unix seconds in UTC.
- An ISO 8601 value ending in `Z` (or carrying an explicit offset) converts directly to Unix
  seconds. Contract values are whole seconds; evidence uses `.000Z`. A value with subsecond
  precision or no timezone is not an exact contract `eta`: report the format mismatch and do not
  silently round it or guess a local timezone.
- `allActionsReadyAt` in deployment evidence is an aggregate convenience value: the latest `eta`
  among the recorded queued actions, rendered as UTC ISO 8601. It is not the per-action `eta` and
  does not say that every action executed.
- For an individual action, use that action's `eta` (and `expires_at`). Recompute
  `eta - queued_at` and compare it with the current `get_config().timelock_delay`; if it differs,
  re-read the queue and config instead of editing the reported time.

For example, the recorded paid-ITS evidence lists four queued actions:

| Id | `queued_at` (UTC) | `eta` / ReadyAt (UTC) | `expires_at` (UTC) |
| --- | --- | --- | --- |
| 1 | 2026-10-28T13:05:15Z | 2026-10-28T14:05:15Z | 2026-11-04T14:05:15Z |
| 2 | 2026-10-28T13:06:05Z | 2026-10-28T14:06:05Z | 2026-11-04T14:06:05Z |
| 3 | 2026-10-28T13:06:55Z | 2026-10-28T14:06:55Z | 2026-11-04T14:06:55Z |
| 4 | 2026-10-28T13:07:05Z | 2026-10-28T14:07:05Z | 2026-11-04T14:07:05Z |

The evidence's `allActionsReadyAt` is `2026-10-28T14:07:05.000Z` (Unix `1793196425`), the maximum
of the four `eta` values. Action 1 was eligible at `14:05:15Z`; waiting for the aggregate time
before acting on action 1 is safe but later than necessary. Conversely, seeing the aggregate time
does not authorize action 4 before the ledger close time actually reaches its own `eta`.

## Polling tolerances

Ledger close time advances only when a ledger closes, roughly every five seconds on Stellar. An
RPC response can describe an older ledger, and a local machine clock can differ from the network's
consensus time. Use these rules:

1. Read the latest closed ledger's sequence and close time from the network (for example the
   `latestLedgerCloseTime` returned by ledger fetch/RPC). Report that ledger sequence and UTC close
   time next to every `ReadyAt` observation. Do not use the workstation clock as the authority.
2. Poll no faster than one ledger close interval. A poll cadence of one to three close intervals,
   about 5 to 15 seconds, is sufficient and avoids retrying inside the same ledger.
3. Allow a tolerance of at least one ledger close interval (about 5 seconds) when comparing an
   independently reported wall-clock time or a cached RPC observation with `eta`, and retry a stale
   read for up to about two close intervals (about 10 seconds). This tolerance is for deciding
   whether a read is stale or a poll is due; it never lowers `eta` or extends `expires_at`.
4. Execution eligibility always uses the ledger close time of the ledger that will include the
   transaction. If the close time is still below `eta`, wait for a later ledger. A transaction
   submitted near `eta` may be included in the next ledger whose close time is at or after `eta`;
   never schedule solely by wall-clock estimate and assume it landed in the same ledger.
5. If a cache or report claims Ready long after polling should have observed a close time at or
   above `eta`, re-read `get_queued(id)`, `get_config()`, and the latest ledger before acting. Fail
   closed (report `unavailable`) if the close time or action read cannot be obtained; absence of a
   read is not proof of readiness.

## Local simulated timestamp versus executable network action

A local simulation can use any timestamp the test or simulator supplies. It proves only how the
contract code behaves at that simulated time. It is not an executable network action.

| Context | Source of timestamp | Persists state / spends funds | Meaning |
| --- | --- | --- | --- |
| Soroban test host (`Env`, `World`) | Test ledger timestamp, initially `1_700_000_000` and changed by `advance_time` or `set_timestamp` | No real ledger; test harness only | Unit-test behavior at chosen second, including exact `eta`/`expires_at` boundaries |
| Offline fixtures (`propose.mjs` `ledgerTimestamp`) | Fixture field such as `"1700000000"` | No; pure planner input | Deterministic diff/planning example, not live chain state |
| `stellar contract invoke ... --send=no` or `--is-view` | RPC simulation context for the latest ledger; no signature or submission | No; returns simulated result/footprint/preflight | Read-only view or preflight; may succeed at a simulated time and still not execute |
| Signed `execute_action` transaction on the network | Consensus ledger close time when the transaction is included | Yes, only when signed and included | The sole executable network action; requires `eta <= close <= expires_at`, admin auth, and emits `ActionExecuted` + audit metadata |

Therefore:

- A successful local simulation after setting the test timestamp to `eta` is not evidence that a
  network action is executable now, nor that it happened. Do not copy a simulated success into an
  operator status as "executed".
- `stellar contract invoke ... --is-view -- execute_action` in `execute.sh` is only an early
  preflight: it checks maturity and authorization before signing. The script then submits a signed
  transaction and records its transaction hash and activation position. Local simulation success
  alone never advances the phase.
- A real action changes state only after a signed transaction is included in a closed ledger whose
  timestamp satisfies `eta <= close time <= expires_at`. Confirm the transaction hash, the ledger
  close time, and the executed audit event/configuration change. `get_action_payload(id)` alone
  cannot say whether a resolved action was executed or cancelled; the audit event does.
- A reported `ReadyAt` or a local simulated timestamp never substitutes for the network close
  time. If the network ledger close time is before `eta`, `TimelockNotReady` is the correct result
  even when a local clock or simulation says otherwise.
