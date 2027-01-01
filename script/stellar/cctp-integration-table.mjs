#!/usr/bin/env node
// Builds a human-readable CCTP integration table from a public manifest.
// Pure data: no network access, no signing. Incomplete entries are shown as incomplete and are
// never promoted to supported.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const CONTRACT = /^C[A-Z2-7]{55}$/;
const COLUMNS = ["environment", "domain", "domainId", "tokenMessenger", "messageTransmitter", "adapter", "direction", "finality"];
export const FINALITY_POLICIES = ["Finalized", "Fast"];

function contractOrNull(value) {
  return typeof value === "string" && CONTRACT.test(value) ? value : null;
}

export function cctpIntegrationRows(manifest, environment) {
  if (manifest === null || typeof manifest !== "object" || Array.isArray(manifest))
    throw new Error("Manifest must be an object");
  if (typeof environment !== "string" || !environment.length)
    throw new Error("Environment must be named explicitly");
  if (manifest.network !== environment)
    throw new Error(`Manifest is for ${manifest.network}, not ${environment}`);
  if (manifest.domains === null || typeof manifest.domains !== "object" || Array.isArray(manifest.domains))
    throw new Error("Manifest has no domains");
  // Read-only record of where each lane's finality policy comes from. A lane with no entry reports
  // the adapter default (Finalized). This never changes what the adapter enforces on-chain.
  const policies = manifest.finalityPolicies ?? {};
  if (policies === null || typeof policies !== "object" || Array.isArray(policies))
    throw new Error("finalityPolicies must be an object");
  for (const [domain, policy] of Object.entries(policies)) {
    if (!(domain in manifest.domains)) throw new Error(`finalityPolicies names unknown domain ${domain}`);
    if (!FINALITY_POLICIES.includes(policy)) throw new Error(`Unknown finality policy for ${domain}`);
  }
  const contracts = {
    tokenMessenger: contractOrNull(manifest.tokenMessenger),
    messageTransmitter: contractOrNull(manifest.messageTransmitter),
    adapter: contractOrNull(manifest.adapter),
  };
  return Object.entries(manifest.domains).map(([domain, id]) => {
    const missing = [];
    if (!Number.isSafeInteger(id) || id < 0) missing.push("domainId");
    for (const [name, value] of Object.entries(contracts)) if (!value) missing.push(name);
    if (manifest.status !== "active") missing.push("status");
    return {
      environment,
      domain,
      domainId: missing.includes("domainId") ? null : id,
      ...contracts,
      // Only outbound activation is recorded in public manifests; inbound is never inferred.
      direction: missing.length ? `incomplete (missing: ${missing.join(", ")})` : "outbound",
      finality: Object.hasOwn(policies, domain) ? `${policies[domain]} (configured)` : "Finalized (adapter default)",
    };
  });
}

export function renderCctpTable(rows) {
  const cell = (v) => (v === null || v === undefined ? "-" : String(v));
  const lines = [COLUMNS, ...rows.map((r) => COLUMNS.map((c) => cell(r[c])))];
  const widths = COLUMNS.map((_, i) => Math.max(...lines.map((l) => l[i].length)));
  return lines.map((l) => l.map((v, i) => v.padEnd(widths[i])).join("  ").trimEnd()).join("\n") + "\n";
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const args = process.argv.slice(2);
    if (args.length !== 3 || args[0] !== "--network")
      throw new Error("Usage: cctp-integration-table.mjs --network NAME manifest.json");
    const manifest = JSON.parse(readFileSync(args[2], "utf8"));
    process.stdout.write(renderCctpTable(cctpIntegrationRows(manifest, args[1])));
  } catch (error) {
    process.stderr.write(error.message + "\n");
    process.exitCode = 1;
  }
}
