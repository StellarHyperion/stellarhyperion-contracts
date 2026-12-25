# Route retirement checklist for the Soroban router

Use this checklist before retiring a Soroban route or a router deployment that carries it. Capture
the evidence while the contracts are still live and readable. Every step below is read-only: use
`stellar contract invoke ... --send=no` (or RPC simulation) and never sign, queue, execute, pause,
disable, settle, archive, or upgrade anything as part of the capture. Retirement actions are a
separate, reviewed governance change.

Retiring a route stops new use of that route. It does not cancel custody, erase history, or remove
the router's obligation to pay an already parked claim. Keep the completed checklist, the deployment
record, the evidence bundle, and the transaction hashes with the archived deployment record.

## Record the capture context first

Write down the network passphrase, router contract id, router WASM hash, adapter contract ids and
hashes, the latest ledger sequence and its close timestamp, and the operator and capture time. A
value without a ledger/read context is not evidence.

```sh
stellar ledger latest --network "$NETWORK" --output json
stellar contract info hash --contract-id "$ROUTER" --network "$NETWORK"
stellar contract invoke --id "$ROUTER" --network "$NETWORK" --send=no -- get_config
```

Use the same `--network` and contract ids as the deployment record. Do not substitute a historical
record for a live read.

## 1. Capture the final router policy

Read every field and record it verbatim, including unavailable reads as `unavailable`, not as a
default value.

| Area | Read-only view | What to record |
| --- | --- | --- |
| Router policy | `get_config` | `admin`, `guardian`, `treasury`, `fee_bps`, `flow_window_ledgers`, `timelock_delay`, `paused` |
| Pause state | `is_paused` | current pause flag; distinguish paused from uninitialized (`is_paused` returns `true` when config is missing) |
| Storage schema | `get_migration_status` | `current_version`, `target_version`, `migration_pending`, migrated/total transfers and claims |
| Each route | `is_route_enabled`, `get_adapter`, `get_rail_receiver`, `get_route_config` | enabled flag, adapter, rail receiver, route `max_single_transfer` or `null` |
| Each registered token | `get_token` | `decimals`, `flow_limit`, `enabled` |
| Route and destination flow | `flow_available`, `destination_flow_limit`, `effective_destination_flow_limit`, `destination_flow_available`, `quote_routes` | current headroom and ceilings per token/route/destination, plus quote reasons; these views may consume/read flow windows, so record the ledger sequence |
| Outbound counters | `last_out_nonce` | highest assigned outbound nonce |

If the deployment records a route config or token list, cross-check it against the live views. A
value that differs is drift and belongs in the retirement record.

### Adapter policy

Capture each adapter that belongs to the retiring route as well as the router wiring above.

- **CCTP:** `get_config`, `get_link(domain)`, `domain_for(chain)`, `mapping_for(domain, token)`,
  `asset_for(domain, token)`, `is_domain_disabled`, `peer_messenger`,
  `pending_peer_rotation`, `old_peer_messenger`, `pending_messenger_rotation`,
  `old_token_messenger`, and `lane_readiness`.
- **Axelar ITS/GMP:** `get_config`, `get_link(chain)`, `chain_for(axelar_chain)`,
  `is_chain_enabled`, `get_required_note_version`, `get_pending_rotation`,
  `get_destination_capability`, `manager_type_for`, `token_id_for`, `token_for`,
  `rail_flow_limit`, and `peer_coverage` for the lanes being retired.
- **Allbridge:** `get_config`, `get_lane(chain)`, `chain_for(allbridge_chain_id)`,
  `get_asset(token, chain)`, `pool_for(token)`, `rail_open`, `validator_epoch`,
  `legacy_attestation_deadline`, `gas_balance`, and `gas_float_solvency`.

Save the complete JSON result of each view. For lists, record the input that produced each row so a
reviewer can reproduce it.

## 2. Capture pending receipts and timelock actions

The router queue is append-only history: `queue_count` is the highest action id ever assigned, not
the number of actions currently waiting. Enumerate ids `1..=queue_count` with `get_queued(id)`.
Only an explicit `TimelockNotQueued` (contract error code 22) means that an id has already been
resolved. Any other RPC or contract error is an incomplete read: report it as unavailable and retry;
never treat it as an empty queue.

For each id record:

- `queued_at`, `eta`, `expires_at`, and the full `action`;
- whether `get_queued` returned it, or it is resolved;
- the retained payload from `get_action_payload(id)` when the id is resolved;
- the outcome from the immutable audit events (`ActionQueued`, `ActionExecuted`,
  `ActionCancelled`, `ActionAuditRecorded`) and the reason/note if cancelled;
- state using the router rules: `pending` when `now < eta`, `ready` when `eta <= now <= expires_at`,
  `expired` when `now > expires_at`. A cancelled action is terminal for its id even after `eta`.

Also capture pending receipts outside the router queue:

- provider peer/messenger rotations (`pending_peer_rotation`, `pending_messenger_rotation`,
  `get_pending_rotation`, Allbridge pending rotation if a view exposes it) and their `eta`;
- outbound transfer records for the retiring route (`get_transfer(nonce)` for the retained nonces,
  or bounded batches with the explicit checkpoint), including provider references and delivery
  status; do not infer delivery from a Stellar transaction alone;
- replay markers (`was_processed(route, message_id)`) for messages already delivered;
- the deployment record's queued action ids, transaction hashes, activation position, and evidence
  files. Preserve historical queued actions on archived records even when they are resolved.

Do not cancel or execute a pending action to "clean up" before capture. If a governance action is
part of the retirement, record the pre-change snapshot first, then follow the normal timelock
review process.

## 3. Capture outstanding claims and recovery references

Read the claim counter and every claim reference before retirement:

```sh
stellar contract invoke --id "$ROUTER" --network "$NETWORK" --send=no -- claim_count
stellar contract invoke --id "$ROUTER" --network "$NETWORK" --send=no -- audit_claim --id "$ID"
stellar contract invoke --id "$ROUTER" --network "$NETWORK" --send=no -- claim_history --id "$ID"
stellar contract invoke --id "$ROUTER" --network "$NETWORK" --send=no -- get_claim_provenance --id "$ID"
stellar contract invoke --id "$ROUTER" --network "$NETWORK" --send=no -- preview_claim_recipient --id "$ID"
stellar contract invoke --id "$ROUTER" --network "$NETWORK" --send=no -- claim_liability --token "$TOKEN"
```

Prefer `audit_claim` for the claim record because it reads without extending the claim's TTL. For
each claim id record:

- the full original `PendingClaim`: `id`, `recipient`, `token`, `amount`, `route`, `source_chain`,
  `source_nonce`, `created_at`, `settled`;
- `provenance` from `get_claim_provenance(id)`; `null` means a legacy claim without the sidecar,
  not an error and not a reason to hide the claim;
- `claim_history(id)`: `Live`, `Archived`, or `Unavailable`. `Archived` is permanent; `Unavailable`
  inside the counter means the live entry needs RPC restoration; an id above `claim_count` was
  never created;
- `preview_claim_recipient(id)` as diagnostic only (`Eligible`, `MissingTrustline`,
  `Unauthorized`, `Unknown`);
- settlement facts: settled flag, settlement timestamp if recorded, failure reason sidecar
  (`claim_failure_reason`), and whether the claim was archived;
- per-token liability from `claim_liability(token)`: `outstanding`, `custody`, `known`, `solvent`.
  If `known` is false, record liability as unknown, never as zero or solvent.

Also retain the claim audit event references (`ClaimParked`, `ClaimSettled`,
`ClaimPayoutFailureV1`, `ClaimArchived`) and the immutable replay keys for the impacted routes.

## 4. Recovery guarantees that must remain unchanged

Retiring a route, disabling a token, pausing the router, upgrading, migrating storage, or changing
the admin/guardian does not change these guarantees. Do not perform destructive cleanup, do not
delete storage entries, and do not rewrite evidence to make retirement look complete.

1. **Parked claims remain payable.** Funds held for a claim stay bound to the saved `recipient`,
   `token`, and exact `amount`. `settle_claim` and `settle_claims` always pay that saved recipient;
   no operator, replacement route, retirement step, or migration may redirect the payout.
2. **Legacy claims stay readable and settleable.** A missing `ClaimProvenance`, missing settlement
   timestamp, missing failure sidecar, or older schema version never hides or invalidates the
   original claim record. Missing fields are displayed as "not recorded" or `unknown`, never
   guessed.
3. **Restoration preserves the record.** A claim reported `Unavailable` remains payable after the
   entry is restored. Restoration and migration must not recreate an unpaid claim, change its
   amount, or change its recipient.
4. **Archival is permanent and history is retained.** Settled archived claims stay archived
   (`Archived`), not missing and not resurrected. Transfer records, claim records, audit events,
   replay markers, deployment records, and prior evidence remain part of the historical record.
5. **Replay protection remains in force.** A retired route's replay markers and `was_processed`
   outcomes must not be cleared. A replay of an already processed message stays rejected.
6. **Flow and custody accounting remain honest.** Flow windows, liability tracking, and custody
   shortfalls are reported as observed. A retirement or migration must not reset a flow counter to
   hide usage or mark an unknown liability solvent.
7. **Timelock and authority rules remain in force.** Queued actions keep their own id, schedule,
   delay, grace period, and terminal cancellation/execution state. The timelock delay stays within
   its bounds; admin/guardian/timelock roles cannot be bypassed by retirement tooling. An expired
   action requires a new queue action and a full delay.
8. **Retirement does not recover in-flight value.** Disabling a route or retiring a deployment
   does not mint, burn, refund, or reroute a transfer already in flight on the provider. Inbound
   messages accepted by a provider still follow the provider's finality and overlap rules and the
   router's normal delivery or claim path.
9. **Read-only evidence stays read-only.** Checklist captures do not change state. Some views may
   extend TTL as a side effect; record the ledger at read time and use `audit_claim` for claim
   evidence. Never put secret keys, seed phrases, or signer material in the evidence bundle.

## 5. Sign-off

Record the capture result and any open recovery item explicitly:

```text
Network / router        : <network> / <router contract id>
Capture ledger / time   : <ledger sequence> / <UTC ISO 8601>
Captured by             : <operator>
Final policy saved      : yes / no (location)
Pending receipts saved  : yes / no (location)
Target route retired    : <route> (or router)
Outstanding claim ids   : <ids or "none">
Unavailable reads       : <list or "none">
Open recovery items     : <list or "none">
Recovery guarantees     : unchanged (items 1-9 above reviewed)
```

Do not mark retirement complete while any required read is unavailable or any claim is unreviewed.
