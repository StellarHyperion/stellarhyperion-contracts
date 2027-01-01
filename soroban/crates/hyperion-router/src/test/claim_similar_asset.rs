//! Claim liabilities follow the token contract address, not a shared display label (#386).
use super::{
    doubles::Delivery,
    setup::{World, HUNDRED},
};
use hyperion_core::{AddressKind, RouteKind};
use soroban_sdk::Address;

fn park(w: &World, token: &Address, amount: i128, nonce: u64) -> u64 {
    w.rail().deliver(&Delivery {
        route: RouteKind::Cctp,
        token: token.clone(),
        amount,
        recipient: w.recipient.clone(),
        recipient_kind: AddressKind::Account,
        source_chain: w.ethereum(),
        source_nonce: nonce,
    })
}

#[test]
fn similarly_labeled_tokens_keep_separate_liabilities_by_address() {
    let w = World::new();
    // Two fixture tokens of the same kind: identical display symbol and decimals, different
    // contract addresses.
    let first = w.with_failable_token();
    let second = w.with_failable_token();
    assert_ne!(first, second);
    for token in [&first, &second] {
        w.failable(token).set_blocked(&w.recipient, &true);
        w.failable(token).mint(&w.rail_id, &(HUNDRED * 5));
    }

    let first_claim = park(&w, &first, HUNDRED, 961);
    let second_claim = park(&w, &second, HUNDRED * 2, 962);

    // Each summary names its own address and only that token's amount.
    let a = w.router().claim_liability(&first);
    let b = w.router().claim_liability(&second);
    assert_eq!((a.token.clone(), a.outstanding), (first.clone(), HUNDRED));
    assert_eq!(
        (b.token.clone(), b.outstanding),
        (second.clone(), HUNDRED * 2)
    );
    assert_eq!(w.router().get_claim(&first_claim).token, first);
    assert_eq!(w.router().get_claim(&second_claim).token, second);

    // Settling one token's claim leaves the lookalike's liability untouched.
    w.failable(&second).set_blocked(&w.recipient, &false);
    w.router().settle_claim(&w.user, &second_claim);
    assert_eq!(w.router().claim_liability(&second).outstanding, 0);
    assert_eq!(w.router().claim_liability(&first).outstanding, HUNDRED);
    assert!(!w.router().get_claim(&first_claim).settled);
}
