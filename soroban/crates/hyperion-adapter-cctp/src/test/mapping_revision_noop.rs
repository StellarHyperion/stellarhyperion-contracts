//! Repeating a route mapping must not advance its revision or emit metadata (#363).
//!
//! The CCTP route mapping is the Soroban route policy with an explicit revision. An identical
//! mapping submitted at the current revision is a documented no-op on state and emitted metadata:
//! it is refused as `StaleMapping` and neither the stored revision nor the event stream changes.
//! A higher revision is accepted and advances the revision, and a genuine field change is visible
//! in both `mapping_for` and the emitted `AssetMapped` metadata.
use hyperion_core::{HyperionError, STELLAR_DECIMALS};
use soroban_sdk::{events::Event as _, testutils::Events};

use super::setup::{World, ETHEREUM_DOMAIN, EVM_DECIMALS};
use crate::events;

fn mapped_event(w: &World, revision: u32, remote_decimals: u32) -> soroban_sdk::xdr::ContractEvent {
    events::AssetMapped {
        domain: ETHEREUM_DOMAIN,
        burn_token: w.eth_usdc(),
        local: w.token_id.clone(),
        revision,
        local_decimals: STELLAR_DECIMALS,
        remote_decimals,
    }
    .to_xdr(&w.env, &w.adapter_id)
}

#[test]
fn identical_route_mapping_is_a_noop_while_a_genuine_change_is_distinguishable() {
    let w = World::unlinked();
    w.link_ethereum();

    // Revision 1 records the initial mapping and emits its full metadata.
    w.adapter().map_asset(
        &ETHEREUM_DOMAIN,
        &w.eth_usdc(),
        &w.token_id,
        &STELLAR_DECIMALS,
        &EVM_DECIMALS,
        &1,
    );
    assert_eq!(
        w.env.events().all().events().last(),
        Some(&mapped_event(&w, 1, EVM_DECIMALS))
    );
    let initial = w.adapter().mapping_for(&ETHEREUM_DOMAIN, &w.eth_usdc());
    assert_eq!(initial.revision, 1);

    // Repeating the identical mapping at the current revision changes nothing: no revision bump,
    // no stored change and no new AssetMapped event.
    assert_eq!(
        w.adapter().try_map_asset(
            &ETHEREUM_DOMAIN,
            &w.eth_usdc(),
            &w.token_id,
            &STELLAR_DECIMALS,
            &EVM_DECIMALS,
            &1,
        ),
        Err(Ok(HyperionError::StaleMapping))
    );
    assert_eq!(
        w.adapter().mapping_for(&ETHEREUM_DOMAIN, &w.eth_usdc()),
        initial
    );
    assert!(w.env.events().all().events().is_empty());

    // A higher revision with identical fields is distinguishable by its revision metadata alone.
    w.adapter().map_asset(
        &ETHEREUM_DOMAIN,
        &w.eth_usdc(),
        &w.token_id,
        &STELLAR_DECIMALS,
        &EVM_DECIMALS,
        &2,
    );
    let revalidated_event = mapped_event(&w, 2, EVM_DECIMALS);
    assert_ne!(mapped_event(&w, 1, EVM_DECIMALS), revalidated_event);
    assert_eq!(
        w.env.events().all().events().last(),
        Some(&revalidated_event)
    );
    let revalidated = w.adapter().mapping_for(&ETHEREUM_DOMAIN, &w.eth_usdc());
    assert_eq!(revalidated.revision, 2);
    assert_eq!(revalidated.local, initial.local);
    assert_eq!(revalidated.remote_decimals, initial.remote_decimals);

    // A genuine mapping change is visible in both the stored record and emitted metadata.
    let changed_decimals = EVM_DECIMALS + 1;
    w.adapter().map_asset(
        &ETHEREUM_DOMAIN,
        &w.eth_usdc(),
        &w.token_id,
        &STELLAR_DECIMALS,
        &changed_decimals,
        &3,
    );
    let changed_event = mapped_event(&w, 3, changed_decimals);
    assert_ne!(revalidated_event, changed_event);
    assert_eq!(w.env.events().all().events().last(), Some(&changed_event));
    let changed = w.adapter().mapping_for(&ETHEREUM_DOMAIN, &w.eth_usdc());
    assert_eq!(changed.revision, 3);
    assert_eq!(changed.remote_decimals, changed_decimals);
    assert_ne!(changed, revalidated);
}
