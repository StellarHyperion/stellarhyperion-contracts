//! Bounded policy-window read projection regressions.
//!
//! The projection must read only the caller-supplied route selectors, preserve their order
//! including duplicates, and refuse an oversized selector list before doing storage work.

use hyperion_core::{HyperionError, RouteKind, MAX_MAINTENANCE_BATCH};
use soroban_sdk::{testutils::Address as _, vec, Address};

use super::doubles::{all_routes, evm_destination};
use super::setup::{World, EVM_DECIMALS, FLOW_LIMIT, HUNDRED};
use crate::types::{AdminAction, Destination, OutboundRequest};

#[test]
fn policy_window_observations_project_requested_routes_and_duplicates() {
    let w = World::new();
    // Use capacity on CCTP only so the observations cannot all be identical.
    w.router().bridge_out(
        &w.user,
        &OutboundRequest {
            token: w.token_id.clone(),
            amount: HUNDRED,
            route: RouteKind::Cctp,
            destination: Destination {
                chain: w.ethereum(),
                address: evm_destination(&w.env, 0x61),
                mapping_revision: 0,
            },
            destination_decimals: EVM_DECIMALS,
            min_destination_amount: 0,
        },
    );
    w.run_action(AdminAction::SetRouteFlowLimit(
        w.token_id.clone(),
        RouteKind::Allbridge,
        HUNDRED * 2,
    ));

    let selectors = vec![
        &w.env,
        RouteKind::Allbridge,
        RouteKind::Cctp,
        RouteKind::Allbridge,
    ];
    let observations = w
        .router()
        .policy_window_observations(&w.token_id, &selectors);
    assert_eq!(observations.len(), selectors.len());

    let config = w.router().get_config();
    let ledger = w.env.ledger().sequence();
    let cctp_available = w.router().flow_available(&w.token_id, &RouteKind::Cctp);
    let allbridge_available = w
        .router()
        .flow_available(&w.token_id, &RouteKind::Allbridge);

    for (index, observation) in observations.iter().enumerate() {
        assert_eq!(observation.route, selectors.get(index as u32).unwrap());
        assert_eq!(observation.window_ledgers, config.flow_window_ledgers);
        assert_eq!(observation.ledger, ledger);
        if observation.route == RouteKind::Cctp {
            assert_eq!(observation.limit, FLOW_LIMIT);
            assert_eq!(observation.available, cctp_available);
            assert_eq!(observation.consumed, FLOW_LIMIT - cctp_available);
        } else {
            assert_eq!(observation.route, RouteKind::Allbridge);
            assert_eq!(observation.limit, HUNDRED * 2);
            assert_eq!(observation.available, allbridge_available);
            assert_eq!(observation.consumed, HUNDRED * 2 - allbridge_available);
        }
    }
    // The two Allbridge entries are duplicates of the same read, not extra registry entries.
    assert_eq!(observations.get(0).unwrap(), observations.get(2).unwrap());
    assert_ne!(observations.get(0).unwrap(), observations.get(1).unwrap());
}

#[test]
fn policy_window_observations_do_not_enumerate_unrequested_routes() {
    let w = World::new();
    let observations = w
        .router()
        .policy_window_observations(&w.token_id, &vec![&w.env, RouteKind::AxelarIts]);
    assert_eq!(observations.len(), 1);
    assert_eq!(observations.get(0).unwrap().route, RouteKind::AxelarIts);
    assert_eq!(observations.get(0).unwrap().limit, FLOW_LIMIT);
    assert_eq!(observations.get(0).unwrap().consumed, 0);
    assert_eq!(observations.get(0).unwrap().available, FLOW_LIMIT);
    // All other supported selectors are absent because only the caller's selector was read.
    for route in all_routes() {
        if route != RouteKind::AxelarIts {
            assert!(observations.iter().all(|entry| entry.route != route));
        }
    }
}

#[test]
fn policy_window_observations_bound_selector_count_and_preserve_empty_input() {
    let w = World::new();
    let empty: soroban_sdk::Vec<RouteKind> = vec![&w.env];
    assert!(w
        .router()
        .policy_window_observations(&w.token_id, &empty)
        .is_empty());

    let mut oversized = vec![&w.env];
    for index in 0..=MAX_MAINTENANCE_BATCH {
        oversized.push_back(all_routes()[index as usize % 4]);
    }
    assert_eq!(
        w.router()
            .try_policy_window_observations(&w.token_id, &oversized),
        Err(Ok(HyperionError::InvalidLimit))
    );

    // The bound is checked before token storage reads, so an unknown token still gets the
    // bounded-list refusal rather than an unbounded read.
    let unknown = Address::generate(&w.env);
    assert_eq!(
        w.router()
            .try_policy_window_observations(&unknown, &oversized),
        Err(Ok(HyperionError::InvalidLimit))
    );
    assert_eq!(
        w.router()
            .try_policy_window_observations(&unknown, &vec![&w.env, RouteKind::Cctp]),
        Err(Ok(HyperionError::TokenNotRegistered))
    );
}
