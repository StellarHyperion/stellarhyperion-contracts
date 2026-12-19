# SDK migration guide: environment-aware chain lookup

This guide covers the chain lookup surface exported by `@hyperion/protocol` from
`packages/protocol/src/chains.ts`. It replaces code that inferred a chain from an array position,
an object insertion order, a display label or a legacy spelling with explicit canonical keys and
network-aware lookups.

The TypeScript examples in this guide are compiled and executed by
`packages/protocol/test/chain-lookup-migration.test.ts`.

## Canonical chain IDs

A chain has one canonical identifier: a `ChainKey`. The registry currently defines:

| Environment | Canonical keys                                                     |
| ----------- | ------------------------------------------------------------------ |
| `mainnet`   | `stellar`, `ethereum`, `base`, `arc`                               |
| `testnet`   | `stellar-testnet`, `sepolia`, `base-sepolia`, `arc-testnet`, `local` |

`CHAIN_KEYS` lists every canonical key. `isChainKey(value)` is the runtime guard for a value that
arrived from an environment variable, a URL or saved preferences. `chainByKey(value)` returns the
registry entry or `null` without throwing. `chain(key)` throws a `RangeError` when the key is not
present. `CHAIN_REGISTRY` is the same registry object as `CHAINS`.

```ts
import { CHAIN_KEYS, chain, chainByKey, isChainKey, type ChainKey } from "@hyperion/protocol";

function requireChainKey(candidate: string): ChainKey {
  if (!isChainKey(candidate)) {
    throw new RangeError(`unknown chain: ${candidate}`);
  }
  return candidate;
}

const key: ChainKey = requireChainKey("stellar-testnet");
const entry = chain(key);
const sameEntry = chainByKey("stellar-testnet");
if (sameEntry === null || entry.key !== "stellar-testnet") {
  throw new Error("canonical lookup failed");
}
void CHAIN_KEYS;
```

Use `chainsFor(network)`, `stellarChainFor(network)` and `evmChainsFor(network)` when the caller
already knows whether it is dealing with mainnet or testnet. Do not reuse a mainnet lookup for a
testnet record or the reverse.

```ts
import {
  chainByCctpDomain,
  chainByEvmId,
  chainKeyFromId,
  chainsFor,
  stellarChainFor,
} from "@hyperion/protocol";

const mainnetChains = chainsFor("mainnet");
const testnetChains = chainsFor("testnet");
const stellarTestnet = stellarChainFor("testnet");

// CCTP domains are shared across networks, so the network argument is required.
const mainnetStellar = chainByCctpDomain(27, "mainnet");
const testnetStellar = chainByCctpDomain(27, "testnet");
const sepolia = chainByEvmId(11_155_111);
const sepoliaKey = chainKeyFromId(11_155_111);

void mainnetChains;
void testnetChains;
void stellarTestnet;
void mainnetStellar;
void testnetStellar;
void sepolia;
void sepoliaKey;
```

## Aliases and legacy spellings

`CHAIN_ALIASES` is the complete list of supported legacy spellings. It maps `eth`,
`ethereum-mainnet` and `Ethereum` to `ethereum`; `base-mainnet` and `Base` to `base`;
`stellar-mainnet` to `stellar`; and `hardhat` to `local`.

The strict lookups (`isChainKey`, `chainByKey`, `chain`) never accept aliases. The opt-in
`resolveChainKey(value)` is the one surface that maps canonical keys and known aliases:

- canonical input returns `{ key, chain, alias: null, deprecationHint: null }`
- alias input returns the canonical `key`, the `chain` entry, the matched `alias` and a
  `deprecationHint` sentence naming the canonical key
- unknown input returns `null`; it never guesses a nearest chain
- surrounding whitespace is trimmed
- matching is case sensitive, including the capitalised Axelar ids `Ethereum` and `Base`

`canonicalChainKeyFor(value)` returns only the canonical key or `null`.
`chainAliasDeprecationHint(value)` returns the migration sentence for an alias and `null` for a
canonical or unknown spelling. Migrate saved preferences, URLs and config through
`resolveChainKey`, then persist the returned `key`.

```ts
import { resolveChainKey, type ChainKey } from "@hyperion/protocol";

function migrateSavedChain(raw: string): ChainKey | null {
  const lookup = resolveChainKey(raw);
  if (lookup === null) return null;
  if (lookup.deprecationHint !== null) {
    console.warn(lookup.deprecationHint);
  }
  return lookup.key;
}

const migrated = migrateSavedChain("  eth  ");
if (migrated !== "ethereum") {
  throw new Error("legacy alias should resolve to the canonical key");
}
```

## Disabled entries

Some chain names are known to the protocol but are not enabled in this SDK's registry. Examples
are Avalanche (CCTP domain 1) and a Stellar Futurenet fixture. They have no `ChainKey`. For a
disabled entry:

- `isChainKey` returns `false`
- `chainByKey` and `resolveChainKey` return `null`
- `chain(key)` throws a `RangeError`
- `cctpDomainName(domain)` may still return the published display name, such as `"Avalanche"`
- explorer URL helpers can format supplied fixture metadata without enabling the chain

Never add a disabled entry to `MAINNET_CHAINS`, `TESTNET_CHAINS`, routing capabilities or
deployment records. Formatting a link from explicit fixture metadata is a presentation action, not
registry membership.

```ts
import {
  addressUrl,
  cctpDomainName,
  chainByKey,
  isChainKey,
  resolveChainKey,
  txUrl,
  type Chain,
} from "@hyperion/protocol";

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

if (
  isChainKey(disabledAvalanche.key) ||
  chainByKey(disabledAvalanche.key) !== null ||
  resolveChainKey(disabledAvalanche.key) !== null
) {
  throw new Error("disabled fixture must not resolve as an enabled chain");
}

const label: string = cctpDomainName(1);
const transactionLink: string = txUrl(disabledAvalanche, "0xabc");
const addressLink: string = addressUrl(
  disabledAvalanche,
  "0x0000000000000000000000000000000000000001",
);

void label;
void transactionLink;
void addressLink;
```

## Display labels

`name`, `shortName` and `explorer.name` are display-only labels. They are not identifiers and can
collide across networks or share an explorer brand:

- Ethereum mainnet and Sepolia both use the Etherscan explorer name
- Base mainnet and Base Sepolia share the Base brand
- Arc mainnet and Arc Testnet share the Arc Explorer brand
- a relabelled fixture can give two records the same visible name

Select records by canonical `ChainKey`, EVM `chainId`, or network-scoped CCTP domain. Never pass a
display label to `chainByKey` or `chain`, and never persist a label as a chain selection. Persist
the canonical key and network mode instead.

```ts
import {
  chain,
  chainByCctpDomain,
  chainByEvmId,
  chainByKey,
  isEvmChain,
} from "@hyperion/protocol";

const ethereum = chain("ethereum");
const sepolia = chain("sepolia");

// The shared explorer label does not select either network.
if (ethereum.explorer.name !== sepolia.explorer.name) {
  throw new Error("fixture expects the shared Etherscan explorer label");
}
if (chainByKey(ethereum.name) !== null || chainByKey(sepolia.name) !== null) {
  throw new Error("display labels must not resolve as canonical keys");
}

// Selection stays on canonical identity and network context.
const selectedMainnet = chainByEvmId(1);
const selectedTestnet = chainByEvmId(11_155_111);
const selectedByDomain = chainByCctpDomain(27, "testnet");
if (
  selectedMainnet?.key !== "ethereum" ||
  selectedTestnet?.key !== "sepolia" ||
  selectedByDomain?.key !== "stellar-testnet"
) {
  throw new Error("network-aware selection failed");
}
if (!isEvmChain(ethereum)) {
  throw new Error("ethereum must be an EVM chain");
}
```

## Identifier not found

Treat an unknown identifier as a refusal, not as a fallback. `resolveChainKey`,
`canonicalChainKeyFor` and `chainByKey` return `null`; `isChainKey` returns `false`;
`chainAliasDeprecationHint` returns `null`; `chainKeyFromId` returns `null` for an unknown EVM
chain id. Only `chain(key)` throws, and it requires a `ChainKey`, so validate the string before
calling it.

```ts
import {
  canonicalChainKeyFor,
  chain,
  chainAliasDeprecationHint,
  chainByKey,
  chainKeyFromId,
  isChainKey,
  resolveChainKey,
  type ChainKey,
} from "@hyperion/protocol";

const unknown = "solana";
if (
  isChainKey(unknown) ||
  chainByKey(unknown) !== null ||
  resolveChainKey(unknown) !== null ||
  canonicalChainKeyFor(unknown) !== null ||
  chainAliasDeprecationHint(unknown) !== null ||
  chainKeyFromId(999_999) !== null
) {
  throw new Error("unknown identifiers must not resolve");
}

// A string is only passed to chain after the type guard succeeds.
if (isChainKey(unknown)) {
  void chain(unknown);
}

// The typed API also refuses an invalid literal at compile time.
// @ts-expect-error "solana" is not a ChainKey
const invalid: ChainKey = "solana";
void invalid;
```

## Migration checklist

1. Replace positional registry access with `chain(key)` or `chainByKey(value)`.
2. Validate untrusted strings with `isChainKey` before passing them to `chain`.
3. Replace saved legacy spellings through `resolveChainKey` and persist the returned canonical key.
4. Pass the network mode to `chainsFor`, `stellarChainFor` and `chainByCctpDomain`.
5. Replace display-label selection with canonical key, EVM chain id or network-scoped domain lookup.
6. Keep disabled chain fixtures out of routing and deployment lists; format their links only from
   explicit fixture metadata.
7. Handle `null` from opt-in lookups as an identifier-not-found refusal.
