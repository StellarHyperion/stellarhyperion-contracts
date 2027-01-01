//! Offline labels for a decoded CCTP receipt.
//!
//! Give it the raw message bytes of a synthetic or already fetched receipt and it names the public
//! fields: amount, domains, nonce and the messenger identities. It does not look at an attestation
//! and it does not call any contract, so it says nothing about whether the message is real.

use hyperion_core::{
    cctp::{BurnMessage, CctpMessage},
    HyperionError,
};
use soroban_sdk::{Bytes, BytesN, Env};

/// Printed next to every annotation so nobody reads the labels as a verification result.
pub const NOT_ATTESTED: &str = "attestation not checked, these labels are not proof";

/// What each annotated field is, in the order of [`ReceiptAnnotation`].
pub const FIELD_LABELS: [(&str, &str); 6] = [
    ("amount", "public burn amount in source units"),
    ("source_domain", "Circle domain the burn happened on"),
    ("destination_domain", "Circle domain the mint happens on"),
    ("nonce", "Circle's 32 byte message nonce"),
    (
        "messenger_sender",
        "header sender, the source TokenMessenger",
    ),
    (
        "message_sender",
        "burn message sender, the caller of the burn",
    ),
];

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ReceiptAnnotation {
    pub amount: i128,
    pub source_domain: u32,
    pub destination_domain: u32,
    pub nonce: BytesN<32>,
    pub messenger_sender: BytesN<32>,
    pub message_sender: BytesN<32>,
}

/// Label the public fields of a CCTP burn message. A message that is too short or too long to
/// parse is refused as malformed, nothing else is checked.
pub fn annotate_receipt(env: &Env, message: &Bytes) -> Result<ReceiptAnnotation, HyperionError> {
    let header = CctpMessage::parse(env, message)?;
    let burn = BurnMessage::parse(env, &CctpMessage::body(message)?)?;
    Ok(ReceiptAnnotation {
        amount: burn.amount,
        source_domain: header.source_domain,
        destination_domain: header.destination_domain,
        nonce: header.nonce,
        messenger_sender: header.sender,
        message_sender: burn.message_sender,
    })
}
