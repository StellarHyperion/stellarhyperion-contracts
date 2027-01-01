import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { cctpIntegrationRows, renderCctpTable } from "../cctp-integration-table.mjs";

const load = (name) =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8"));
const finalityOf = (rows) => Object.fromEntries(rows.map((r) => [r.domain, r.finality]));

test("an explicit Fast or Finalized policy is reported as configured", () => {
  const rows = cctpIntegrationRows(load("cctp-finality-manifest.json"), "testnet");
  const finality = finalityOf(rows);
  assert.equal(finality.sepolia, "Fast (configured)");
  assert.equal(finality["base-sepolia"], "Finalized (configured)");
});

test("a lane with no recorded policy reports the adapter default", () => {
  const rows = cctpIntegrationRows(load("cctp-finality-manifest.json"), "testnet");
  assert.equal(finalityOf(rows)["arc-testnet"], "Finalized (adapter default)");
  const legacy = cctpIntegrationRows(load("cctp-integration-manifest.json"), "testnet");
  for (const row of legacy) assert.equal(row.finality, "Finalized (adapter default)");
});

test("the rendered table carries the finality column", () => {
  const table = renderCctpTable(cctpIntegrationRows(load("cctp-finality-manifest.json"), "testnet"));
  assert.match(table.split("\n")[0], /finality$/);
  assert.match(table, /Fast \(configured\)/);
});

test("unknown policies and unknown domains are refused", () => {
  const manifest = load("cctp-finality-manifest.json");
  assert.throws(
    () => cctpIntegrationRows({ ...manifest, finalityPolicies: { sepolia: "Instant" } }, "testnet"),
    /Unknown finality policy/,
  );
  assert.throws(
    () => cctpIntegrationRows({ ...manifest, finalityPolicies: { nowhere: "Fast" } }, "testnet"),
    /unknown domain/,
  );
});
