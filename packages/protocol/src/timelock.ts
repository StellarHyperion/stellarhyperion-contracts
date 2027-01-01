import { fail } from "./errors.js";

export type TimelockActionState = "waiting" | "executable" | "cancelled" | "unavailable";

export interface TimelockActionSchedule {
  readonly queuedAt: bigint;
  readonly eta: bigint;
  readonly expiresAt: bigint;
}

export type TimelockActionObservation =
  | ({ readonly status: "queued" } & TimelockActionSchedule)
  | { readonly status: "cancelled"; readonly queuedAt: bigint }
  | { readonly status: "unavailable" };

export interface TimelockActionSummary {
  readonly state: TimelockActionState;
  /** Age in ledger seconds, or null when no queued timestamp is available. */
  readonly ageSeconds: bigint | null;
}

/**
 * Summarize read-only timelock observations at an injected ledger timestamp.
 *
 * Use a `cancelled` observation when the immutable audit event records cancellation. Resolved
 * actions whose outcome is not available, and actions past their execution window, are reported
 * unavailable.
 */
export function summarizeTimelockAction(
  observation: TimelockActionObservation,
  ledgerTime: bigint,
): TimelockActionSummary {
  if (ledgerTime < 0n) throw new RangeError("ledger time must be non-negative");
  if (observation.status === "unavailable") {
    return { state: "unavailable", ageSeconds: null };
  }
  if (observation.queuedAt < 0n || ledgerTime < observation.queuedAt) {
    throw new RangeError("ledger time must not precede the action queue time");
  }
  const ageSeconds = ledgerTime - observation.queuedAt;
  if (observation.status === "cancelled") return { state: "cancelled", ageSeconds };
  if (observation.eta < observation.queuedAt || observation.expiresAt < observation.eta) {
    throw new RangeError("timelock schedule timestamps are inconsistent");
  }
  if (ledgerTime < observation.eta) return { state: "waiting", ageSeconds };
  if (ledgerTime <= observation.expiresAt) return { state: "executable", ageSeconds };
  return { state: "unavailable", ageSeconds };
}

/** Maximum printable-ASCII byte length of a timelock cancellation note. */
export const MAX_CANCELLATION_NOTE_LEN = 128;

/** Maximum UTF-8 byte length of a chain identifier stored in a queued action. */
export const MAX_QUEUED_ACTION_CHAIN_LEN = 64;

/** Validate the bounded chain identifier in a queued destination-flow-limit action. */
export function validateQueuedActionChain(chain: string): void {
  if (
    chain.length > MAX_QUEUED_ACTION_CHAIN_LEN ||
    new TextEncoder().encode(chain).length > MAX_QUEUED_ACTION_CHAIN_LEN
  ) {
    fail(
      "InvalidLimit",
      `a queued-action chain identifier must be at most ${String(MAX_QUEUED_ACTION_CHAIN_LEN)} bytes`,
    );
  }
}

/** Validate the bounded audit note attached to a queued-action cancellation. */
export function validateCancellationNote(note: string): void {
  if (note.length > MAX_CANCELLATION_NOTE_LEN || !/^[\x20-\x7e]*$/.test(note)) {
    fail(
      "InvalidLimit",
      `a cancellation note must be at most ${String(MAX_CANCELLATION_NOTE_LEN)} printable ASCII bytes`,
    );
  }
}
