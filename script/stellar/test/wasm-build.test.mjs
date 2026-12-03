import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../build.sh", import.meta.url));

function build(context, size, omit = "") {
  const home = mkdtempSync(join(tmpdir(), "hyperion-budget-test-"));
  context.after(() => rmSync(home, { recursive: true, force: true }));
  const bin = join(home, ".local", "bin");
  const target = join(home, "target");
  const release = join(target, "wasm32v1-none", "release");
  mkdirSync(bin, { recursive: true });
  mkdirSync(release, { recursive: true });
  const router = join(release, "hyperion_router.wasm");
  writeFileSync(router, "unoptimized");
  writeFileSync(join(bin, "cargo"), `#!/usr/bin/env bash
printf '%s\\n' "$TEST_CARGO_METADATA"
`, { mode: 0o755 });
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
    env: {
      ...process.env, HOME: home, WASM_SIZE: String(size), OMIT: omit,
      TEST_CARGO_METADATA: JSON.stringify({ target_directory: target }),
    },
    encoding: "utf8",
  });
  assert.ifError(result.error);
  return { status: result.status, output: result.stdout + result.stderr, routerSize: statSync(router).size };
}

test("a deployable artifact may use exactly 65,536 bytes", (context) => {
  const result = build(context, 65536);
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /65536 bytes \(0 bytes remaining\)/);
  assert.equal(result.routerSize, 65536, "deployment reads the optimized WASM in the Cargo target directory");
});

test("one byte over the ledger limit fails", (context) => {
  const result = build(context, 65537);
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, /65537 bytes \(1 over the 65536-byte limit\)/);
  assert.equal(result.routerSize, 65537, "release diagnostics still read the optimized WASM on budget failure");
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
