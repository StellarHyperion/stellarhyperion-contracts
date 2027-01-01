import { describe, expect, it, vi } from "vitest";
import {
  CCTP_DOMAIN_NAMES,
  CHAINS,
  CHAIN_ALIASES,
  CHAIN_KEYS,
  MAINNET_CHAINS,
  TESTNET_CHAINS,
  asCctpDomain,
  asEvmChainId,
  addressUrl,
  canonicalChainKeyFor,
  cctpDomainName,
  chain,
  chainAliasDeprecationHint,
  chainByCctpDomain,
  chainByEvmId,
  chainByKey,
  chainKeyFromId,
  chainInventoryFor,
  chainsFor,
  compareChainRegistries,
  evmChainsFor,
  explorerAvailabilityFor,
  explorerLinkAvailability,
  finalitySeconds,
  formatRegistryDiffReport,
  isChainKey,
  isEvmChain,
  isStellarChain,
  resolveChainKey,
  stellarChainFor,
  txUrl,
  type ChainRegistrySnapshot,
} from "../src/chains.js";
import { C_ADDR, G_ADDR } from "./fixtures.js";

const DISABLED_AVALANCHE_FIXTURE = {
  key: "avalanche",
  family: "evm",
  explorer: {
    name: "Snowtrace",
    baseUrl: "https://snowtrace.io",
    txPath: "/tx/{value}",
    addressPath: "/address/{value}",
    contractPath: null,
  },
} as const;

const DISABLED_STELLAR_FUTURENET_FIXTURE = {
  key: "stellar-futurenet",
  family: "stellar",
  explorer: {
    name: "Stellar Expert",
    baseUrl: "https://stellar.expert/explorer/futurenet",
    txPath: "/tx/{value}",
    addressPath: "/account/{value}",
    contractPath: "/contract/{value}",
  },
} as const;

/** A complete registry fixture with entries inserted in a deliberately shuffled order. */
const SHUFFLED_REGISTRY_FIXTURE: ChainRegistrySnapshot = {
  sepolia: CHAINS.sepolia,
  stellar: CHAINS.stellar,
  "arc-testnet": CHAINS["arc-testnet"],
  base: CHAINS.base,
  local: CHAINS.local,
  "stellar-testnet": CHAINS["stellar-testnet"],
  arc: CHAINS.arc,
  ethereum: CHAINS.ethereum,
  "base-sepolia": CHAINS["base-sepolia"],
};

/** Narrow to an EVM chain, so a test can read a field only that family has. */
function evm(key: Parameters<typeof chain>[0]) {
  const entry = chain(key);
  if (!isEvmChain(entry)) throw new Error(`${key} is not an EVM chain`);
  return entry;
}

/** Narrow to a Stellar chain, so a test can read a field only that family has. */
function stellar(key: Parameters<typeof chain>[0]) {
  const entry = chain(key);
  if (!isStellarChain(entry)) throw new Error(`${key} is not a Stellar chain`);
  return entry;
}

describe("the registry as a whole", () => {
  it("has a key for every entry and an entry for every key", () => {
    for (const key of CHAIN_KEYS) {
      expect(chain(key).key).toBe(key);
    }
    expect(CHAIN_KEYS.length).toBe(Object.keys(CHAINS).length);
  });

  it("splits cleanly into mainnet and testnet with nothing left over", () => {
    expect([...MAINNET_CHAINS, ...TESTNET_CHAINS].sort()).toEqual([...CHAIN_KEYS].sort());
    expect(MAINNET_CHAINS.some((key) => TESTNET_CHAINS.includes(key))).toBe(false);
  });

  it("gives every chain a name, an explorer and a family", () => {
    for (const key of CHAIN_KEYS) {
      const entry = chain(key);
      expect(entry.name.length).toBeGreaterThan(0);
      expect(entry.explorer.baseUrl.startsWith("https://")).toBe(true);
      expect([isStellarChain(entry), isEvmChain(entry)].filter(Boolean).length).toBe(1);
    }
  });

  it("uses https everywhere, because an rpc url over http is a downgrade attack", () => {
    for (const key of CHAIN_KEYS) {
      if (key === "local") continue;
      const entry = chain(key);
      expect(entry.defaultRpcUrl.startsWith("https://")).toBe(true);
    }
  });

  it("uses http on local chain for local development", () => {
    const entry = chain("local");
    expect(entry.defaultRpcUrl.startsWith("http://")).toBe(true);
  });

  it("recognises its own keys and nothing else", () => {
    expect(isChainKey("stellar")).toBe(true);
    expect(isChainKey("solana")).toBe(false);
    expect(chainByKey("solana")).toBeNull();
    expect(chainByKey("arc")?.key).toBe("arc");
  });

  it("refuses to pretend an unknown key is a chain", () => {
    // @ts-expect-error the point of the test is the runtime guard behind the type
    expect(() => chain("solana")).toThrow();
  });
});

describe("telling the two families apart", () => {
  it("narrows a Stellar chain to the fields only it has", () => {
    const entry = chain("stellar");
    expect(isStellarChain(entry)).toBe(true);
    if (isStellarChain(entry)) {
      expect(entry.networkPassphrase).toBe("Public Global Stellar Network ; September 2015");
      expect(entry.defaultHorizonUrl.startsWith("https://")).toBe(true);
      expect(entry.decimals).toBe(7);
    }
  });

  it("has the testnet passphrase on the testnet, which is the one people paste wrong", () => {
    const entry = chain("stellar-testnet");
    if (isStellarChain(entry)) {
      expect(entry.networkPassphrase).toBe("Test SDF Network ; September 2015");
      expect(entry.friendbotUrl).toBe("https://friendbot.stellar.org");
    }
  });

  it("narrows an EVM chain to its chain id", () => {
    const entry = chain("base");
    expect(isEvmChain(entry)).toBe(true);
    if (isEvmChain(entry)) expect(entry.chainId).toBe(8453);
  });

  it("finds exactly one Stellar chain per network", () => {
    expect(stellarChainFor("mainnet").key).toBe("stellar");
    expect(stellarChainFor("testnet").key).toBe("stellar-testnet");
  });

  it("lists only the matching network", () => {
    for (const entry of chainsFor("mainnet")) expect(entry.network).toBe("mainnet");
    for (const entry of evmChainsFor("testnet")) {
      expect(entry.network).toBe("testnet");
      expect(entry.family).toBe("evm");
    }
  });

  it("exposes a consumer inventory scoped to one environment", () => {
    const mainnet = chainInventoryFor("mainnet");
    const testnet = chainInventoryFor("testnet");

    expect(mainnet.map((entry) => entry.canonicalId)).toEqual([
      "stellar",
      "ethereum",
      "base",
      "arc",
    ]);
    expect(testnet.map((entry) => entry.canonicalId)).toEqual([
      "stellar-testnet",
      "sepolia",
      "base-sepolia",
      "arc-testnet",
      "local",
    ]);
    expect(testnet.some((entry) => entry.canonicalId === "stellar")).toBe(false);
    expect(testnet.some((entry) => entry.displayName === "Ethereum")).toBe(false);
    expect(testnet.find((entry) => entry.canonicalId === "sepolia")).toMatchObject({
      canonicalId: "sepolia",
      displayName: "Ethereum Sepolia",
      addressFormats: ["evm-hex"],
    });
    expect(testnet.find((entry) => entry.canonicalId === "stellar-testnet")).toMatchObject({
      canonicalId: "stellar-testnet",
      displayName: "Stellar Testnet",
      addressFormats: [
        "stellar-account-strkey",
        "stellar-contract-strkey",
        "stellar-muxed-account-strkey",
      ],
    });
  });
});

describe("chain ids", () => {
  it("are unique, because a duplicate silently sends to the wrong chain", () => {
    const ids = evmChainsFor("mainnet")
      .concat(evmChainsFor("testnet"))
      .map((entry) => entry.chainId);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("look up the chain a wallet says it is on", () => {
    expect(chainByEvmId(1)?.key).toBe("ethereum");
    expect(chainByEvmId(8453)?.key).toBe("base");
    expect(chainByEvmId(84_532)?.key).toBe("base-sepolia");
    expect(chainByEvmId(31_337)?.key).toBe("local");
    expect(chainByEvmId(1337)?.key).toBe("local");
    expect(chainByEvmId(999_999)).toBeNull();
  });

  it("keeps EVM chain ids and Circle domains distinct at SDK call sites", () => {
    const chainId = asEvmChainId(8453);
    const domain = asCctpDomain(6);
    expect(chainByEvmId(chainId)?.key).toBe("base");
    expect(chainByCctpDomain(domain, "mainnet")?.key).toBe("base");
    // @ts-expect-error an EVM chain id is not a Circle CCTP domain
    chainByCctpDomain(chainId, "mainnet");
    expect(() => asCctpDomain(-1)).toThrow(RangeError);
    expect(() => asEvmChainId(1.5)).toThrow(RangeError);
  });
});

describe("CCTP domains", () => {
  it("knows Stellar is twenty seven and Arc is twenty six", () => {
    const stellar = chain("stellar");
    if (isStellarChain(stellar)) expect(stellar.cctpDomain).toBe(27);
    const arc = chain("arc");
    if (isEvmChain(arc)) expect(arc.cctpDomain).toBe(26);
  });

  it("shares a domain between a chain and its testnet, which is how Circle numbers them", () => {
    // Domain is per chain, not per network. Ethereum and Sepolia are both zero, and a lookup
    // that ignored the network would answer with whichever it found first.
    expect(chainByCctpDomain(asCctpDomain(0), "mainnet")?.key).toBe("ethereum");
    expect(chainByCctpDomain(asCctpDomain(0), "testnet")?.key).toBe("sepolia");
    expect(chainByCctpDomain(asCctpDomain(6), "mainnet")?.key).toBe("base");
    expect(chainByCctpDomain(asCctpDomain(6), "testnet")?.key).toBe("base-sepolia");
  });

  it("answers null for a domain it has no chain for", () => {
    expect(chainByCctpDomain(asCctpDomain(99), "mainnet")).toBeNull();
  });

  it("names a domain even when there is no chain entry for it", () => {
    // An indexer reading a message from a chain Hyperion does not route to still has to put
    // something on the screen.
    expect(CCTP_DOMAIN_NAMES[27]).toBe("Stellar");
    expect(CCTP_DOMAIN_NAMES[26]).toBe("Arc");
    expect(cctpDomainName(asCctpDomain(0))).toBe("Ethereum");
    expect(cctpDomainName(asCctpDomain(4_242))).toContain("4242");
  });
});

describe("legacy chain aliases", () => {
  it("maps every alias at a chain the registry knows, and never at a canonical key", () => {
    for (const [alias, key] of Object.entries(CHAIN_ALIASES)) {
      expect(isChainKey(key)).toBe(true);
      expect(CHAINS[key].key).toBe(key);
      // A spelling that is itself a key would make the alias table fight the registry.
      expect(isChainKey(alias)).toBe(false);
      expect(chainByKey(alias)).toBeNull();
      expect(canonicalChainKeyFor(alias)).toBe(key);
    }
    expect(new Set(Object.keys(CHAIN_ALIASES)).size).toBe(Object.keys(CHAIN_ALIASES).length);
  });

  it("reports the canonical key, the registry entry and a hint for a legacy alias", () => {
    const lookup = resolveChainKey("eth");
    expect(lookup?.key).toBe("ethereum");
    expect(lookup?.chain).toBe(CHAINS.ethereum);
    expect(lookup?.alias).toBe("eth");
    expect(lookup?.deprecationHint).toContain("eth");
    expect(lookup?.deprecationHint).toContain("ethereum");
    expect(lookup?.deprecationHint).toContain("canonical");

    for (const [alias, key] of Object.entries(CHAIN_ALIASES)) {
      const resolved = resolveChainKey(alias);
      expect(resolved?.key).toBe(key);
      expect(resolved?.chain.key).toBe(key);
      expect(resolved?.alias).toBe(alias);
      expect(resolved?.deprecationHint).toBe(chainAliasDeprecationHint(alias));
      expect(chainAliasDeprecationHint(alias)).toContain(key);
    }
  });

  it("reports a null alias and a null hint for input that was already canonical", () => {
    for (const key of CHAIN_KEYS) {
      const resolved = resolveChainKey(key);
      expect(resolved?.key).toBe(key);
      expect(resolved?.chain).toBe(CHAINS[key]);
      expect(resolved?.alias).toBeNull();
      expect(resolved?.deprecationHint).toBeNull();
      expect(chainAliasDeprecationHint(key)).toBeNull();
    }
  });

  it("trims surrounding whitespace, because saved preferences grow it", () => {
    const resolved = resolveChainKey("  stellar-mainnet  ");
    expect(resolved?.key).toBe("stellar");
    expect(resolved?.alias).toBe("stellar-mainnet");
    expect(resolved?.chain).toBe(CHAINS.stellar);
  });

  it("does not make an unknown alias silently succeed", () => {
    for (const unknown of ["solana", "eth-mainnet", "ETH", "stellarMainnet", ""]) {
      expect(canonicalChainKeyFor(unknown)).toBeNull();
      expect(chainAliasDeprecationHint(unknown)).toBeNull();
      expect(resolveChainKey(unknown)).toBeNull();
      expect(isChainKey(unknown)).toBe(false);
      expect(chainByKey(unknown)).toBeNull();
    }
  });

  it("keeps the alias lookup case sensitive, matching the capitalised Axelar ids it carries", () => {
    expect(resolveChainKey("Ethereum")?.key).toBe("ethereum");
    expect(resolveChainKey("Base")?.key).toBe("base");
    expect(resolveChainKey("ethereum")?.alias).toBeNull();
    expect(resolveChainKey("base-mainnet")?.key).toBe("base");
    expect(resolveChainKey("hardhat")?.key).toBe("local");
    expect(resolveChainKey("stellar-mainnet")?.key).toBe("stellar");
    // The capitalized id of a chain with no alias entry stays unknown rather than folding.
    expect(resolveChainKey("STELLAR")).toBeNull();
  });
});

describe("Arc, which is the odd one out", () => {
  it("has USDC as its native currency", () => {
    expect(evm("arc").nativeCurrency.symbol).toBe("USDC");
  });

  it("records the eighteen against six decimals split, because that is the expensive mistake", () => {
    // Gas is accounted in eighteen decimals; the ERC-20 has six. A quote that mixed them up
    // would be out by a factor of a million.
    const arc = evm("arc");
    expect(arc.nativeCurrency.decimals).toBe(18);
    expect(arc.quirks.length).toBeGreaterThan(0);
    expect(arc.quirks.join(" ")).toMatch(/decimal/i);
  });

  it("is final in one confirmation", () => {
    const arc = evm("arc");
    expect(arc.confirmations).toBe(1);
    expect(finalitySeconds(arc)).toBeGreaterThan(0);
  });
});

describe("explorer links", () => {
  it("reports transaction and account deep-link availability for every known chain", () => {
    for (const key of CHAIN_KEYS) {
      expect(explorerAvailabilityFor(key)).toEqual({ transaction: true, account: true });
    }
  });

  it("reports missing deep-link paths as unavailable", () => {
    expect(explorerLinkAvailability({ txPath: "/tx/{value}" })).toEqual({
      transaction: true,
      account: false,
    });
    expect(explorerLinkAvailability({ addressPath: "/address/{value}" })).toEqual({
      transaction: false,
      account: true,
    });
    expect(explorerLinkAvailability({ txPath: "", addressPath: "" })).toEqual({
      transaction: false,
      account: false,
    });
    expect(explorerLinkAvailability(undefined)).toEqual({
      transaction: false,
      account: false,
    });
  });

  it("preserves strict unknown-chain lookup without contacting an explorer service", () => {
    const fetchSpy = vi.fn(() => {
      throw new Error("explorer service must never be requested");
    });
    vi.stubGlobal("fetch", fetchSpy);

    try {
      expect(explorerAvailabilityFor("solana")).toBeNull();
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("builds a transaction url for both families", () => {
    expect(txUrl(chain("base"), "0xabc")).toContain("0xabc");
    expect(txUrl(chain("stellar"), "abc123")).toContain("abc123");
  });

  it("sends a Soroban contract to the contract page and an account to the account page", () => {
    // Stellar Expert keeps them apart, and a C address on the account path is a dead link.
    const stellar = chain("stellar");
    expect(addressUrl(stellar, C_ADDR)).toContain("contract");
    expect(addressUrl(stellar, G_ADDR)).toContain("account");
  });

  it("builds an address url on an EVM chain", () => {
    expect(addressUrl(chain("arc"), "0x0000000000000000000000000000000000000001")).toContain(
      "0x0000000000000000000000000000000000000001",
    );
  });

  it("does not produce a double slash, which breaks some explorers", () => {
    for (const key of CHAIN_KEYS) {
      const url = txUrl(chain(key), "deadbeef");
      expect(url.slice("https://".length)).not.toContain("//");
    }
  });

  it("formats known but disabled chain fixtures without enabling them", () => {
    expect(CCTP_DOMAIN_NAMES[1]).toBe("Avalanche");
    for (const fixture of [DISABLED_AVALANCHE_FIXTURE, DISABLED_STELLAR_FUTURENET_FIXTURE]) {
      expect(isChainKey(fixture.key)).toBe(false);
      expect(chainByKey(fixture.key)).toBeNull();
    }

    expect(txUrl(DISABLED_AVALANCHE_FIXTURE, "0xabc")).toBe("https://snowtrace.io/tx/0xabc");
    expect(
      addressUrl(DISABLED_AVALANCHE_FIXTURE, "0x0000000000000000000000000000000000000001"),
    ).toBe("https://snowtrace.io/address/0x0000000000000000000000000000000000000001");
    expect(addressUrl(DISABLED_STELLAR_FUTURENET_FIXTURE, C_ADDR)).toBe(
      "https://stellar.expert/explorer/futurenet/contract/" + C_ADDR,
    );
    expect(addressUrl(DISABLED_STELLAR_FUTURENET_FIXTURE, G_ADDR)).toBe(
      "https://stellar.expert/explorer/futurenet/account/" + G_ADDR,
    );
  });
});

describe("display labels shared across networks", () => {
  // The explorer label already collides today: mainnet and testnet entries for the same
  // family point at the same explorer brand. Relabelling the chain name and short name
  // to match as well must not merge the two records, because selection is by canonical
  // key, chain id and network-scoped CCTP domain, never by what is shown on screen.
  const pairs = [
    { label: "Ethereum", mainnet: "ethereum", testnet: "sepolia" },
    { label: "Base", mainnet: "base", testnet: "base-sepolia" },
    { label: "Arc", mainnet: "arc", testnet: "arc-testnet" },
  ] as const;

  it("selects by canonical identity when name, short name and explorer label all collide", () => {
    for (const { label, mainnet, testnet } of pairs) {
      const main = chain(mainnet);
      const test = chain(testnet);
      expect(main.explorer.name).toBe(test.explorer.name);

      const records = [main, test].map((entry) => ({
        ...entry,
        name: label,
        shortName: label,
        explorer: { ...entry.explorer, name: label },
      }));
      expect(records[0]?.name).toBe(records[1]?.name);
      expect(records[0]?.shortName).toBe(records[1]?.shortName);
      expect(records[0]?.explorer.name).toBe(records[1]?.explorer.name);

      // The shared label itself is not a key and selects nothing.
      expect(isChainKey(label)).toBe(false);
      expect(chainByKey(label)).toBeNull();

      expect(chainByKey(mainnet)).toBe(main);
      expect(chainByKey(testnet)).toBe(test);
      expect(main).not.toBe(test);
      expect(main.network).toBe("mainnet");
      expect(test.network).toBe("testnet");
      expect(chainsFor("mainnet")).toContain(main);
      expect(chainsFor("mainnet")).not.toContain(test);
      expect(chainsFor("testnet")).toContain(test);
      expect(chainsFor("testnet")).not.toContain(main);

      // Same CCTP domain on both sides, separated only by the network argument.
      expect(main.cctpDomain).not.toBeNull();
      expect(test.cctpDomain).toBe(main.cctpDomain);
      if (main.cctpDomain === null) throw new Error(`${mainnet} should have a CCTP domain`);
      const domain = main.cctpDomain;
      expect(chainByCctpDomain(domain, "mainnet")?.key).toBe(mainnet);
      expect(chainByCctpDomain(domain, "testnet")?.key).toBe(testnet);

      // Wallet-reported chain ids stay distinct and resolve back to the right key.
      expect(evm(mainnet).chainId).not.toBe(evm(testnet).chainId);
      expect(chainByEvmId(evm(mainnet).chainId)?.key).toBe(mainnet);
      expect(chainByEvmId(evm(testnet).chainId)?.key).toBe(testnet);
      expect(chainKeyFromId(evm(mainnet).chainId)).toBe(mainnet);
      expect(chainKeyFromId(evm(testnet).chainId)).toBe(testnet);
    }
  });

  it("keeps the Stellar pair apart by passphrase when their explorer label collides", () => {
    const main = chain("stellar");
    const test = chain("stellar-testnet");
    expect(main.explorer.name).toBe(test.explorer.name);
    expect(main.cctpDomain).toBe(test.cctpDomain);
    expect(chainByCctpDomain(asCctpDomain(27), "mainnet")?.key).toBe("stellar");
    expect(chainByCctpDomain(asCctpDomain(27), "testnet")?.key).toBe("stellar-testnet");
    if (isStellarChain(main) && isStellarChain(test)) {
      expect(main.networkPassphrase).not.toBe(test.networkPassphrase);
    } else {
      throw new Error("both Stellar entries should narrow to StellarChain");
    }
  });

  it("serializes colliding records without merging their canonical identities", () => {
    for (const { label, mainnet, testnet } of pairs) {
      const records = [chain(mainnet), chain(testnet)].map((entry) => ({
        ...entry,
        name: label,
        shortName: label,
        explorer: { ...entry.explorer, name: label },
      }));
      const restored = JSON.parse(JSON.stringify(records)) as typeof records;
      expect(restored.map((entry) => entry.name)).toEqual([label, label]);
      expect(restored.map((entry) => entry.key)).toEqual([mainnet, testnet]);
      expect(restored.map((entry) => entry.network)).toEqual(["mainnet", "testnet"]);
      expect(restored[0]?.axelarName).not.toBe(restored[1]?.axelarName);
      expect(restored[0]?.explorer.baseUrl).not.toBe(restored[1]?.explorer.baseUrl);

      // A consumer that persists only the canonical selection restores the same chain
      // from each record, even though both displayed the same label when saved.
      const saved = JSON.parse(
        JSON.stringify(restored.map((entry) => ({ key: entry.key, network: entry.network }))),
      ) as { key: string; network: string }[];
      for (const selection of saved) {
        const selected = chainByKey(selection.key);
        expect(selected?.key).toBe(selection.key);
        expect(selected?.network).toBe(selection.network);
      }
    }
  });
});

describe("finality", () => {
  it("is a positive number of seconds everywhere", () => {
    for (const key of CHAIN_KEYS) {
      expect(finalitySeconds(chain(key))).toBeGreaterThan(0);
    }
  });
});

describe("registry diff", () => {
  it("compares canonical entries after an explicit sort instead of insertion order", () => {
    const fixtureKeys = Object.keys(SHUFFLED_REGISTRY_FIXTURE);
    const sortedFixtureKeys = [...fixtureKeys].sort();
    // The fixture is not in canonical order, so a passing comparison cannot rely on insertion.
    expect(fixtureKeys).not.toEqual(sortedFixtureKeys);
    expect(sortedFixtureKeys).toEqual([...CHAIN_KEYS].sort());

    const report = compareChainRegistries(SHUFFLED_REGISTRY_FIXTURE, CHAINS);
    expect(report).toEqual({ total: 0, changes: [], groups: [] });
  });

  it("still reports meaningful differences from a shuffled registry fixture", () => {
    const changed = {
      ...SHUFFLED_REGISTRY_FIXTURE,
      base: { ...evm("base"), shortName: "Base Fixture" },
      sepolia: { ...evm("sepolia"), axelarName: null },
    };
    const report = compareChainRegistries(SHUFFLED_REGISTRY_FIXTURE, changed);

    expect(report.total).toBe(2);
    expect(report.changes).toEqual([
      {
        environment: "mainnet",
        category: "label",
        field: "shortName",
        chain: "base",
        change: "changed",
        before: "Base",
        after: "Base Fixture",
      },
      {
        environment: "testnet",
        category: "alias",
        field: "axelarName",
        chain: "sepolia",
        change: "removed",
        before: "ethereum-sepolia",
        after: null,
      },
    ]);
    expect(formatRegistryDiffReport(report)).toContain('base: "Base" -> "Base Fixture"');
    expect(formatRegistryDiffReport(report)).toContain('sepolia: "ethereum-sepolia" -> absent');

    const explorerChange = {
      ...SHUFFLED_REGISTRY_FIXTURE,
      arc: {
        ...evm("arc"),
        explorer: { ...CHAINS.arc.explorer, baseUrl: "https://arc.example.invalid" },
      },
    };
    expect(compareChainRegistries(SHUFFLED_REGISTRY_FIXTURE, explorerChange).total).toBe(1);
  });

  it("reports no changes for the registry against itself", () => {
    const report = compareChainRegistries(CHAINS, CHAINS);
    expect(report).toEqual({ total: 0, changes: [], groups: [] });
    expect(formatRegistryDiffReport(report)).toBe(
      "registry diff: no label, alias, explorer or environment changes\n",
    );
  });

  it("groups label, alias and explorer changes by environment and then by field", () => {
    const before = { sepolia: CHAINS.sepolia, base: CHAINS.base, stellar: CHAINS.stellar };
    const after = {
      stellar: { ...stellar("stellar"), shortName: "Stellar main" },
      base: { ...evm("base"), name: "Base Chain" },
      sepolia: {
        ...evm("sepolia"),
        axelarName: null,
        explorer: { ...CHAINS.sepolia.explorer, baseUrl: "https://sepolia.example.invalid" },
      },
    };
    const report = compareChainRegistries(before, after);

    expect(report.total).toBe(4);
    expect(report.groups.map((group) => group.environment)).toEqual(["mainnet", "testnet"]);
    expect(report.groups[0]?.fields.map((group) => group.field)).toEqual(["name", "shortName"]);
    expect(report.groups[1]?.fields.map((group) => group.field)).toEqual([
      "axelarName",
      "explorer.baseUrl",
    ]);
    expect(report.changes.map((change) => change.category)).toEqual([
      "label",
      "label",
      "alias",
      "explorer",
    ]);
    expect(formatRegistryDiffReport(report)).toBe(
      [
        "registry diff: 4 label, alias, explorer or environment changes",
        "mainnet",
        "  name",
        '    base: "Base" -> "Base Chain"',
        "  shortName",
        '    stellar: "Stellar" -> "Stellar main"',
        "testnet",
        "  axelarName",
        '    sepolia: "ethereum-sepolia" -> absent',
        "  explorer.baseUrl",
        '    sepolia: "https://sepolia.etherscan.io" -> "https://sepolia.example.invalid"',
        "",
      ].join("\n"),
    );
    // Plain data only, so CI can keep the report as JSON and assert on it later.
    expect(JSON.parse(JSON.stringify(report)) as unknown).toEqual(report);
  });

  it("is deterministic whatever order either snapshot lists its entries in", () => {
    const changed = {
      base: { ...evm("base"), name: "Base Chain" },
      arc: { ...evm("arc"), axelarName: "arc" },
      sepolia: { ...evm("sepolia"), shortName: "Sepolia test" },
    };
    const reversed = { sepolia: changed.sepolia, arc: changed.arc, base: changed.base };
    expect(compareChainRegistries(CHAINS, reversed)).toEqual(
      compareChainRegistries(CHAINS, changed),
    );
  });

  it("reports an added chain field by field and leaves its absent values out", () => {
    const report = compareChainRegistries({}, { arc: CHAINS.arc });
    // Arc has no Axelar alias and no explorer contract path, so neither is an addition.
    expect(report.changes.map((change) => change.field)).toEqual([
      "network",
      "name",
      "shortName",
      "explorer.name",
      "explorer.baseUrl",
      "explorer.txPath",
      "explorer.addressPath",
    ]);
    expect(report.changes.every((change) => change.change === "added")).toBe(true);
    expect(report.changes.every((change) => change.before === null)).toBe(true);
    expect(report.groups).toHaveLength(1);
    expect(report.groups[0]?.environment).toBe("mainnet");
  });

  it("groups a removed chain under the environment it was removed from", () => {
    const report = compareChainRegistries({ stellar: CHAINS.stellar }, {});
    expect(report.total).toBe(9);
    expect(report.changes.every((change) => change.change === "removed")).toBe(true);
    expect(report.changes.every((change) => change.after === null)).toBe(true);
    expect(report.groups[0]?.environment).toBe("mainnet");
    expect(report.changes.map((change) => change.field)).toContain("explorer.contractPath");
  });

  it("calls an alias appearing or disappearing added and removed, not changed", () => {
    const report = compareChainRegistries(
      { arc: CHAINS.arc, sepolia: CHAINS.sepolia },
      {
        arc: { ...evm("arc"), axelarName: "arc" },
        sepolia: { ...evm("sepolia"), axelarName: null },
      },
    );
    expect(report.changes).toEqual([
      {
        environment: "mainnet",
        category: "alias",
        field: "axelarName",
        chain: "arc",
        change: "added",
        before: null,
        after: "arc",
      },
      {
        environment: "testnet",
        category: "alias",
        field: "axelarName",
        chain: "sepolia",
        change: "removed",
        before: "ethereum-sepolia",
        after: null,
      },
    ]);
  });

  it("does not let a chain move environment without saying so", () => {
    const report = compareChainRegistries(
      { base: CHAINS.base },
      { base: { ...evm("base"), network: "testnet" as const } },
    );
    expect(report.changes).toEqual([
      {
        environment: "testnet",
        category: "environment",
        field: "network",
        chain: "base",
        change: "changed",
        before: "mainnet",
        after: "testnet",
      },
    ]);
    expect(formatRegistryDiffReport(report)).toContain("1 label, alias, explorer or environment");
  });

  it("ignores routing and deployment facts, which are compared elsewhere", () => {
    const report = compareChainRegistries(
      { base: CHAINS.base, stellar: CHAINS.stellar },
      {
        base: {
          ...evm("base"),
          chainId: asEvmChainId(9999),
          cctpDomain: asCctpDomain(99),
          defaultRpcUrl: "https://rpc.example.invalid",
          quirks: [],
        },
        stellar: {
          ...stellar("stellar"),
          networkPassphrase: "Some other network ; September 2015",
          defaultRpcUrl: "https://rpc.example.invalid",
        },
      },
    );
    expect(report.total).toBe(0);
  });

  it("keeps a label with a quote or a newline on one report line", () => {
    const report = compareChainRegistries(
      { base: CHAINS.base },
      { base: { ...evm("base"), name: 'Base "Chain"\nNext' } },
    );
    const lines = formatRegistryDiffReport(report).trimEnd().split("\n");
    expect(lines).toHaveLength(4);
    expect(lines[3]).toBe('    base: "Base" -> "Base \\"Chain\\"\\nNext"');
  });

  it("refuses an entry filed under another chain's key", () => {
    expect(() => compareChainRegistries({ base: CHAINS.ethereum }, {})).toThrow(
      "registry entry ethereum is filed under base",
    );
  });
});
