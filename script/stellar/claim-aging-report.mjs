#!/usr/bin/env node
// Aggregates outstanding claim records into age bands, one count per token.
// Pure data and read-only: no network access, no signing, no writes. A claim whose age cannot be
// computed (missing, non-integer or future `created_at`) goes to its own "unknown" band and is
// never counted as new.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const DAY = 86_400;
export const AGE_BANDS = [
  { name: "under-1d", max: DAY },
  { name: "1d-7d", max: 7 * DAY },
  { name: "7d-30d", max: 30 * DAY },
  { name: "over-30d", max: Infinity },
];
export const UNKNOWN_BAND = "unknown";
const MAX_CLAIMS = 10_000;

export function ageBand(createdAt, now) {
  if (!Number.isSafeInteger(createdAt) || createdAt < 0 || createdAt > now) return UNKNOWN_BAND;
  const age = now - createdAt;
  return AGE_BANDS.find((band) => age < band.max).name;
}

function emptyBands() {
  return Object.fromEntries([...AGE_BANDS.map((b) => b.name), UNKNOWN_BAND].map((name) => [name, 0]));
}

export function buildAgingReport(input) {
  if (input === null || typeof input !== "object" || Array.isArray(input))
    throw new Error("Report input must be an object");
  if (!Number.isSafeInteger(input.now) || input.now < 1) throw new Error("now must be a positive integer");
  if (!Array.isArray(input.claims) || input.claims.length > MAX_CLAIMS)
    throw new Error(`Supply at most ${MAX_CLAIMS} claim records`);
  const tokens = {};
  let outstanding = 0;
  for (const claim of input.claims) {
    if (claim === null || typeof claim !== "object" || typeof claim.token !== "string" || !claim.token.length)
      throw new Error("Each claim needs a token");
    // Settled claims are no longer outstanding.
    if (claim.settled === true) continue;
    const entry = (tokens[claim.token] ??= { outstanding: 0, bands: emptyBands() });
    entry.outstanding++;
    entry.bands[ageBand(claim.created_at, input.now)]++;
    outstanding++;
  }
  return { now: input.now, outstanding, tokens };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 3) throw new Error("Usage: claim-aging-report.mjs claims.json");
    const report = buildAgingReport(JSON.parse(readFileSync(process.argv[2], "utf8")));
    process.stdout.write(JSON.stringify(report, null, 2) + "\n");
  } catch (error) {
    process.stderr.write(error.message + "\n");
    process.exitCode = 1;
  }
}
