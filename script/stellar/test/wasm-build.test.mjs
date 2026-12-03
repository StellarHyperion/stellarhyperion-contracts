import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../build.sh", import.meta.url));

function build(context, size, omit = "") {
  const home = mkdtempSync(join(tmpdir(), "hyperion-budget-test-"));
  context.after(() => rmSync(home, { recursive: true, force: true }));
  const bin = join(home, ".local", "bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "stellar"), `#!/usr/bin/env bash
set -eu
[[ $# -eq 5 && $1 == contract && $2 == build && $3 == --locked && $4 == --out-dir ]]
for contract in router adapter_cctp adapter_axelar adapter_allbridge; do
  if [[ "$contract" != "$OMIT" ]]; then
    truncate -s "$WASM_SIZE" "$5/hyperion_$contract.wasm"
  fi
done
`, { mode: 0o755 });
  const result = spawnSync("bash", [script], {
    env: { ...process.env, HOME: home, WASM_SIZE: String(size), OMIT: omit },
    encoding: "utf8",
  });
  assert.ifError(result.error);
  return { status: result.status, output: result.stdout + result.stderr };
}

test("a deployable artifact may use exactly 65,536 bytes", (context) => {
  const result = build(context, 65536);
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /65536 bytes \(0 bytes remaining\)/);
});

test("one byte over the ledger limit fails", (context) => {
  const result = build(context, 65537);
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, /65537 bytes \(1 over the 65536-byte limit\)/);
});

test("missing and empty artifacts fail even if the CLI exits successfully", async (context) => {
  await context.test("missing adapter", (testContext) => {
    const result = build(testContext, 100, "adapter_axelar");
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, /missing or empty build artifact: hyperion_adapter_axelar\.wasm/);
  });
  await context.test("empty router", (testContext) => {
    const result = build(testContext, 0);
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, /missing or empty build artifact: hyperion_router\.wasm/);
  });
});
