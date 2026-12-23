// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {stdJson} from "forge-std/StdJson.sol";
import {console} from "forge-std/console.sol";

import {HyperionRouter} from "../src/HyperionRouter.sol";
import {RouteKind} from "../src/HyperionTypes.sol";
import {IRailAdapter} from "../src/interfaces/IRailAdapter.sol";

import {DeployConfig} from "./DeployConfig.sol";

/// @title Local EVM route compatibility report for operators
/// @notice Read-only summary of observed compiler/EVM version, router active status, and
/// supported route selectors from an Anvil fixture. Explicitly distinguishes local EVM
/// development readiness from app activation.
///
/// Usage:
///   forge script script/RouteCompatibilityReport.s.sol --rpc-url http://127.0.0.1:8545
contract RouteCompatibilityReport is DeployConfig {
    using stdJson for string;

    struct RouteStatus {
        RouteKind route;
        bool enabled;
        bool paused;
        address adapter;
        address receiver;
        bool adapterSupportsChain;
    }

    struct Report {
        uint256 chainId;
        address router;
        string observedSolcVersion;
        string observedEvmVersion;
        bool routerPaused;
        RouteStatus[4] routes;
        bytes4[11] supportedSelectors;
        bool evmDevelopmentReady;
        bool appActivated;
        string readinessNote;
    }

    function run() external view {
        requireCompatibleExecutionTarget();
        string memory path = vm.envOr(
            "HYPERION_RECORD", string.concat("deployments/evm-", vm.toString(block.chainid), "-phase1.json")
        );
        string memory record = vm.readFile(path);
        HyperionRouter router = HyperionRouter(payable(record.readAddress(".router")));
        string memory stellarChain = record.readString(".stellarChain");

        CompatibilityProfile memory profile =
            _verifiedArtifactProfile(vm.getArtifactPathByCode(type(HyperionRouter).creationCode));
        Report memory report =
            inspectRouter(router, stellarChain, profile.compilerVersion, profile.evmVersion);
        _printReport(report);
    }

    /// @notice Inspect a deployed router and its wired adapters without mutating state.
    function inspectRouter(
        HyperionRouter router,
        string memory stellarChain,
        string memory observedSolcVersion,
        string memory observedEvmVersion
    ) public view returns (Report memory report) {
        report.chainId = block.chainid;
        report.router = address(router);
        report.observedSolcVersion = observedSolcVersion;
        report.observedEvmVersion = observedEvmVersion;
        report.routerPaused = router.paused();
        report.supportedSelectors = supportedRouteSelectors();

        bool anyRouteReady = false;
        for (uint8 i = 0; i < 4; ++i) {
            RouteKind route = RouteKind(i);
            address adapterAddr = router.adapter(route);
            bool enabled = router.routeEnabled(route);
            bool paused = router.routePaused(route);
            bool supportsChain = false;
            if (adapterAddr != address(0)) {
                try IRailAdapter(adapterAddr).supportsChain(stellarChain) returns (bool ok) {
                    supportsChain = ok;
                } catch {}
            }
            report.routes[i] = RouteStatus({
                route: route,
                enabled: enabled,
                paused: paused,
                adapter: adapterAddr,
                receiver: router.railReceiver(route),
                adapterSupportsChain: supportsChain
            });
            if (enabled && !paused && adapterAddr != address(0) && supportsChain) {
                anyRouteReady = true;
            }
        }

        report.evmDevelopmentReady = !report.routerPaused && anyRouteReady;
        // Local Anvil fixtures never activate the production app; Stellar Testnet ITS/CCTP remains active.
        report.appActivated = false;
        report.readinessNote =
            "EVM development readiness is local-fixture only; app activation remains gated.";
    }

    /// @notice Canonical router selectors exposed for quoting, validation, and outbound dispatch.
    function supportedRouteSelectors() public pure returns (bytes4[11] memory selectors) {
        selectors[0] = HyperionRouter.quote.selector;
        selectors[1] = HyperionRouter.quoteV2.selector;
        selectors[2] = HyperionRouter.quoteAll.selector;
        selectors[3] = HyperionRouter.explainOutbound.selector;
        selectors[4] = HyperionRouter.checkOutbound.selector;
        selectors[5] = HyperionRouter.bridgeOut.selector;
        selectors[6] = HyperionRouter.bridgeOutBounded.selector;
        selectors[7] = HyperionRouter.bridgeOutWithPermit.selector;
        selectors[8] = HyperionRouter.bridgeOutWithRefundCredit.selector;
        selectors[9] = HyperionRouter.bridgeOutWithIntent.selector;
        selectors[10] = HyperionRouter.bridgeOutWithRelayerFee.selector;
    }

    function _printReport(Report memory report) private pure {
        console.log("EVM Route Compatibility Report (read-only)");
        console.log("  chain id              ", report.chainId);
        console.log("  router                ", report.router);
        console.log("  observed solc         ", report.observedSolcVersion);
        console.log("  observed evm          ", report.observedEvmVersion);
        console.log("  router paused         ", report.routerPaused);
        console.log("  supported selectors   ", report.supportedSelectors.length);
        for (uint256 i = 0; i < 4; ++i) {
            RouteStatus memory r = report.routes[i];
            console.log(
                string.concat("  route ", _routeSlug(r.route)),
                r.enabled && !r.paused ? "active" : "inactive"
            );
            console.log("    adapter             ", r.adapter);
            console.log("    supports chain      ", r.adapterSupportsChain);
        }
        console.log("  evmDevelopmentReady   ", report.evmDevelopmentReady);
        console.log("  appActivated          ", report.appActivated);
        console.log("  note                  ", report.readinessNote);
    }

    function _routeSlug(RouteKind route) private pure returns (string memory) {
        if (route == RouteKind.Cctp) return "cctp";
        if (route == RouteKind.AxelarIts) return "axelar-its";
        if (route == RouteKind.AxelarGmp) return "axelar-gmp";
        return "allbridge";
    }
}
