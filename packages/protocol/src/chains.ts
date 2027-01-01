/**
 * The chains Hyperion connects, with the numbers that are easy to get wrong.
 *
 * Every value here was read off a primary source rather than remembered, and the source is named
 * in a comment beside it. The architecture plan is blunt about why: a chain id, a CCTP domain or a
 * contract address that is almost right is worse than one that is missing, because a missing value
 * fails loudly at startup and a wrong one delivers somebody's money to a place it cannot be
 * recovered from.
 *
 * Two traps are encoded rather than explained:
 *
 * - CCTP domains are not chain ids and have no relationship to them. Stellar is domain 27 and Arc
 *   is domain 26, and both numbers look like nothing in particular.
 * - Arc's native gas token is USDC, which it accounts for internally at eighteen decimals while the
 *   ERC-20 everybody actually holds reports six. Both numbers are correct about different things,
 *   and a conversion that picks the wrong one is off by a factor of a trillion.
 */

/** Which half of the bridge a chain sits on. Determines the address format, not much else. */
export type ChainFamily = "stellar" | "evm";

/** Mainnet or testnet. Never mixed inside a single deployment record. */
export type NetworkMode = "mainnet" | "testnet";

declare const evmChainIdBrand: unique symbol;
/** An EVM chain id, kept distinct from provider-specific numeric domains. */
export type EvmChainId = number & { readonly [evmChainIdBrand]: true };

declare const cctpDomainBrand: unique symbol;
/** A Circle CCTP domain, kept distinct from EVM chain ids. */
export type CctpDomain = number & { readonly [cctpDomainBrand]: true };

function providerNumber(value: number, label: string, minimum: number): number {
  if (!Number.isInteger(value) || value < minimum || value > 0xffff_ffff) {
    throw new RangeError(`${label} must be an integer from ${String(minimum)} through 4294967295`);
  }
  return value;
}

/** Explicitly convert an external numeric value to the EVM chain-id domain. */
export function asEvmChainId(value: number): EvmChainId {
  return providerNumber(value, "EVM chain id", 1) as EvmChainId;
}

/** Explicitly convert an external numeric value to the Circle CCTP domain. */
export function asCctpDomain(value: number): CctpDomain {
  return providerNumber(value, "CCTP domain", 0) as CctpDomain;
}

/** Hyperion's own name for a chain, which is what travels in a `Destination`. */
export type ChainKey =
  | "stellar"
  | "stellar-testnet"
  | "ethereum"
  | "sepolia"
  | "base"
  | "base-sepolia"
  | "arc"
  | "arc-testnet"
  | "local";

interface ChainBase {
  readonly key: ChainKey;
  readonly family: ChainFamily;
  readonly network: NetworkMode;
  /** What to call it on screen. */
  readonly name: string;
  /** A short form for a tight column. */
  readonly shortName: string;
  /**
   * Circle's domain number, or null where CCTP does not go. Not a chain id, not derived from one,
   * and not guessable.
   */
  readonly cctpDomain: CctpDomain | null;
  /**
   * Axelar's own name for this chain, or null where Axelar does not list it.
   *
   * Read out of `axelar-chains-config/info` in axelarnetwork/axelar-contract-deployments, which is
   * where Axelar publishes these, rather than guessed. Guessing does not work here: the mainnet id
   * for Ethereum is "Ethereum" with a capital letter while the testnet one is "ethereum-sepolia"
   * without, and Stellar's testnet id carries a version suffix that moves when Axelar redeploys.
   *
   * Still only a default. The adapters take this string explicitly in `setPeer` and `link_chain`,
   * so the deployment record is what a live contract is actually comparing against.
   */
  readonly axelarName: string | null;
  /** Where to send somebody who wants to see a transaction with their own eyes. */
  readonly explorer: ExplorerLinks;
}

export interface ExplorerLinks {
  readonly name: string;
  readonly baseUrl: string;
  /** `{value}` is substituted. Separate templates because no two explorers agree on the paths. */
  readonly txPath: string;
  readonly addressPath: string;
  /** Soroban contracts get their own page on Stellar explorers. Null on EVM chains. */
  readonly contractPath: string | null;
}

/** Whether a chain's explorer can link directly to transactions and accounts. */
export interface ExplorerAvailability {
  readonly transaction: boolean;
  readonly account: boolean;
}

/**
 * Report available deep links from explorer metadata without contacting an explorer service.
 *
 * A missing or empty path means that link type is unavailable. This accepts partial metadata so
 * consumers can use the same check while reading older or incomplete registry snapshots.
 */
export function explorerLinkAvailability(
  explorer: Partial<Pick<ExplorerLinks, "txPath" | "addressPath">> | null | undefined,
): ExplorerAvailability {
  return {
    transaction: typeof explorer?.txPath === "string" && explorer.txPath.length > 0,
    account: typeof explorer?.addressPath === "string" && explorer.addressPath.length > 0,
  };
}

export interface StellarChain extends ChainBase {
  readonly family: "stellar";
  /** Signed into every transaction, and the reason a testnet signature is useless on mainnet. */
  readonly networkPassphrase: string;
  readonly defaultRpcUrl: string;
  readonly defaultHorizonUrl: string;
  /** Testnet only. Mainnet XLM has to be bought like everything else. */
  readonly friendbotUrl: string | null;
  /** Stellar's native precision. Seven, and the source of the one digit mismatch with USDC. */
  readonly decimals: 7;
  /** Roughly how long a ledger takes, which is what a Stellar flow window is measured in. */
  readonly ledgerSeconds: number;
}

export interface EvmChain extends ChainBase {
  readonly family: "evm";
  readonly chainId: EvmChainId;
  readonly defaultRpcUrl: string;
  readonly defaultWsUrl: string | null;
  readonly nativeCurrency: NativeCurrency;
  /** Rough block time in seconds, used to turn confirmations into an honest estimate. */
  readonly blockSeconds: number;
  /**
   * How many blocks the indexer waits before it believes a log.
   *
   * One on a chain with deterministic finality, more where a reorg is a real thing that happens.
   */
  readonly confirmations: number;
  /** Anything about this chain that will bite somebody who assumes it behaves like Ethereum. */
  readonly quirks: readonly string[];
}

export interface NativeCurrency {
  readonly name: string;
  readonly symbol: string;
  /** What the EVM charges gas in. */
  readonly decimals: number;
}

export type Chain = StellarChain | EvmChain;

const STELLAR_MAINNET: StellarChain = {
  key: "stellar",
  family: "stellar",
  network: "mainnet",
  name: "Stellar",
  shortName: "Stellar",
  // Circle publishes Stellar as CCTP V2 domain 27.
  cctpDomain: asCctpDomain(27),
  axelarName: "stellar",
  networkPassphrase: "Public Global Stellar Network ; September 2015",
  defaultRpcUrl: "https://mainnet.sorobanrpc.com",
  defaultHorizonUrl: "https://horizon.stellar.org",
  friendbotUrl: null,
  decimals: 7,
  ledgerSeconds: 5,
  explorer: {
    name: "Stellar Expert",
    baseUrl: "https://stellar.expert/explorer/public",
    txPath: "/tx/{value}",
    addressPath: "/account/{value}",
    contractPath: "/contract/{value}",
  },
};

const STELLAR_TESTNET: StellarChain = {
  key: "stellar-testnet",
  family: "stellar",
  network: "testnet",
  name: "Stellar Testnet",
  shortName: "Stellar test",
  cctpDomain: asCctpDomain(27),
  axelarName: "stellar-2026-q1-2",
  networkPassphrase: "Test SDF Network ; September 2015",
  defaultRpcUrl: "https://soroban-testnet.stellar.org",
  defaultHorizonUrl: "https://horizon-testnet.stellar.org",
  friendbotUrl: "https://friendbot.stellar.org",
  decimals: 7,
  ledgerSeconds: 5,
  explorer: {
    name: "Stellar Expert",
    baseUrl: "https://stellar.expert/explorer/testnet",
    txPath: "/tx/{value}",
    addressPath: "/account/{value}",
    contractPath: "/contract/{value}",
  },
};

const ETHEREUM: EvmChain = {
  key: "ethereum",
  family: "evm",
  network: "mainnet",
  name: "Ethereum",
  shortName: "Ethereum",
  chainId: asEvmChainId(1),
  cctpDomain: asCctpDomain(0),
  axelarName: "Ethereum",
  defaultRpcUrl: "https://eth.llamarpc.com",
  defaultWsUrl: null,
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  blockSeconds: 12,
  confirmations: 12,
  quirks: [
    "Gas here dwarfs the protocol fee on a small transfer, so the quote leads with the total cost rather than the percentage.",
  ],
  explorer: {
    name: "Etherscan",
    baseUrl: "https://etherscan.io",
    txPath: "/tx/{value}",
    addressPath: "/address/{value}",
    contractPath: null,
  },
};

const SEPOLIA: EvmChain = {
  key: "sepolia",
  family: "evm",
  network: "testnet",
  name: "Ethereum Sepolia",
  shortName: "Sepolia",
  chainId: asEvmChainId(11_155_111),
  cctpDomain: asCctpDomain(0),
  axelarName: "ethereum-sepolia",
  defaultRpcUrl: "https://ethereum-sepolia-rpc.publicnode.com",
  defaultWsUrl: null,
  nativeCurrency: { name: "Sepolia Ether", symbol: "ETH", decimals: 18 },
  blockSeconds: 12,
  confirmations: 3,
  quirks: [
    "Public Sepolia endpoints rate limit hard, so the indexer backs off rather than retries.",
  ],
  explorer: {
    name: "Etherscan",
    baseUrl: "https://sepolia.etherscan.io",
    txPath: "/tx/{value}",
    addressPath: "/address/{value}",
    contractPath: null,
  },
};

const BASE: EvmChain = {
  key: "base",
  family: "evm",
  network: "mainnet",
  name: "Base",
  shortName: "Base",
  chainId: asEvmChainId(8453),
  cctpDomain: asCctpDomain(6),
  axelarName: "base",
  defaultRpcUrl: "https://mainnet.base.org",
  defaultWsUrl: null,
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  blockSeconds: 2,
  confirmations: 6,
  quirks: [
    "Cheap enough that a fee quoted in the bridged asset is the number people actually care about.",
  ],
  explorer: {
    name: "Basescan",
    baseUrl: "https://basescan.org",
    txPath: "/tx/{value}",
    addressPath: "/address/{value}",
    contractPath: null,
  },
};

const BASE_SEPOLIA: EvmChain = {
  key: "base-sepolia",
  family: "evm",
  network: "testnet",
  name: "Base Sepolia",
  shortName: "Base test",
  chainId: asEvmChainId(84_532),
  cctpDomain: asCctpDomain(6),
  axelarName: "base-sepolia",
  defaultRpcUrl: "https://sepolia.base.org",
  defaultWsUrl: null,
  nativeCurrency: { name: "Sepolia Ether", symbol: "ETH", decimals: 18 },
  blockSeconds: 2,
  confirmations: 3,
  quirks: [],
  explorer: {
    name: "Basescan",
    baseUrl: "https://sepolia.basescan.org",
    txPath: "/tx/{value}",
    addressPath: "/address/{value}",
    contractPath: null,
  },
};

/**
 * Circle's own chain, and the one Hyperion was partly built for.
 *
 * Everything below is from docs.arc.io: chain ids 5042 and 5042002, CCTP domain 26 on both, the RPC
 * and websocket endpoints, the explorers, and the USDC precompile at
 * 0x3600000000000000000000000000000000000000.
 */
const ARC: EvmChain = {
  key: "arc",
  family: "evm",
  network: "mainnet",
  name: "Arc",
  shortName: "Arc",
  chainId: asEvmChainId(5042),
  cctpDomain: asCctpDomain(26),
  axelarName: null,
  defaultRpcUrl: "https://rpc.mainnet.arc.io",
  defaultWsUrl: "wss://rpc.mainnet.arc.io",
  // Gas is paid in USDC here. The node accounts for it at eighteen decimals internally while the
  // ERC-20 reports six, so a fee shown to somebody has to be converted before it means anything.
  nativeCurrency: { name: "USD Coin", symbol: "USDC", decimals: 18 },
  blockSeconds: 1,
  confirmations: 1,
  quirks: [
    "Gas is paid in USDC, so a transfer and its own fee are denominated in the same asset for once.",
    "Native accounting is eighteen decimals while the USDC ERC-20 reports six. Convert before displaying anything.",
    "Malachite BFT gives deterministic finality, so one confirmation is genuinely final rather than probably final.",
    "The minimum base fee is twenty Gwei, which is a floor rather than a market rate.",
  ],
  explorer: {
    name: "Arc Explorer",
    baseUrl: "https://explorer.arc.io",
    txPath: "/tx/{value}",
    addressPath: "/address/{value}",
    contractPath: null,
  },
};

const ARC_TESTNET: EvmChain = {
  key: "arc-testnet",
  family: "evm",
  network: "testnet",
  name: "Arc Testnet",
  shortName: "Arc test",
  chainId: asEvmChainId(5_042_002),
  cctpDomain: asCctpDomain(26),
  axelarName: "arc-8",
  defaultRpcUrl: "https://rpc.testnet.arc.io",
  defaultWsUrl: "wss://rpc.testnet.arc.io",
  nativeCurrency: { name: "USD Coin", symbol: "USDC", decimals: 18 },
  blockSeconds: 1,
  confirmations: 1,
  quirks: [
    "Same eighteen against six decimal split as mainnet Arc.",
    "Test USDC comes from faucet.circle.com rather than from a faucet on the chain itself.",
  ],
  explorer: {
    name: "Arc Explorer",
    baseUrl: "https://explorer.testnet.arc.io",
    txPath: "/tx/{value}",
    addressPath: "/address/{value}",
    contractPath: null,
  },
};

/**
 * Local EVM rehearsal node (Anvil or Hardhat).
 *
 * Ephemeral node for end to end rehearsals and tests, answering chain id 31337 (Anvil)
 * or 1337 (Hardhat).
 */
const LOCAL: EvmChain = {
  key: "local",
  family: "evm",
  network: "testnet",
  name: "Local Anvil",
  shortName: "Local",
  chainId: asEvmChainId(31_337),
  cctpDomain: null,
  axelarName: null,
  defaultRpcUrl: "http://127.0.0.1:8545",
  defaultWsUrl: "ws://127.0.0.1:8545",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  blockSeconds: 1,
  confirmations: 1,
  quirks: ["Ephemeral local node, funded with well known test keys and instant finality."],
  explorer: {
    name: "Local Explorer",
    baseUrl: "https://localhost:8545",
    txPath: "/tx/{value}",
    addressPath: "/address/{value}",
    contractPath: null,
  },
};

export const CHAINS: Readonly<Record<ChainKey, Chain>> = {
  stellar: STELLAR_MAINNET,
  "stellar-testnet": STELLAR_TESTNET,
  ethereum: ETHEREUM,
  sepolia: SEPOLIA,
  base: BASE,
  "base-sepolia": BASE_SEPOLIA,
  arc: ARC,
  "arc-testnet": ARC_TESTNET,
  local: LOCAL,
};

export const CHAIN_REGISTRY: Readonly<Record<ChainKey, Chain>> = CHAINS;

export const CHAIN_KEYS: readonly ChainKey[] = Object.keys(CHAINS) as ChainKey[];

/** Every chain on one side of the fence, in the order the interface should offer them. */
export const MAINNET_CHAINS: readonly ChainKey[] = ["stellar", "ethereum", "base", "arc"];
export const TESTNET_CHAINS: readonly ChainKey[] = [
  "stellar-testnet",
  "sepolia",
  "base-sepolia",
  "arc-testnet",
  "local",
];

export function isChainKey(value: string): value is ChainKey {
  return Object.prototype.hasOwnProperty.call(CHAINS, value);
}

/**
 * A chain by name, throwing rather than returning undefined, because callers always need one.
 *
 * The type says the key is valid and the check says so too. The gap between them is a string that
 * came out of an environment variable, a url or a saved preference, and the type system never saw
 * it. Without the check that string returns undefined typed as a `Chain`, and the failure lands
 * somewhere far away reading a property off nothing.
 */
export function chain(key: ChainKey): Chain {
  // Read through a widened view on purpose. The type says this key is one of ours; the value may
  // have arrived as a plain string from an environment variable, a url or a saved preference,
  // and the compiler never saw it. Without the miss being expressible, an unknown key returns
  // undefined typed as a `Chain` and the failure lands somewhere far away.
  const found: Chain | undefined = (CHAINS as Record<string, Chain | undefined>)[key];
  if (found === undefined) {
    throw new RangeError(`no chain is called ${key}; known chains are ${CHAIN_KEYS.join(", ")}`);
  }
  return found;
}

/**
 * Legacy spellings for a chain, mapped to the canonical key each one names.
 *
 * Every entry is a spelling that already exists somewhere outside this package rather than a guess
 * at what somebody might type. `eth` and `ethereum-mainnet` are the forms the Stellar Axelar
 * adapter's peer label normalizer accepts beside `ethereum`, and `base-mainnet` sits beside `base`
 * there for the same reason. `stellar-mainnet` is the network key the deployment copies have
 * carried. `Ethereum` and `Base` are Axelar's own capitalised mainnet ids, which is the one place
 * this registry is deliberately case sensitive. `hardhat` names the other local node the `local`
 * entry answers for, the one reporting chain id 1337 where Anvil reports 31337.
 *
 * Nothing beyond this list resolves. A spelling with no such history stays unknown, because an
 * alias that silently succeeded would turn a typo into a transfer to a chain the caller never
 * named.
 */
export const CHAIN_ALIASES: Readonly<Record<string, ChainKey>> = Object.freeze({
  eth: "ethereum",
  "ethereum-mainnet": "ethereum",
  Ethereum: "ethereum",
  "base-mainnet": "base",
  Base: "base",
  "stellar-mainnet": "stellar",
  hardhat: "local",
});

/** What the opt-in chain key lookup reports, including how the key was reached. */
export interface ChainKeyLookup {
  /** The normalized chain identifier: the canonical key every other lookup expects. */
  readonly key: ChainKey;
  /** The registry entry that key names. */
  readonly chain: Chain;
  /** The legacy spelling that resolved, or null when the input was already canonical. */
  readonly alias: string | null;
  /**
   * A sentence to log or show when the input was a legacy alias, and null when it was not.
   */
  readonly deprecationHint: string | null;
}

/**
 * The canonical key a spelling names, without saying anything about how it was spelled.
 *
 * Canonical keys win over aliases, so a spelling cannot be both. Unknown spellings return null
 * rather than a nearest match, because a suggestion that resolves is a suggestion that routes.
 */
export function canonicalChainKeyFor(value: string): ChainKey | null {
  const trimmed = value.trim();
  if (isChainKey(trimmed)) return trimmed;
  const target = (CHAIN_ALIASES as Record<string, ChainKey | undefined>)[trimmed];
  return target !== undefined && isChainKey(target) ? target : null;
}

/**
 * The deprecation sentence for a legacy alias, or null for a canonical key or an unknown spelling.
 *
 * Names both spellings, so a log line answers the question somebody actually has, which is what to
 * write instead of what was wrong.
 */
export function chainAliasDeprecationHint(value: string): string | null {
  const trimmed = value.trim();
  const key = canonicalChainKeyFor(trimmed);
  if (key === null || trimmed === key) return null;
  return `"${trimmed}" is a legacy chain alias; use the canonical chain key "${key}" instead.`;
}

/**
 * The opt-in lookup that resolves a canonical key or a known legacy alias.
 *
 * This is the only surface that maps an alias, and it reports the mapping rather than hiding it:
 * the result carries the normalized key and the registry entry it names, plus the alias that
 * resolved and a deprecation hint for it. Canonical input reports a null alias and a null hint, so
 * a caller can log the hint unconditionally and stay quiet for everybody who spelled it right.
 *
 * Unknown spellings return null. They do not fall through to a canonical guess, and the strict
 * lookups (`isChainKey`, `chainByKey`, `chain`) never accepted an alias in the first place, so a
 * typo fails where it was made instead of selecting a chain.
 */
export function resolveChainKey(value: string): ChainKeyLookup | null {
  const trimmed = value.trim();
  const key = canonicalChainKeyFor(trimmed);
  if (key === null) return null;
  const alias = trimmed === key ? null : trimmed;
  return {
    key,
    chain: chain(key),
    alias,
    deprecationHint: alias === null ? null : chainAliasDeprecationHint(trimmed),
  };
}

export function chainByKey(value: string): Chain | null {
  // Strict on purpose. Legacy spellings do not resolve here; `resolveChainKey` is the opt-in
  // lookup that reports the canonical key and a deprecation hint for them.
  return isChainKey(value) ? CHAINS[value] : null;
}

/** Availability metadata for a known chain, or null when the strict key lookup is unknown. */
export function explorerAvailabilityFor(value: string): ExplorerAvailability | null {
  const entry = chainByKey(value);
  return entry === null ? null : explorerLinkAvailability(entry.explorer);
}

export function isStellarChain(value: Chain): value is StellarChain {
  return value.family === "stellar";
}

export function isEvmChain(value: Chain): value is EvmChain {
  return value.family === "evm";
}

/** Every chain in a network, Stellar first, because Stellar is always one end of the hop. */
export function chainsFor(network: NetworkMode): readonly Chain[] {
  const keys = network === "mainnet" ? MAINNET_CHAINS : TESTNET_CHAINS;
  return keys.map((key) => CHAINS[key]);
}

/** The Stellar end of a network. Exactly one per network, by design. */
export function stellarChainFor(network: NetworkMode): StellarChain {
  return network === "mainnet" ? STELLAR_MAINNET : STELLAR_TESTNET;
}

export function evmChainsFor(network: NetworkMode): readonly EvmChain[] {
  return chainsFor(network).filter(isEvmChain);
}

/** Address encodings accepted by consumers for a chain in the inventory. */
export type ChainAddressFormat =
  "stellar-account-strkey" | "stellar-contract-strkey" | "stellar-muxed-account-strkey" | "evm-hex";

/** The stable, display-oriented view of a chain exposed to SDK consumers. */
export interface ChainInventoryEntry {
  /** The canonical identifier used by destinations and the registry. */
  readonly canonicalId: ChainKey;
  /** A human-readable name suitable for a chain picker. */
  readonly displayName: string;
  /** Address encodings supported by this chain family. */
  readonly addressFormats: readonly ChainAddressFormat[];
}

const STELLAR_ADDRESS_FORMATS: readonly ChainAddressFormat[] = [
  "stellar-account-strkey",
  "stellar-contract-strkey",
  "stellar-muxed-account-strkey",
];
const EVM_ADDRESS_FORMATS: readonly ChainAddressFormat[] = ["evm-hex"];

/**
 * Return the consumer-facing chain inventory for exactly one environment.
 *
 * This deliberately projects the registry instead of returning chain descriptors. A caller asking
 * for testnet should not receive mainnet RPC URLs, explorers, or other fixture metadata by
 * accident; only the canonical id, display name, and address formats needed to render a selector
 * are returned.
 */
export function chainInventoryFor(network: NetworkMode): readonly ChainInventoryEntry[] {
  return chainsFor(network).map((entry) => ({
    canonicalId: entry.key,
    displayName: entry.name,
    addressFormats: entry.family === "stellar" ? STELLAR_ADDRESS_FORMATS : EVM_ADDRESS_FORMATS,
  }));
}

/** An EVM chain by its chain id, which is what a connected wallet reports. */
export function chainByEvmId(chainId: number): EvmChain | null {
  for (const key of CHAIN_KEYS) {
    const value = CHAINS[key];
    if (isEvmChain(value) && value.chainId === chainId) return value;
  }
  if (chainId === 1337) return LOCAL;
  return null;
}

/**
 * Look up a chain key by its EVM chain id (or recognized alias).
 */
export function chainKeyFromId(chainId: number): ChainKey | null {
  if (chainId === 31_337 || chainId === 1337) return "local";
  return chainByEvmId(chainId)?.key ?? null;
}

/** A chain by its CCTP domain, which is what an inbound rail message names it by. */
export function chainByCctpDomain(domain: CctpDomain, network: NetworkMode): Chain | null {
  for (const value of chainsFor(network)) {
    if (value.cctpDomain === domain) return value;
  }
  return null;
}

/** A link to a transaction. */
export function txUrl(value: Pick<Chain, "explorer">, hash: string): string {
  return value.explorer.baseUrl + value.explorer.txPath.replace("{value}", hash);
}

/** A link to an account or contract, picking the right path for a Soroban contract id. */
export function addressUrl(value: Pick<Chain, "family" | "explorer">, address: string): string {
  const looksLikeContract = value.family === "stellar" && address.startsWith("C");
  const path =
    looksLikeContract && value.explorer.contractPath !== null
      ? value.explorer.contractPath
      : value.explorer.addressPath;
  return value.explorer.baseUrl + path.replace("{value}", address);
}

/**
 * Roughly how long a chain takes to consider a log settled.
 *
 * Only ever shown as an estimate, never used to decide anything, because a number the interface
 * treats as truth is a number that will be wrong during the one congestion event that matters.
 */
export function finalitySeconds(value: Chain): number {
  if (isStellarChain(value)) return value.ledgerSeconds;
  return value.blockSeconds * value.confirmations;
}

/**
 * Every CCTP V2 domain Circle has published, for reading an inbound message that names a chain
 * Hyperion does not route to.
 *
 * An indexer that cannot name domain 9 has to say "an unsupported domain" instead of "Aptos", and
 * the second one is the answer somebody was actually looking for.
 */
export const CCTP_DOMAIN_NAMES: Readonly<Record<number, string>> = {
  0: "Ethereum",
  1: "Avalanche",
  2: "OP Mainnet",
  3: "Arbitrum",
  4: "Noble",
  5: "Solana",
  6: "Base",
  7: "Polygon PoS",
  8: "Sui",
  9: "Aptos",
  10: "Unichain",
  11: "Linea",
  12: "Codex",
  13: "Sonic",
  14: "World Chain",
  26: "Arc",
  27: "Stellar",
};

export function cctpDomainName(domain: CctpDomain): string {
  return CCTP_DOMAIN_NAMES[domain] ?? `domain ${String(domain)}`;
}

/**
 * A diff of the registry's labels, aliases and explorer fields, grouped for a CI log.
 *
 * This is deliberately not a deployment comparison. `compareDeploymentSets` answers whether
 * contract addresses and other trust facts moved; this answers whether what a chain is called,
 * what Axelar calls it, and where its explorer links point moved. Keeping the two apart means a
 * label edit never reads as a trust change, and an address change never hides among label edits.
 * Routing facts such as rpc endpoints, chain ids and CCTP domains are left out for the same
 * reason. The one exception is `network`: without it a chain could move between environments
 * and the report would call that no change, while quietly regrouping everything else about it.
 */
export type RegistryDiffCategory = "environment" | "label" | "alias" | "explorer";

export type RegistryDiffField =
  | "network"
  | "name"
  | "shortName"
  | "axelarName"
  | "explorer.name"
  | "explorer.baseUrl"
  | "explorer.txPath"
  | "explorer.addressPath"
  | "explorer.contractPath";

/** One label, alias or explorer difference. `null` means the value is absent on that side. */
export interface RegistryDiffChange {
  /** The environment the change is grouped under: the after side, or before for a removal. */
  readonly environment: NetworkMode;
  readonly category: RegistryDiffCategory;
  readonly field: RegistryDiffField;
  readonly chain: ChainKey;
  readonly change: "added" | "removed" | "changed";
  readonly before: string | null;
  readonly after: string | null;
}

export interface RegistryDiffFieldGroup {
  readonly field: RegistryDiffField;
  readonly category: RegistryDiffCategory;
  readonly changes: readonly RegistryDiffChange[];
}

export interface RegistryDiffEnvironmentGroup {
  readonly environment: NetworkMode;
  readonly fields: readonly RegistryDiffFieldGroup[];
}

export interface RegistryDiffReport {
  readonly total: number;
  /** Every change, sorted by environment, then field, then chain key. */
  readonly changes: readonly RegistryDiffChange[];
  /** The same changes grouped by environment and then by field. Empty groups are omitted. */
  readonly groups: readonly RegistryDiffEnvironmentGroup[];
}

/**
 * One side of a registry diff. Partial, so a snapshot taken before a chain was added (or after
 * one was removed) compares cleanly against the full registry instead of needing filler entries.
 */
export type ChainRegistrySnapshot = Readonly<Partial<Record<ChainKey, Chain>>>;

const REGISTRY_DIFF_FIELDS: readonly {
  readonly field: RegistryDiffField;
  readonly category: RegistryDiffCategory;
  readonly read: (entry: Chain) => string | null;
}[] = [
  { field: "network", category: "environment", read: (entry) => entry.network },
  { field: "name", category: "label", read: (entry) => entry.name },
  { field: "shortName", category: "label", read: (entry) => entry.shortName },
  { field: "axelarName", category: "alias", read: (entry) => entry.axelarName },
  { field: "explorer.name", category: "explorer", read: (entry) => entry.explorer.name },
  { field: "explorer.baseUrl", category: "explorer", read: (entry) => entry.explorer.baseUrl },
  { field: "explorer.txPath", category: "explorer", read: (entry) => entry.explorer.txPath },
  {
    field: "explorer.addressPath",
    category: "explorer",
    read: (entry) => entry.explorer.addressPath,
  },
  {
    field: "explorer.contractPath",
    category: "explorer",
    read: (entry) => entry.explorer.contractPath,
  },
];

/**
 * Compare two registry snapshots on labels, aliases and explorer fields only.
 *
 * The report is deterministic: mainnet before testnet, fields in the order they are declared
 * above, chains by key, whatever order either snapshot lists its entries in. It is plain data
 * with `null` for an absent value, so CI can assert on it as JSON or print it with
 * `formatRegistryDiffReport`. An entry filed under a key that is not its own is refused rather
 * than diffed, because the key is the identity the grouping is built on.
 */
export function compareChainRegistries(
  before: ChainRegistrySnapshot,
  after: ChainRegistrySnapshot,
): RegistryDiffReport {
  const keys = new Set<string>([...Object.keys(before), ...Object.keys(after)]);
  const changes: RegistryDiffChange[] = [];

  for (const key of [...keys].sort()) {
    if (!isChainKey(key)) {
      throw new RangeError(`registry diff has no chain called ${key}`);
    }
    const oldEntry = before[key];
    const newEntry = after[key];
    for (const entry of [oldEntry, newEntry]) {
      if (entry !== undefined && entry.key !== key) {
        throw new RangeError(`registry entry ${entry.key} is filed under ${key}`);
      }
    }
    const environment = (newEntry ?? oldEntry)?.network;
    if (environment === undefined) continue;

    for (const { field, category, read } of REGISTRY_DIFF_FIELDS) {
      const beforeValue = oldEntry === undefined ? null : read(oldEntry);
      const afterValue = newEntry === undefined ? null : read(newEntry);
      if (beforeValue === afterValue) continue;
      changes.push({
        environment,
        category,
        field,
        chain: key,
        change: beforeValue === null ? "added" : afterValue === null ? "removed" : "changed",
        before: beforeValue,
        after: afterValue,
      });
    }
  }

  const fieldOrder = new Map(REGISTRY_DIFF_FIELDS.map(({ field }, index) => [field, index]));
  changes.sort((left, right) => {
    if (left.environment !== right.environment) {
      return left.environment === "mainnet" ? -1 : 1;
    }
    const byField = (fieldOrder.get(left.field) ?? 0) - (fieldOrder.get(right.field) ?? 0);
    if (byField !== 0) return byField;
    return left.chain < right.chain ? -1 : left.chain > right.chain ? 1 : 0;
  });

  const groups: RegistryDiffEnvironmentGroup[] = [];
  for (const environment of ["mainnet", "testnet"] as const) {
    const fields: RegistryDiffFieldGroup[] = [];
    for (const { field, category } of REGISTRY_DIFF_FIELDS) {
      const grouped = changes.filter(
        (change) => change.environment === environment && change.field === field,
      );
      if (grouped.length > 0) fields.push({ field, category, changes: grouped });
    }
    if (fields.length > 0) groups.push({ environment, fields });
  }

  return { total: changes.length, changes, groups };
}

/**
 * A plain-text rendering grouped by environment and field, one line per change, for a CI log.
 *
 * Values are JSON quoted, so a label containing a quote or a newline stays on its own line
 * instead of breaking the shape of the report around it.
 */
export function formatRegistryDiffReport(report: RegistryDiffReport): string {
  if (report.total === 0) {
    return "registry diff: no label, alias, explorer or environment changes\n";
  }
  const lines = [
    `registry diff: ${String(report.total)} label, alias, explorer or environment ` +
      `change${report.total === 1 ? "" : "s"}`,
  ];
  const value = (text: string | null): string => (text === null ? "absent" : JSON.stringify(text));
  for (const group of report.groups) {
    lines.push(group.environment);
    for (const { field, changes } of group.fields) {
      lines.push(`  ${field}`);
      for (const change of changes) {
        lines.push(`    ${change.chain}: ${value(change.before)} -> ${value(change.after)}`);
      }
    }
  }
  return `${lines.join("\n")}\n`;
}

export * from "./consumer-compat.js";
