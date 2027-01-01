//! The offline receipt annotation labels public fields and checks nothing else.

use hyperion_core::{cctp::CctpMessage, HyperionError};
use soroban_sdk::{Bytes, BytesN};

use super::setup::{World, ETHEREUM_DOMAIN};
use crate::annotate::{annotate_receipt, FIELD_LABELS, NOT_ATTESTED};

const ARRIVING: i128 = 500_000_000;

#[test]
fn a_synthetic_message_gets_its_public_fields_labelled() {
    let w = World::new();
    let message = w.inbound_to_classic(ARRIVING, 81);
    let header = CctpMessage::parse(&w.env, &message).unwrap();

    let annotation = annotate_receipt(&w.env, &message).unwrap();

    assert_eq!(annotation.amount, ARRIVING);
    assert_eq!(annotation.source_domain, ETHEREUM_DOMAIN);
    assert_eq!(
        annotation.destination_domain,
        hyperion_core::cctp::STELLAR_DOMAIN
    );
    assert_eq!(annotation.nonce, header.nonce);
    assert_eq!(
        annotation.messenger_sender,
        BytesN::from_array(&w.env, &[0xE1u8; 32])
    );
    // Every annotated field has a label, and the output says what it does not prove.
    for name in ["amount", "source_domain", "destination_domain", "nonce"] {
        assert!(FIELD_LABELS.iter().any(|(label, _)| *label == name));
    }
    assert!(NOT_ATTESTED.contains("not checked"));
}

#[test]
fn annotating_never_needs_an_attestation_or_touches_balances() {
    let w = World::new();
    let message = w.inbound_to_classic(ARRIVING, 82);
    let router_before = w.token().balance(&w.router_id);

    annotate_receipt(&w.env, &message).unwrap();

    assert_eq!(w.token().balance(&w.router_id), router_before);
    assert_eq!(w.token().balance(&w.adapter_id), 0);
}

#[test]
fn a_truncated_message_is_malformed() {
    let w = World::new();
    let short = Bytes::from_array(&w.env, &[0u8; 10]);
    assert_eq!(
        annotate_receipt(&w.env, &short),
        Err(HyperionError::MalformedMessage)
    );
    assert_eq!(
        annotate_receipt(&w.env, &Bytes::new(&w.env)),
        Err(HyperionError::MalformedMessage)
    );
}
