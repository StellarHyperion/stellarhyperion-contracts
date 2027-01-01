//! A local rehearsal that crosses the actual router and adapter entrypoints in both directions.

use hyperion_core::{
    cctp::{BurnMessage, CctpMessage, CctpOutboundNote, FINALITY_THRESHOLD_FINALIZED},
    HyperionError, RouteKind,
};
use hyperion_router::{Destination, OutboundRequest};
use soroban_sdk::{testutils::Address as _, Address, BytesN};

use super::setup::{net_of, World, ETHEREUM_DOMAIN, EVM_DECIMALS, HUNDRED};
use crate::FinalityPolicy;

const ARRIVING: i128 = 500_000_000;

fn evm_recipient(world: &World) -> BytesN<32> {
    let mut raw = [0u8; 32];
    raw[12..].copy_from_slice(&[0x5Au8; 20]);
    BytesN::from_array(&world.env, &raw)
}

#[test]
fn cctp_rehearsal_checks_burn_mint_movement_and_recipient_bound_claim_recovery() {
    let world = World::new();
    let user_before = world.token().balance(&world.user);
    let outbound = OutboundRequest {
        token: world.token_id.clone(),
        amount: HUNDRED,
        route: RouteKind::Cctp,
        destination: Destination {
            chain: world.ethereum(),
            address: evm_recipient(&world),
            mapping_revision: 1,
        },
        destination_decimals: EVM_DECIMALS,
        min_destination_amount: 0,
    };

    world.router().bridge_out(&world.user, &outbound);

    let burn = world.messenger().last_burn();
    assert_eq!(burn.caller, world.adapter_id);
    assert_eq!(burn.destination_domain, ETHEREUM_DOMAIN);
    assert_eq!(burn.amount, net_of(HUNDRED));
    assert_eq!(burn.burned, net_of(HUNDRED));
    assert_eq!(burn.mint_recipient, evm_recipient(&world));
    assert_eq!(burn.burn_token, world.token_id);
    assert!(burn.had_hook);
    let outbound_note =
        CctpOutboundNote::decode(&world.env, &world.messenger().last_hook()).unwrap();
    assert_eq!(outbound_note.mapping_revision, 1);
    assert_eq!(outbound_note.recipient, evm_recipient(&world));
    assert_eq!(outbound_note.router_nonce, 1);
    assert_eq!(world.token().balance(&world.user), user_before - HUNDRED);
    assert_eq!(world.token().balance(&world.adapter_id), 0);
    assert_eq!(world.token().balance(&world.router_id), 0);
    assert_eq!(
        world.token().balance(&world.treasury),
        HUNDRED - net_of(HUNDRED)
    );

    let message = world.inbound_to_classic(ARRIVING, 81);
    let header = CctpMessage::parse(&world.env, &message).unwrap();
    let body = CctpMessage::body(&message).unwrap();
    let burn_message = BurnMessage::parse(&world.env, &body).unwrap();
    assert_eq!(header.source_domain, ETHEREUM_DOMAIN);
    assert_eq!(
        header.destination_domain,
        hyperion_core::cctp::STELLAR_DOMAIN
    );
    assert_eq!(header.sender, BytesN::from_array(&world.env, &[0xE1u8; 32]));
    assert_eq!(burn_message.amount, ARRIVING);
    assert_eq!(
        burn_message.mint_recipient,
        BytesN::from_array(&world.env, &world.adapter_key())
    );

    let claim_id = world
        .adapter()
        .receive(&world.relayer, &message, &world.attestation());
    assert_eq!(claim_id, 1);
    assert_eq!(world.token().balance(&world.adapter_id), 0);
    assert_eq!(world.token().balance(&world.router_id), ARRIVING);

    let claim = world.router().get_claim(&claim_id);
    assert_eq!(claim.recipient, world.classic);
    assert_eq!(claim.amount, ARRIVING);
    assert_eq!(claim.source_chain, world.ethereum());
    assert_eq!(claim.source_nonce, 81);
    assert!(!claim.settled);

    let settler = Address::generate(&world.env);
    assert_eq!(
        world.router().try_settle_claim(&settler, &claim_id),
        Err(Ok(HyperionError::RecipientNotReady))
    );
    assert!(!world.router().get_claim(&claim_id).settled);
    assert_eq!(world.token().balance(&world.router_id), ARRIVING);
}

/// Send the same transfer to the same configured destination under a provider fee budget.
fn burn_with_fee_budget(bps: u32) -> (i128, i128, BytesN<32>, u32, CctpOutboundNote) {
    let world = World::new();
    world
        .adapter()
        .set_fee_policy(&bps, &FINALITY_THRESHOLD_FINALIZED);
    world
        .adapter()
        .set_lane_finality_policy(&ETHEREUM_DOMAIN, &FinalityPolicy::Fast);
    let outbound = OutboundRequest {
        token: world.token_id.clone(),
        amount: HUNDRED,
        route: RouteKind::Cctp,
        destination: Destination {
            chain: world.ethereum(),
            address: evm_recipient(&world),
            mapping_revision: 1,
        },
        destination_decimals: EVM_DECIMALS,
        min_destination_amount: 0,
    };
    world.router().bridge_out(&world.user, &outbound);

    let burn = world.messenger().last_burn();
    let note = CctpOutboundNote::decode(&world.env, &world.messenger().last_hook()).unwrap();
    (
        burn.max_fee,
        burn.burned,
        burn.mint_recipient,
        burn.destination_domain,
        note,
    )
}

#[test]
fn a_provider_fee_change_moves_the_budget_but_not_the_recipient_encoding() {
    let (low_fee, low_burned, low_recipient, low_domain, low_note) = burn_with_fee_budget(5);
    let (high_fee, high_burned, high_recipient, high_domain, high_note) = burn_with_fee_budget(10);
    let net = net_of(HUNDRED);

    // The fee budget is the only transit amount that follows the setting, and it is exact.
    assert_eq!(low_fee, net * 5 / 10_000);
    assert_eq!(high_fee, net * 10 / 10_000);
    assert_ne!(low_fee, high_fee);
    assert_eq!(low_burned, net);
    assert_eq!(high_burned, net);

    // Who gets paid, where, and how it is written stay the same.
    assert_eq!(low_recipient, high_recipient);
    assert_eq!(low_domain, ETHEREUM_DOMAIN);
    assert_eq!(low_domain, high_domain);
    assert_eq!(low_note, high_note);
}
