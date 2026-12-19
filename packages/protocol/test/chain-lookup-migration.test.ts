/**
 * Compile-checked examples for docs/SDK_CHAIN_LOOKUP_MIGRATION.md.
 *
 * These tests exercise the documented canonical, alias, disabled-entry, display-label and
 * identifier-not-found migration patterns against the real SDK exports.
 */
import { describe, expect, it } from "vitest";
import {
  CHAIN_KEYS,
  addressUrl,
  canonicalChainKeyFor,
  chain,
  chainAliasDeprecationHint,
  chainByCctpDomain,
  chainByEvmId,
  chainByKey,
  chainKeyFromId,
  chainsFor,
  cctpDomainName,
  isChainKey,
  resolveChainKey,
  stellarChainFor,
  txUrl,
  type Chain,
  type ChainKey,
} from "../src/chains.js";

describe("environment-aware chain lookup migration examples", () => {
  it("validates canonical chain ids before narrowing to ChainKey", () => {
    function requireChainKey(candidate: string): ChainKey {
      if (!isChainKey(candidate)) {
        throw new RangeError(`unknown chain: ${candidate}`);
      }
      return candidate;
    }

    const key: ChainKey = requireChainKey("stellar-testnet");
    const entry = chain(key);
    const sameEntry = chainByKey("stellar-testnet");
    expect(sameEntry).toBe(entry);
    expect(entry.key).toBe("stellar-testnet");
    expect(CHAIN_KEYS).toContain(key);

    const mainnetChains = chainsFor("mainnet");
    const testnetChains = chainsFor("testnet");
    const stellarTestnet = stellarChainFor("testnet");
    const mainnetStellar = chainByCctpDomain(27, "mainnet");
    const testnetStellar = chainByCctpDomain(27, "testnet");
    const sepolia = chainByEvmId(11_155_111);
    const sepoliaKey = chainKeyFromId(11_155_111);

    expect(mainnetChains.every((item) => item.network === "mainnet")).toBe(true);
    expect(testnetChains.every((item) => item.network === "testnet")).toBe(true);
    expect(stellarTestnet.key).toBe("stellar-testnet");
    expect(mainnetStellar?.key).toBe("stellar");
    expect(testnetStellar?.key).toBe("stellar-testnet");
    expect(sepolia?.key).toBe("sepolia");
    expect(sepoliaKey).toBe("sepolia");
  });

  it("migrates legacy aliases to canonical keys with a deprecation hint", () => {
    function migrateSavedChain(raw: string): ChainKey | null {
      const lookup = resolveChainKey(raw);
      if (lookup === null) return null;
      expect(lookup.deprecationHint === null || typeof lookup.deprecationHint === "string").toBe(
        true,
      );
      return lookup.key;
    }

    expect(migrateSavedChain("  eth  ")).toBe("ethereum");
    expect(migrateSavedChain("Ethereum")).toBe("ethereum");
    expect(migrateSavedChain("Base")).toBe("base");
    expect(migrateSavedChain("hardhat")).toBe("local");
    expect(migrateSavedChain("stellar-mainnet")).toBe("stellar");

    const canonical = resolveChainKey("ethereum");
    expect(canonical?.key).toBe("ethereum");
    expect(canonical?.alias).toBeNull();
    expect(canonical?.deprecationHint).toBeNull();

    const alias = resolveChainKey("eth");
    expect(alias?.alias).toBe("eth");
    expect(alias?.deprecationHint).toBe(chainAliasDeprecationHint("eth"));
    expect(alias?.deprecationHint).toContain("ethereum");

    // Unknown or differently cased spellings never resolve through an alias guess.
    expect(resolveChainKey("STELLAR")).toBeNull();
    expect(resolveChainKey("eth-mainnet")).toBeNull();
    expect(canonicalChainKeyFor("solana")).toBeNull();
  });

  it("keeps disabled chain fixtures out of the registry while formatting supplied links", () => {
    const disabledAvalanche = {
      key: "avalanche",
      family: "evm",
      explorer: {
        name: "Snowtrace",
        baseUrl: "https://snowtrace.io",
        txPath: "/tx/{value}",
        addressPath: "/address/{value}",
        contractPath: null,
      },
    } as const satisfies Pick<Chain, "family" | "explorer"> & { readonly key: string };

    expect(isChainKey(disabledAvalanche.key)).toBe(false);
    expect(chainByKey(disabledAvalanche.key)).toBeNull();
    expect(resolveChainKey(disabledAvalanche.key)).toBeNull();
    expect(cctpDomainName(1)).toBe("Avalanche");
    expect(txUrl(disabledAvalanche, "0xabc")).toBe("https://snowtrace.io/tx/0xabc");
    expect(addressUrl(disabledAvalanche, "0x0000000000000000000000000000000000000001")).toBe(
      "https://snowtrace.io/address/0x0000000000000000000000000000000000000001",
    );
  });

  it("selects by canonical identity and network, never by display labels", () => {
    const ethereum = chain("ethereum");
    const sepolia = chain("sepolia");

    expect(ethereum.explorer.name).toBe(sepolia.explorer.name);
    expect(chainByKey(ethereum.name)).toBeNull();
    expect(chainByKey(sepolia.name)).toBeNull();

    const selectedMainnet = chainByEvmId(1);
    const selectedTestnet = chainByEvmId(11_155_111);
    const selectedByDomain = chainByCctpDomain(27, "testnet");
    expect(selectedMainnet?.key).toBe("ethereum");
    expect(selectedTestnet?.key).toBe("sepolia");
    expect(selectedByDomain?.key).toBe("stellar-testnet");
  });

  it("reports identifier-not-found without guessing a fallback chain", () => {
    const unknown = "solana";
    expect(isChainKey(unknown)).toBe(false);
    expect(chainByKey(unknown)).toBeNull();
    expect(resolveChainKey(unknown)).toBeNull();
    expect(canonicalChainKeyFor(unknown)).toBeNull();
    expect(chainAliasDeprecationHint(unknown)).toBeNull();
    expect(chainKeyFromId(999_999)).toBeNull();

    if (isChainKey(unknown)) {
      void chain(unknown);
    }

    expect(() => chain(unknown as ChainKey)).toThrow(RangeError);

    // @ts-expect-error "solana" is not a ChainKey
    const invalid: ChainKey = "solana";
    expect(invalid).toBe("solana");
  });
});
