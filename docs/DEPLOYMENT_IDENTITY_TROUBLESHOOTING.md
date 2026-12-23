# Deployment Identity Troubleshooting Matrix

This matrix covers the four common deployment-identity failure and ambiguity modes when running
read-only registry verification (`script/stellar/verify-registry.mjs`), archive verification
(`packages/protocol/scripts/verify-archive.mjs`), and offline evidence checks.

All examples below use pinned, sanitized placeholder values and read-only commands. None of these
checks sign or submit transactions, and a passing read-only check does not prove public-network
finality.

## Quick Matrix

| Scenario | Primary Signal | Exit Code | Root Cause | First Read-Only Check |
| --- | --- | --- | --- | --- |
| Network mismatch | `snapshot must name the selected network`, `unknown selected registry chain`, or `network.*` `drift` | `2` (error) or `1` (drift) | Snapshot `network` or `networkPassphrase` does not match `--network` / selected registry | `verify-registry.mjs` with explicit `--network` and `--revision` |
| Stale archive | `archive differs from a clean SDK build` (`changed`/`missing`/`extra`) or `drift` against pinned `git:<sha>` | `1` | Packed `.tgz` or local `dist/` was built from a different commit than the selected revision | `npm run verify:archive -- <archive.tgz>` |
| Absent optional chain | `state: "unknown"`, `healthy: false`, or `unknown selected registry chain <chain>` | `1` (`unknown`) or `2` (unknown chain) | Optional chain/rail is omitted, `{ "status": "unavailable" }`, or not in the selected registry | `verify-registry.mjs` and inspect `.results[]` where `state == "unknown"` |
| Local fixture | `evidenceOrigin: "recorded-read-only-observations"` or `recordedFixtureGeneratedAt: "unknown-historical-date"` | `0` or `1` | Input is a recorded/local fixture rather than live RPC, or lacks a recorded generation time | Inspect `.observationProvenance` and `.evidenceOrigin` in `verify-registry.mjs` output |

---

## 1. Network Mismatch

### What happens

- **Chain key mismatch**: `--network` does not match `live.network` in the snapshot, causing
  `verify-registry.mjs` to exit `2` with `verify-registry: snapshot must name the selected network`.
- **Passphrase or rail-name mismatch**: `live.network` matches `--network`, but
  `live.networkPassphrase`, `live.axelarName`, or `live.cctpDomain` differs from the selected
  registry commit. `verify-registry.mjs` marks those fields `drift`, sets `healthy: false`, and
  exits `1`.
- **Case sensitivity**: Stellar passphrases, `G...` accounts, `C...` contract IDs, and Axelar chain
  names compare case-sensitively; casing differences are reported as `drift`.

### Pinned sanitized example

Command:

```sh
node script/stellar/verify-registry.mjs \
  --live /tmp/sanitized-wrong-network.json \
  --network stellar-testnet \
  --revision git:0000000000000000000000000000000000000001
```

Sanitized input (`/tmp/sanitized-wrong-network.json`):

```json
{
  "network": "stellar-testnet",
  "networkPassphrase": "Public Global Stellar Network ; September 2015",
  "axelarName": "stellar",
  "cctpDomain": 27,
  "tokens": [],
  "providers": {}
}
```

Observed output excerpt (`exit 1`):

```json
{
  "registryRevision": "git:0000000000000000000000000000000000000001",
  "evidenceOrigin": "recorded-read-only-observations",
  "network": "stellar-testnet",
  "results": [
    {
      "field": "network.passphrase",
      "state": "drift",
      "live": "Public Global Stellar Network ; September 2015",
      "expected": "Test SDF Network ; September 2015"
    }
  ],
  "healthy": false
}
```

### Recommended read-only checks

1. Verify the target commit exists locally:
   ```sh
   git rev-parse --verify 0000000000000000000000000000000000000001^{commit}
   ```
2. Re-run `verify-registry.mjs` with the matching `--network` and `--revision`:
   ```sh
   node script/stellar/verify-registry.mjs \
     --live path/to/snapshot.json \
     --network stellar-testnet \
     --revision git:<full-40-char-sha>
   ```
3. When checking proposal plans against a deployment manifest, run `script/stellar/propose.mjs` in
   fixture/read-only mode so network passphrase guards are evaluated without signing.

---

## 2. Stale Archive

### What happens

- `packages/protocol` packs into a release `.tgz` with an accompanying `.manifest.json` recording
  `sourceRevision`, `archiveSha256`, and per-file SHA-256 digests.
- If an operator or downstream consumer uses an archive built from an earlier commit (or with stale
  `dist/` artifacts), `verify-archive.mjs` exits `1` and prints `changed`, `missing`, or `extra`
  file digests relative to a clean build of the current checkout.
- `verify-registry.mjs` intentionally ignores `packages/protocol/dist` and compiles
  `packages/protocol/src` directly from `git:<40-char-sha>`, so comparing a live snapshot against a
  stale archive's assumptions shows up as `registrySourceSha256` / `drift` divergence.

### Pinned sanitized example

`verify-archive.mjs` failure when `dist/index.js` inside the `.tgz` came from an older commit:

```sh
cd packages/protocol
npm run verify:archive -- /tmp/hyperion-protocol-stale.tgz
```

Observed stderr (`exit 1`):

```text
changed dist/index.js: expected 1111111111111111111111111111111111111111111111111111111111111111, got 2222222222222222222222222222222222222222222222222222222222222222
archive verification failed: archive differs from a clean SDK build
```

### Recommended read-only checks

1. Compare the archive byte-for-byte against a clean build of the checked-out commit:
   ```sh
   cd packages/protocol && npm run verify:archive -- path/to/hyperion-protocol.tgz
   ```
2. Verify clean browser and server consumer compilation/resolution from the packed archive:
   ```sh
   cd packages/protocol && npm run verify:archive -- path/to/hyperion-protocol.tgz
   ```
3. Check the archive manifest's `sourceRevision` matches the pinned `git:<40-char-sha>` passed to
   `script/stellar/verify-registry.mjs`.

---

## 3. Absent Optional Chain

### What happens

- **Optional or gated chain not yet in registry**: Passing an unknown chain key to `--network`
  exits `2` with `verify-registry: unknown selected registry chain <network>`.
- **Optional rail or provider field unavailable in snapshot**: If a chain exists in the selected
  registry (e.g. `stellar-testnet`), but the snapshot omits an expected rail/provider field or
  records `{ "status": "unavailable" }`, `verify-registry.mjs` marks each missing field as
  `state: "unknown"`, sets `healthy: false`, and exits `1`. Unavailable reads never pass as
  healthy.

### Pinned sanitized example

Sanitized input (`/tmp/sanitized-absent-rail.json`) where `providers.cctp` is unavailable:

```json
{
  "network": "stellar-testnet",
  "networkPassphrase": "Test SDF Network ; September 2015",
  "axelarName": "stellar-2025-q3",
  "cctpDomain": 27,
  "tokens": [],
  "providers": {
    "cctp": {
      "tokenMessengerV2": { "status": "unavailable" }
    }
  }
}
```

Observed output excerpt (`exit 1`):

```json
{
  "network": "stellar-testnet",
  "results": [
    {
      "field": "provider.cctp.tokenMessengerV2",
      "state": "unknown",
      "live": null,
      "expected": "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
      "provenance": { "confirmed": true, "source": "primary" }
    }
  ],
  "counts": { "verified": 3, "inferred": 0, "unknown": 1, "drift": 0 },
  "healthy": false
}
```

### Recommended read-only checks

1. Run `verify-registry.mjs` and list all `unknown` fields:
   ```sh
   node script/stellar/verify-registry.mjs \
     --live path/to/snapshot.json \
     --network stellar-testnet \
     --revision git:<full-40-char-sha> | jq '.results[] | select(.state == "unknown")'
   ```
2. Confirm whether the chain or rail is intentionally gated or unconfirmed (`state: "inferred"` with
   `provenance.confirmed: false` also keeps `healthy: false`).

---

## 4. Local Fixture

### What happens

- Local fixtures and recorded snapshots are read-only inputs (`evidenceOrigin: "recorded-read-only-observations"`).
  They never prove live public-network finality or authorize transactions.
- Historical fixtures may omit a generation timestamp (`generatedAt` / `manifestGeneratedAt` /
  `fixtureGeneratedAt`). `verify-registry.mjs` separates the recorded fixture generation time from
  the live/last read time in `observationProvenance`:
  - `recordedFixtureGeneratedAt`: the recorded ISO-8601 generation timestamp from the fixture, or
    `"unknown-historical-date"` when absent.
  - `lastReadAt`: the snapshot's recorded observation time (`lastReadAt` / `observedAt` /
    `checkedAt` / `observation.checkedAt`) or the verifier's read timestamp (`liveReadTimeStatus: "verified-at-read"`).
- Verdicts (`verified`, `inferred`, `unknown`, `drift`), `healthy`, and exit codes (`0`, `1`, `2`)
  are unchanged by whether a historical date is present.

### Pinned sanitized example

Sanitized historical fixture without `generatedAt`:

```json
{
  "network": "stellar-testnet",
  "networkPassphrase": "Test SDF Network ; September 2015",
  "axelarName": "stellar-2025-q3",
  "cctpDomain": 27,
  "tokens": [],
  "providers": {}
}
```

Observed `observationProvenance` excerpt:

```json
{
  "evidenceOrigin": "recorded-read-only-observations",
  "observationProvenance": {
    "recordedFixtureGeneratedAt": "unknown-historical-date",
    "lastReadAt": "2026-12-17T09:00:00.000Z",
    "manifestTimeStatus": "unknown-historical-date",
    "liveReadTimeStatus": "verified-at-read"
  }
}
```

### Recommended read-only checks

1. Inspect `evidenceOrigin` and `observationProvenance` in `verify-registry.mjs` output to verify
   you are not mistaking an undated local fixture for a fresh live read:
   ```sh
   node script/stellar/verify-registry.mjs \
     --live path/to/fixture.json \
     --network stellar-testnet \
     --revision git:<full-40-char-sha> | jq '{evidenceOrigin, observationProvenance, counts, healthy}'
   ```
2. For activation evidence manifests, run `node script/stellar/check-allbridge-activation.mjs` (or
   the offline evidence comparison tool) to confirm `development-only` fixtures are not treated as
   production-ready.
