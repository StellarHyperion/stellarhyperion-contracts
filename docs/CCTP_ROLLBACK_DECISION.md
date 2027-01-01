# CCTP local deployment rollback decision example

A worked example for a local or testnet rehearsal. It shows what to collect from two adapter
versions before anyone changes a CCTP link, what stays on record whatever is decided, and why
going back to the old adapter does not recover a transfer. Every value below is synthetic. Nothing
here signs, submits or contacts a network, and it does not authorize a production change.

## The situation

Version A is the adapter the local deployment ran yesterday. Version B is the one running now. A
transfer to the `ethereum` lane misbehaved on B and someone proposes pointing the lane back at A.

## Evidence to collect from both versions

Read the same views on A and on B and put them side by side. The views are read only.

| Evidence | View | Why it matters |
|---|---|---|
| Linked chain, domain and destination caller | `get_link(domain)` | A link decides who may broadcast the message on the far side. |
| Mapping revision and decimals | `mapping_for(...)` | Revisions only go up. A mapping from B is never reinterpreted under A's older revision. |
| Active and retired peer messenger | `peer_messenger(domain)`, `old_peer_messenger(domain)` | Shows which senders each version still trusts and whether an overlap window is open. |
| Pending rotations | `pending_peer_rotation(domain)`, `pending_messenger_rotation` | A queued rotation changes trust when it is applied, not when it is proposed. |
| Lane state | `is_domain_disabled(domain)`, `lane_readiness()` | Tells you whether the lane is open, disabled or not ready. |
| Fee and finality policy | `get_config()` | `max_fee_bps` differs between versions more often than anything else. |
| Executable hash | `node script/stellar/rollback-report.mjs --from A.json --to B.json` | Records the hashes and the authority needed. It cannot certify that going back is safe. |

Example of what a side by side looks like:

| Field | Version A | Version B | Same? |
|---|---|---|---|
| link `ethereum` domain | 0 | 0 | yes |
| destination caller | all zeroes | all zeroes | yes |
| mapping revision | 1 | 2 | **no** |
| `max_fee_bps` | 0 | 5 | **no** |
| retired peer messenger | none | present, window open | **no** |

Any row marked "no" has to be explained before the link changes. In this example the mapping
revision moved from 1 to 2, so A cannot honour a request prepared against revision 2.

## What stays historical

Changing a link does not rewrite what already happened.

- Events already published (`cctp_out`, `cctp_in`, `cctp_fee_out`, `cctp_fee_in`) stay as they
  were. Indexers keep reading them under the rules of the version that wrote them.
- Messages already burned keep the revision, recipient and nonce they were created with. The
  recipient is bound in the hook and cannot be changed in flight.
- Claims already parked in the router stay payable to their recorded recipient, whatever happens
  to the lane or the peer afterwards.
- A retired peer messenger is still accepted until its window closes, then refused with
  `OldMessengerExpired`. Closing the window is not an undo of what it accepted.

## Why a rollback is not automatic recovery

Pointing the lane back at A changes which adapter routes new transfers. It does not do any of these:

- It does not mint or return anything for a burn that has no attestation yet. The transfer is
  still waiting on Circle, and the same message completes or does not complete whichever adapter is
  linked.
- It does not make B's messages readable by A. Old hook versions and older mapping revisions are
  rejected on purpose.
- It does not reopen a lane that `set_domain_disabled` closed. Applying or cancelling a rotation
  never re-enables a disabled domain, so someone has to re-enable it on purpose.
- It does not prove that A's stored state still matches B's. Schema, liabilities, claims and replay
  keys need a review specific to this pair before anyone relies on A again.

Recovery of a stuck transfer goes through the claim and renewal paths described in
`CCTP_FEE_ACCOUNTING.md`, `CCTP_MAPPING_REVISIONS.md` and `CCTP_MESSENGER_ROTATION.md`, not through
the link.

## Decision for this example

Do not roll back. The mapping revision and the fee policy both differ, and A cannot read
revision 2 requests. Disable the lane with `set_domain_disabled`, settle or account for every
in-flight message that used revision 2, then commission a fixed version B with a new revision.
Record the side by side table with the decision so the next person can see what was compared.
