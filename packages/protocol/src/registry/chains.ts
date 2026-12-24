export * from "../chains.js";

import { getChains } from "../chains.js";

export type Environment = "mainnet" | "testnet";

export interface ChainInventoryEntry {
  /** Canonical chain ID. */
  id: string;
  /** Human-readable display name. */
  name: string;
  /** Supported address formats for this chain. */
  addressFormats: readonly string[];
}

export interface ChainInventory {
  environment: Environment;
  chains: readonly ChainInventoryEntry[];
}

function normalizeEnvironment(environment: Environment | string): Environment {
  const value = String(environment).trim().toLowerCase();
  if (value === "mainnet") return "mainnet";
  if (value === "testnet") return "testnet";
  throw new Error(`Unsupported environment: ${String(environment)}`);
}

export function getChainInventory(environment: Environment | string): ChainInventory {
  const env = normalizeEnvironment(environment);
  const chains = getChains(env).map((chain) => ({
    id: chain.id,
    name: chain.name,
    addressFormats: [...chain.addressFormats],
  }));
  return { environment: env, chains };
}
