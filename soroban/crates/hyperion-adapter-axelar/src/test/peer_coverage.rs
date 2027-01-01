//! The peer inventory separates unknown networks, missing peers and configured peers.

use super::setup::World;
use crate::types::{PeerCoverage, PeerCoverageEntry};
use hyperion_core::HyperionError;
use soroban_sdk::{testutils::Events, vec, String, Vec};

fn base(w: &World) -> String {
    String::from_str(&w.env, "base")
}

#[test]
fn each_destination_is_reported_in_one_of_three_states() {
    let w = World::new();
    let asked = vec![&w.env, w.ethereum(), base(&w)];

    // The note shape has a peer for ethereum, the bare shape linked it without one.
    let with_peer = w.adapter().peer_coverage(&asked);
    assert_eq!(
        with_peer,
        vec![
            &w.env,
            PeerCoverageEntry {
                chain: w.ethereum(),
                coverage: PeerCoverage::ConfiguredPeer,
            },
            PeerCoverageEntry {
                chain: base(&w),
                coverage: PeerCoverage::UnknownNetwork,
            },
        ]
    );
    let without_peer = w.bare().peer_coverage(&asked);
    assert_eq!(
        without_peer.get(0).unwrap().coverage,
        PeerCoverage::MissingPeer
    );
    assert_eq!(
        without_peer.get(1).unwrap().coverage,
        PeerCoverage::UnknownNetwork
    );
}

#[test]
fn the_inventory_is_read_only_and_bounded() {
    let w = World::unlinked();

    let report = w.adapter().peer_coverage(&vec![&w.env, w.ethereum()]);
    assert_eq!(
        report.get(0).unwrap().coverage,
        PeerCoverage::UnknownNetwork
    );
    assert_eq!(w.env.events().all().events().len(), 0);

    let mut too_many: Vec<String> = Vec::new(&w.env);
    for _ in 0..33 {
        too_many.push_back(w.ethereum());
    }
    assert_eq!(
        w.adapter().try_peer_coverage(&too_many),
        Err(Ok(HyperionError::InvalidLimit))
    );
}
