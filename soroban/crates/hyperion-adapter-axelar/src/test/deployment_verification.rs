//! Regression coverage for Axelar deployment verification with normalized peer labels.
//!
//! Compares a fixture using canonical Axelar chain naming against one using an accepted alias,
//! asserting deterministic report normalization while ensuring a wrong environment remains an
//! explicit mismatch.

extern crate std;

use core::fmt::Write as _;
use hyperion_core::axelar::DestinationCapability;
use soroban_sdk::{BytesN, String};
use std::borrow::ToOwned as _;
use std::format;

use super::setup::{World, MB_TOKEN_ID};

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum PeerEnvironment {
    Mainnet,
    Testnet,
}

impl PeerEnvironment {
    fn as_str(self) -> &'static str {
        match self {
            PeerEnvironment::Mainnet => "mainnet",
            PeerEnvironment::Testnet => "testnet",
        }
    }
}

#[derive(Clone, Debug, Eq, PartialEq)]
enum VerificationStatus {
    Match,
    EnvironmentMismatch {
        expected: PeerEnvironment,
        actual: PeerEnvironment,
    },
    UnknownAlias,
}

#[derive(Clone, Debug, Eq, PartialEq)]
struct DeploymentVerificationReport {
    hyperion_chain: std::string::String,
    normalized_axelar_chain: std::string::String,
    expected_environment: PeerEnvironment,
    observed_environment: Option<PeerEnvironment>,
    peer_hex: std::string::String,
    probe_ready: bool,
    status: VerificationStatus,
}

impl DeploymentVerificationReport {
    fn is_verified(&self) -> bool {
        self.probe_ready && self.status == VerificationStatus::Match
    }

    fn format_report(&self) -> std::string::String {
        let env_label = self
            .observed_environment
            .map_or("unknown", PeerEnvironment::as_str);
        let status_label = match self.status {
            VerificationStatus::Match => "match".to_owned(),
            VerificationStatus::EnvironmentMismatch { expected, actual } => {
                format!(
                    "environment_mismatch(expected={},actual={})",
                    expected.as_str(),
                    actual.as_str()
                )
            }
            VerificationStatus::UnknownAlias => "unknown_alias".to_owned(),
        };
        format!(
            "chain={} normalized_peer_label={} expected_env={} observed_env={} peer={} probe_ready={} status={}",
            self.hyperion_chain,
            self.normalized_axelar_chain,
            self.expected_environment.as_str(),
            env_label,
            self.peer_hex,
            self.probe_ready,
            status_label
        )
    }
}

/// Normalize an Axelar chain label into its canonical `(chain, environment)` pair.
fn normalize_axelar_peer_label(raw_label: &str) -> Option<(&'static str, PeerEnvironment)> {
    match raw_label.trim().to_ascii_lowercase().as_str() {
        "ethereum" | "eth" | "ethereum-mainnet" => Some(("ethereum", PeerEnvironment::Mainnet)),
        "ethereum-sepolia" | "sepolia" => Some(("ethereum", PeerEnvironment::Testnet)),
        "base" | "base-mainnet" => Some(("base", PeerEnvironment::Mainnet)),
        "base-sepolia" => Some(("base", PeerEnvironment::Testnet)),
        _ => None,
    }
}

fn hex_20(bytes: &BytesN<20>) -> std::string::String {
    let mut out = std::string::String::with_capacity(42);
    out.push_str("0x");
    for byte in bytes.to_array() {
        let _ = write!(&mut out, "{byte:02x}");
    }
    out
}

fn soroban_str(s: &String) -> std::string::String {
    let mut buf = [0u8; 64];
    let len = s.len() as usize;
    s.copy_into_slice(&mut buf[..len]);
    std::str::from_utf8(&buf[..len])
        .expect("test chain labels are valid UTF-8")
        .to_owned()
}

fn setup_world_with_axelar_label(axelar_label: &str) -> World {
    let w = World::unlinked();
    let chain = w.ethereum();
    let axelar_chain = String::from_str(&w.env, axelar_label);
    let peer = w.peer();

    w.its().set_trusted(&axelar_chain, &true);
    w.its().set_native(&w.lock_asset);

    w.adapter().link_chain(&chain, &axelar_chain, &peer);
    w.bare().link_chain(&chain, &axelar_chain, &peer);
    w.map_tokens();

    let burn_id = BytesN::from_array(&w.env, &MB_TOKEN_ID);
    w.adapter()
        .set_destination_capability(&chain, &w.token_id, &DestinationCapability::GmpPayload);
    w.bare().set_destination_capability(
        &chain,
        &w.token_id,
        &DestinationCapability::DirectItsTransfer,
    );
    // Ensure the token is registered on ITS so probe_token_manager checks the live lane.
    assert_eq!(w.bare().token_id_for(&w.token_id), burn_id);
    w
}

fn verify_deployment_peer_label(
    w: &World,
    hyperion_chain: &str,
    expected_env: PeerEnvironment,
) -> DeploymentVerificationReport {
    let chain = String::from_str(&w.env, hyperion_chain);
    let link = w.bare().get_link(&chain);
    let probe = w.bare().probe_token_manager(&w.token_id, &chain);

    let raw_axelar_chain = soroban_str(
        probe
            .axelar_chain
            .as_ref()
            .expect("linked chain probe reports axelar_chain"),
    );
    assert_eq!(raw_axelar_chain, soroban_str(&link.axelar_chain));

    let (normalized_axelar_chain, observed_environment, status) =
        match normalize_axelar_peer_label(&raw_axelar_chain) {
            Some((canonical, actual_env)) => {
                let status = if actual_env == expected_env {
                    VerificationStatus::Match
                } else {
                    VerificationStatus::EnvironmentMismatch {
                        expected: expected_env,
                        actual: actual_env,
                    }
                };
                (canonical.to_owned(), Some(actual_env), status)
            }
            None => (raw_axelar_chain, None, VerificationStatus::UnknownAlias),
        };

    DeploymentVerificationReport {
        hyperion_chain: hyperion_chain.to_owned(),
        normalized_axelar_chain,
        expected_environment: expected_env,
        observed_environment,
        peer_hex: hex_20(&link.peer),
        probe_ready: probe.ready,
        status,
    }
}

#[test]
fn canonical_chain_and_accepted_alias_produce_identical_normalized_reports() {
    let canonical_world = setup_world_with_axelar_label("ethereum");
    let canonical_report =
        verify_deployment_peer_label(&canonical_world, "ethereum", PeerEnvironment::Mainnet);

    for alias in ["Ethereum", "ethereum-mainnet", "eth"] {
        let alias_world = setup_world_with_axelar_label(alias);
        let alias_report =
            verify_deployment_peer_label(&alias_world, "ethereum", PeerEnvironment::Mainnet);

        assert!(canonical_report.is_verified());
        assert!(alias_report.is_verified());
        assert_eq!(alias_report, canonical_report);
        assert_eq!(
            alias_report.format_report(),
            canonical_report.format_report()
        );
    }
}

#[test]
fn wrong_environment_remains_an_explicit_mismatch() {
    let testnet_world = setup_world_with_axelar_label("ethereum-sepolia");
    let report = verify_deployment_peer_label(&testnet_world, "ethereum", PeerEnvironment::Mainnet);

    assert!(!report.is_verified());
    assert_eq!(report.normalized_axelar_chain, "ethereum");
    assert_eq!(report.observed_environment, Some(PeerEnvironment::Testnet));
    assert_eq!(
        report.status,
        VerificationStatus::EnvironmentMismatch {
            expected: PeerEnvironment::Mainnet,
            actual: PeerEnvironment::Testnet,
        }
    );

    let formatted = report.format_report();
    assert!(formatted.contains("status=environment_mismatch(expected=mainnet,actual=testnet)"));
    assert!(formatted.contains("observed_env=testnet"));
}
