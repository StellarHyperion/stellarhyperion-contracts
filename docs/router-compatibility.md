# Soroban router compatibility discovery

Local reconciliation tools can call `get_compatibility` without authorization. The
response includes the executing router's Cargo package `build_version`, stored
`schema_version`, the build's `current_schema_version`, `initialized`,
`migration_pending`, and `compatible`.

`compatible` is true only for an initialized router at exactly the build's current
schema with no recorded migration in progress. An initialized deployment without
a schema marker reports legacy schema 1; an uninitialized deployment without a
marker reports 0. Older and unknown future schemas are incompatible. The recorded
migration flag describes a migration in progress; false does not mean a historical
schema needs no migration. The stored schema is authoritative even when an old
completed migration record remains.

Treat a historical executable without this method, or any failed discovery call,
as unsupported/unknown. Do not assume a missing response means current compatibility.
The package version is release metadata, not a unique WASM hash or proof of code
identity. Compatibility describes schema readiness, not the availability of every
historical record, token custody, or permission to settle a claim.

The view only reads instance metadata. It does not initialize or migrate storage,
extend TTLs, emit events, call other contracts, or change existing entry points.
