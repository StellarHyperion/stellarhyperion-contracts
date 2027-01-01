import { test } from "node:test";
import assert from "node:assert/strict";
import { ageBand, buildAgingReport } from "../claim-aging-report.mjs";

const NOW = 1_800_000_000;
const DAY = 86_400;

test("ages fall into the documented bands at their boundaries", () => {
  assert.equal(ageBand(NOW, NOW), "under-1d");
  assert.equal(ageBand(NOW - DAY + 1, NOW), "under-1d");
  assert.equal(ageBand(NOW - DAY, NOW), "1d-7d");
  assert.equal(ageBand(NOW - 7 * DAY, NOW), "7d-30d");
  assert.equal(ageBand(NOW - 30 * DAY, NOW), "over-30d");
});

test("missing or impossible age data is reported as unknown, never as new", () => {
  assert.equal(ageBand(undefined, NOW), "unknown");
  assert.equal(ageBand(null, NOW), "unknown");
  assert.equal(ageBand(NOW + 1, NOW), "unknown");
  assert.equal(ageBand(-5, NOW), "unknown");
});

test("outstanding claims are counted per token and settled claims are left out", () => {
  const report = buildAgingReport({
    now: NOW,
    claims: [
      { id: 1, token: "USDC", created_at: NOW - 100, settled: false },
      { id: 2, token: "USDC", created_at: NOW - 3 * DAY, settled: false },
      { id: 3, token: "USDC", created_at: NOW - 40 * DAY, settled: true },
      { id: 4, token: "EURC", created_at: NOW - 40 * DAY, settled: false },
      { id: 5, token: "EURC", settled: false },
    ],
  });
  assert.equal(report.outstanding, 4);
  assert.equal(report.tokens.USDC.outstanding, 2);
  assert.equal(report.tokens.USDC.bands["under-1d"], 1);
  assert.equal(report.tokens.USDC.bands["1d-7d"], 1);
  assert.equal(report.tokens.USDC.bands["over-30d"], 0);
  assert.equal(report.tokens.EURC.bands["over-30d"], 1);
  assert.equal(report.tokens.EURC.bands.unknown, 1);
});

test("malformed input is refused", () => {
  assert.throws(() => buildAgingReport(null), /object/);
  assert.throws(() => buildAgingReport({ now: 0, claims: [] }), /now/);
  assert.throws(() => buildAgingReport({ now: NOW, claims: [{ id: 1 }] }), /token/);
});
