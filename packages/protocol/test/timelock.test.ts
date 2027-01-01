import { describe, expect, it } from "vitest";
import {
  MAX_CANCELLATION_NOTE_LEN,
  MAX_QUEUED_ACTION_CHAIN_LEN,
  summarizeTimelockAction,
  validateCancellationNote,
  validateQueuedActionChain,
} from "../src/timelock.js";

describe("read-only timelock summaries", () => {
  const schedule = {
    status: "queued" as const,
    queuedAt: 100n,
    eta: 200n,
    expiresAt: 300n,
  };

  it("derives waiting and executable states from the injected ledger time", () => {
    expect(summarizeTimelockAction(schedule, 150n)).toEqual({
      state: "waiting",
      ageSeconds: 50n,
    });
    expect(summarizeTimelockAction(schedule, 200n)).toEqual({
      state: "executable",
      ageSeconds: 100n,
    });
    expect(summarizeTimelockAction(schedule, 300n)).toEqual({
      state: "executable",
      ageSeconds: 200n,
    });
  });

  it("preserves cancellation and marks missing or expired observations unavailable", () => {
    expect(summarizeTimelockAction({ status: "cancelled", queuedAt: 100n }, 150n)).toEqual({
      state: "cancelled",
      ageSeconds: 50n,
    });
    expect(summarizeTimelockAction({ status: "unavailable" }, 150n)).toEqual({
      state: "unavailable",
      ageSeconds: null,
    });
    expect(summarizeTimelockAction(schedule, 301n)).toEqual({
      state: "unavailable",
      ageSeconds: 201n,
    });
  });

  it("rejects inconsistent schedule times", () => {
    expect(() => summarizeTimelockAction({ ...schedule, expiresAt: 199n }, 200n)).toThrow(
      /timestamps are inconsistent/,
    );
    expect(() => summarizeTimelockAction(schedule, 99n)).toThrow(/precede/);
  });
});

describe("queued-action cancellation note limits", () => {
  it("accepts exactly the shared maximum printable-ASCII length", () => {
    expect(MAX_CANCELLATION_NOTE_LEN).toBe(128);
    expect(() => {
      validateCancellationNote("a".repeat(MAX_CANCELLATION_NOTE_LEN));
    }).not.toThrow();
  });

  it("rejects oversized and non-printable notes", () => {
    expect(() => {
      validateCancellationNote("a".repeat(MAX_CANCELLATION_NOTE_LEN + 1));
    }).toThrow(/InvalidLimit/);
    expect(() => {
      validateCancellationNote("non-ascii é");
    }).toThrow(/InvalidLimit/);
    expect(() => {
      validateCancellationNote("line\nbreak");
    }).toThrow(/InvalidLimit/);
  });
});

describe("queued-action chain limits", () => {
  it("accepts exactly the shared maximum UTF-8 byte length", () => {
    expect(MAX_QUEUED_ACTION_CHAIN_LEN).toBe(64);
    expect(() => {
      validateQueuedActionChain("a".repeat(MAX_QUEUED_ACTION_CHAIN_LEN));
    }).not.toThrow();
    expect(() => {
      validateQueuedActionChain("é".repeat(MAX_QUEUED_ACTION_CHAIN_LEN / 2));
    }).not.toThrow();
  });

  it("rejects a chain identifier whose encoded bytes exceed the maximum", () => {
    expect(() => {
      validateQueuedActionChain("a".repeat(MAX_QUEUED_ACTION_CHAIN_LEN + 1));
    }).toThrow(/InvalidLimit/);
    expect(() => {
      validateQueuedActionChain("é".repeat(33));
    }).toThrow(/InvalidLimit/);
  });
});
