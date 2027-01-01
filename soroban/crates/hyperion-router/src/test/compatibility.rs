use super::setup::World;
use crate::{
    DataKey, HyperionRouterClient, RouterCompatibility, CURRENT_SCHEMA_VERSION,
    LEGACY_SCHEMA_VERSION,
};
use soroban_sdk::{contract, contractimpl, testutils::Events as _, Env, String};

// A historical executable predating the additive view must fail discovery, not look current.
#[contract]
struct HistoricalRouter;

#[contractimpl]
impl HistoricalRouter {
    pub fn initialized(_env: Env) -> bool {
        true
    }
}

#[test]
fn historical_executable_without_view_is_unsupported() {
    let env = Env::default();
    let id = env.register(HistoricalRouter, ());
    let before = env.to_snapshot().ledger;
    assert!(HyperionRouterClient::new(&env, &id)
        .try_get_compatibility()
        .is_err());
    assert_eq!(env.to_snapshot().ledger, before);
}

fn read_without_mutation(w: &World) -> RouterCompatibility {
    // Disable the setup's authorization mock: this view must be permissionless.
    w.env.set_auths(&[]);
    let before = w.env.to_snapshot().ledger;
    let events = w.env.events().all();
    let result = w.router().get_compatibility();
    assert_eq!(w.env.to_snapshot().ledger, before);
    assert_eq!(w.env.events().all(), events);
    assert!(w.env.auths().is_empty());
    assert_eq!(w.router().get_compatibility(), result);
    assert_eq!(w.env.to_snapshot().ledger, before);
    assert_eq!(
        result.build_version,
        String::from_str(&w.env, env!("CARGO_PKG_VERSION"))
    );
    assert_eq!(result.current_schema_version, CURRENT_SCHEMA_VERSION);
    result
}

#[test]
fn current_router_reports_compatible_build_without_writes() {
    let w = World::new();
    let result = read_without_mutation(&w);
    assert!(result.initialized);
    assert!(result.compatible);
    assert!(!result.migration_pending);
    assert_eq!(result.schema_version, CURRENT_SCHEMA_VERSION);
}

#[test]
fn uninitialized_router_is_not_current_even_with_a_schema_marker() {
    let w = World::uninitialised();
    let result = read_without_mutation(&w);
    assert!(!result.initialized);
    assert!(!result.compatible);
    assert_eq!(result.schema_version, 0);
    w.env.as_contract(&w.router_id, || {
        w.env
            .storage()
            .instance()
            .set(&DataKey::SchemaVersion, &CURRENT_SCHEMA_VERSION);
    });
    assert!(!read_without_mutation(&w).compatible);
}

#[test]
fn historical_and_unknown_schemas_are_observed_without_upgrade() {
    let w = World::bare();
    w.env.as_contract(&w.router_id, || {
        w.env.storage().instance().remove(&DataKey::SchemaVersion);
    });
    let legacy = read_without_mutation(&w);
    assert_eq!(legacy.schema_version, LEGACY_SCHEMA_VERSION);
    assert!(legacy.initialized);
    assert!(!legacy.compatible);
    for schema in [0, LEGACY_SCHEMA_VERSION, 2, CURRENT_SCHEMA_VERSION + 1] {
        w.env.as_contract(&w.router_id, || {
            w.env
                .storage()
                .instance()
                .set(&DataKey::SchemaVersion, &schema);
        });
        let result = read_without_mutation(&w);
        assert_eq!(result.schema_version, schema);
        assert!(!result.compatible);
    }
}

#[test]
fn pending_migration_is_incompatible_and_completed_history_does_not_override_schema() {
    let w = World::bare();
    let mut migration = w.router().get_migration_status();
    migration.current_version = LEGACY_SCHEMA_VERSION;
    migration.migration_pending = true;
    w.env.as_contract(&w.router_id, || {
        w.env
            .storage()
            .instance()
            .set(&DataKey::MigrationState, &migration);
    });
    let pending = read_without_mutation(&w);
    assert_eq!(pending.schema_version, CURRENT_SCHEMA_VERSION);
    assert!(pending.migration_pending);
    assert!(!pending.compatible);
    migration.migration_pending = false;
    w.env.as_contract(&w.router_id, || {
        w.env
            .storage()
            .instance()
            .set(&DataKey::MigrationState, &migration);
    });
    assert!(read_without_mutation(&w).compatible);
}
