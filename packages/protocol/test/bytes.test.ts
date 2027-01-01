import { describe, expect, it } from "vitest";
import {
  ByteConversionError,
  asciiToBytes,
  asciiToBytesLength,
  bigIntToBytes,
  bigIntToBytesLength,
  bytesToAscii,
  bytesToBigInt,
  concatBytes,
  concatBytesLength,
  equalBytes,
  formatGroupedHex,
  fromHex,
  fromHexLength,
  isByteConversionError,
  slice,
  toHex,
  toHexLength,
  tryAsciiToBytes,
  tryBigIntToBytes,
  tryBigIntToBytesLength,
  tryFormatGroupedHex,
  tryFromHex,
  tryFromHexLength,
  trySlice,
  tryToHexLength,
} from "../src/bytes.js";

describe("hex", () => {
  it("estimates prefixed hex and decoded byte lengths without changing the encodings", () => {
    const empty = new Uint8Array();
    const fixedWidth = new Uint8Array([0x01, 0x23, 0xab, 0xff]);

    expect(toHexLength(empty.length)).toBe(toHex(empty).length);
    expect(toHexLength(fixedWidth.length)).toBe(toHex(fixedWidth).length);
    expect(fromHexLength("0x")).toBe(fromHex("0x").length);
    expect(fromHexLength("0x0123abff")).toBe(fromHex("0x0123abff").length);
    expect(fromHexLength("abcd", 2)).toBe(fromHex("abcd", 2).length);
    expect(() => fromHexLength("0xabc")).toThrow();
    expect(() => fromHexLength("0xzz")).toThrow();
    expect(() => fromHexLength("0x0102", 1)).toThrow();
  });

  it("round trips every byte value", () => {
    const all = new Uint8Array(256);
    for (let i = 0; i < 256; i += 1) all[i] = i;
    expect(fromHex(toHex(all))).toEqual(all);
    expect(fromHex(toHex(all).replace(/^0x/, "0X"))).toEqual(all);
  });

  it("encodes every single byte with a lowercase prefix and two lowercase digits", () => {
    for (let value = 0; value < 256; value += 1) {
      const expected = `0x${value.toString(16).padStart(2, "0")}`;
      expect(toHex(new Uint8Array([value]))).toBe(expected);
    }
  });

  it("pads a single digit byte", () => {
    // The bug this catches is "0x" + 5 instead of "0x" + 05, which shifts every byte after it.
    expect(toHex(new Uint8Array([0x05, 0x00, 0x0f]))).toBe("0x05000f");
  });

  it("is empty for empty", () => {
    expect(toHex(new Uint8Array())).toBe("0x");
    expect(fromHex("0x")).toEqual(new Uint8Array());
  });

  it("accepts hex with or without the prefix, and either case", () => {
    expect(fromHex("0xAbCd")).toEqual(new Uint8Array([0xab, 0xcd]));
    expect(fromHex("abcd")).toEqual(new Uint8Array([0xab, 0xcd]));
  });

  it("refuses an odd number of digits rather than guessing which end to pad", () => {
    expect(() => fromHex("0xabc")).toThrow();
  });

  it("refuses a character that is not hex", () => {
    expect(() => fromHex("0xzz")).toThrow();
  });
});

describe("grouped hex for diagnostics", () => {
  const sample = new Uint8Array([0xde, 0xad, 0xbe, 0xef, 0x01, 0x02]);

  it("groups four bytes at a time by default, short last group included", () => {
    expect(formatGroupedHex(sample)).toBe("0xdeadbeef 0102");
    expect(formatGroupedHex(new Uint8Array())).toBe("0x");
    expect(formatGroupedHex(new Uint8Array([0x05]))).toBe("0x05");
  });

  it("takes a different group size when asked", () => {
    expect(formatGroupedHex(sample, { bytesPerGroup: 2 })).toBe("0xdead beef 0102");
    expect(formatGroupedHex(sample, { bytesPerGroup: 1 })).toBe("0xde ad be ef 01 02");
    expect(formatGroupedHex(sample, { bytesPerGroup: 16 })).toBe("0xdeadbeef0102");
  });

  it("shows every byte in order, and leaves the canonical encoding alone", () => {
    const all = new Uint8Array(256);
    for (let i = 0; i < 256; i += 1) all[i] = i;
    const stripped = formatGroupedHex(all).slice(2).replaceAll(" ", "");
    expect(stripped).toBe(toHex(all).slice(2));
    expect(fromHex(stripped)).toEqual(all);
    // Grouping is for eyes only. The value that goes on chain is still the plain hex.
    expect(toHex(sample)).toBe("0xdeadbeef0102");
    expect(sample).toEqual(new Uint8Array([0xde, 0xad, 0xbe, 0xef, 0x01, 0x02]));
  });

  it("truncates only when told to, and says how many bytes it left out", () => {
    expect(formatGroupedHex(sample, { maxBytes: 4 })).toBe("0xdeadbeef … (+2 more bytes)");
    expect(formatGroupedHex(sample, { maxBytes: 5 })).toBe("0xdeadbeef 01 … (+1 more byte)");
    // A cut inside a group shows a short group, not a padded or reordered one.
    expect(formatGroupedHex(sample, { maxBytes: 3 })).toBe("0xdeadbe … (+3 more bytes)");
    expect(formatGroupedHex(sample, { maxBytes: 0 })).toBe("0x … (+6 more bytes)");
    // A budget that covers the input is not a truncation, so there is no suffix to misread.
    expect(formatGroupedHex(sample, { maxBytes: 6 })).toBe("0xdeadbeef 0102");
    expect(formatGroupedHex(sample, { maxBytes: 64 })).toBe("0xdeadbeef 0102");
  });

  it("refuses group and budget sizes that are not whole byte counts", () => {
    expect(() => formatGroupedHex(sample, { bytesPerGroup: 0 })).toThrow();
    expect(() => formatGroupedHex(sample, { bytesPerGroup: -2 })).toThrow();
    expect(() => formatGroupedHex(sample, { bytesPerGroup: 1.5 })).toThrow();
    expect(() => formatGroupedHex(sample, { maxBytes: -1 })).toThrow();
    expect(() => formatGroupedHex(sample, { maxBytes: 2.5 })).toThrow();
  });
});

describe("big endian integers", () => {
  it("estimates fixed-width integer output after checking the value fits", () => {
    expect(bigIntToBytesLength(0n, 0)).toBe(bigIntToBytes(0n, 0).length);
    expect(bigIntToBytesLength(0x0123456789abcdefn, 8)).toBe(
      bigIntToBytes(0x0123456789abcdefn, 8).length,
    );
    expect(() => bigIntToBytesLength(256n, 1)).toThrow();
  });

  it("reads and writes the same value", () => {
    const value = 0x0123456789abcdefn;
    expect(bytesToBigInt(bigIntToBytes(value, 8))).toBe(value);
  });

  it("is big endian, most significant byte first", () => {
    expect(toHex(bigIntToBytes(1n, 4))).toBe("0x00000001");
    expect(bytesToBigInt(new Uint8Array([0x01, 0x00]))).toBe(256n);
  });

  it("holds a value a double cannot", () => {
    // Two to the fifty three plus one. A muxed sub account id this size is ordinary, and a
    // double cannot hold it: converting loses the low bit and credits the wrong sub account.
    const beyondDouble = 9_007_199_254_740_993n;
    expect(bytesToBigInt(bigIntToBytes(beyondDouble, 8))).toBe(beyondDouble);
    expect(BigInt(Number(beyondDouble))).toBe(9_007_199_254_740_992n);
  });

  it("refuses a value too wide for the field rather than truncating it", () => {
    expect(() => bigIntToBytes(256n, 1)).toThrow();
    expect(() => bigIntToBytes(-1n, 8)).toThrow();
  });

  it("reads an empty slice as zero", () => {
    expect(bytesToBigInt(new Uint8Array())).toBe(0n);
  });
});

describe("plumbing", () => {
  it("estimates concatenated and ASCII byte lengths", () => {
    const first = new Uint8Array([1, 2]);
    const second = new Uint8Array([3, 4, 5]);
    expect(concatBytesLength()).toBe(concatBytes().length);
    expect(concatBytesLength(first, new Uint8Array(), second)).toBe(
      concatBytes(first, new Uint8Array(), second).length,
    );
    expect(asciiToBytesLength("")).toBe(asciiToBytes("").length);
    expect(asciiToBytesLength("GA5ZYIIV")).toBe(asciiToBytes("GA5ZYIIV").length);
    expect(() => asciiToBytesLength("café")).toThrow();
  });

  it("concatenates in order", () => {
    const joined = concatBytes(new Uint8Array([1]), new Uint8Array(), new Uint8Array([2, 3]));
    expect(joined).toEqual(new Uint8Array([1, 2, 3]));
  });

  it("does not alias partially overlapping views of the same fixture", () => {
    const fixture = new Uint8Array([0x10, 0x11, 0x12, 0x13, 0x14, 0x15]);
    const first = fixture.subarray(1, 4);
    const second = fixture.subarray(3, 6);

    const joined = concatBytes(first, second);
    expect(joined).toEqual(new Uint8Array([0x11, 0x12, 0x13, 0x13, 0x14, 0x15]));

    joined[0] = 0xff;
    joined[5] = 0xee;

    expect(joined).toEqual(new Uint8Array([0xff, 0x12, 0x13, 0x13, 0x14, 0xee]));
    expect(fixture).toEqual(new Uint8Array([0x10, 0x11, 0x12, 0x13, 0x14, 0x15]));
    expect(first).toEqual(new Uint8Array([0x11, 0x12, 0x13]));
    expect(second).toEqual(new Uint8Array([0x13, 0x14, 0x15]));
  });

  it("compares by content and by length", () => {
    expect(equalBytes(new Uint8Array([1, 2]), new Uint8Array([1, 2]))).toBe(true);
    expect(equalBytes(new Uint8Array([1, 2]), new Uint8Array([1, 3]))).toBe(false);
    expect(equalBytes(new Uint8Array([1, 2]), new Uint8Array([1, 2, 3]))).toBe(false);
  });

  it("slices without aliasing the source, so a later write cannot reach back", () => {
    const source = new Uint8Array([1, 2, 3, 4]);
    const taken = slice(source, 1, 3);
    expect(taken).toEqual(new Uint8Array([2, 3]));
    source[1] = 99;
    expect(taken[0]).toBe(2);
  });

  it("refuses a slice past the end instead of returning a short one", () => {
    expect(() => slice(new Uint8Array([1, 2]), 0, 5)).toThrow();
  });

  it("round trips ascii", () => {
    expect(bytesToAscii(asciiToBytes("GA5ZYIIV"))).toBe("GA5ZYIIV");
  });

  it("refuses anything outside ascii, because a strkey never contains it", () => {
    expect(() => asciiToBytes("café")).toThrow();
  });
});

describe("bigIntToBytes width validation (Issue #337)", () => {
  it("supports zero width for zero and rejects non-zero values", async () => {
    const { bigIntToBytes } = await import("../src/bytes.js");
    expect(bigIntToBytes(0n, 0)).toEqual(new Uint8Array(0));
    expect(() => bigIntToBytes(1n, 0)).toThrow(/does not fit in 0 bytes/);
  });

  it("encodes valid fixed widths and rejects bigint overflow", async () => {
    const { bigIntToBytes, bytesToBigInt } = await import("../src/bytes.js");
    const encoded = bigIntToBytes(0xdeadbeefn, 4);
    expect(encoded).toEqual(new Uint8Array([0xde, 0xad, 0xbe, 0xef]));
    expect(bytesToBigInt(encoded)).toBe(0xdeadbeefn);
    expect(() => bigIntToBytes(1n << 64n, 8)).toThrow(/does not fit in 8 bytes/);
  });

  it("rejects negative, fractional, non-finite, and unsafe byte widths before allocation", async () => {
    const { bigIntToBytes } = await import("../src/bytes.js");
    for (const width of [
      -1,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      Number.MAX_SAFE_INTEGER + 1,
    ]) {
      expect(() => bigIntToBytes(0n, width)).toThrow(RangeError);
      expect(() => bigIntToBytes(0n, width)).toThrow(/non-negative safe integer/);
    }
  });
});

describe("typed byte conversion results (Issue #342)", () => {
  it("returns success values that match the throwing functions", () => {
    expect(tryFromHex("0xAbCd")).toEqual({ ok: true, value: new Uint8Array([0xab, 0xcd]) });
    expect(tryFromHexLength("0x0123abff")).toEqual({ ok: true, value: 4 });
    expect(tryToHexLength(4)).toEqual({ ok: true, value: 10 });
    expect(tryBigIntToBytes(0xdeadbeefn, 4)).toEqual({
      ok: true,
      value: new Uint8Array([0xde, 0xad, 0xbe, 0xef]),
    });
    expect(tryBigIntToBytesLength(0xdeadbeefn, 4)).toEqual({ ok: true, value: 4 });
    expect(tryAsciiToBytes("GA5ZYIIV")).toEqual({
      ok: true,
      value: asciiToBytes("GA5ZYIIV"),
    });
    expect(tryFormatGroupedHex(new Uint8Array([0xde, 0xad]))).toEqual({
      ok: true,
      value: "0xdead",
    });
    expect(trySlice(new Uint8Array([1, 2, 3]), 1, 3)).toEqual({
      ok: true,
      value: new Uint8Array([2, 3]),
    });
  });

  it("narrows spelling, length and overflow failures by code instead of message text", () => {
    const odd = tryFromHex("0xabc");
    expect(odd.ok).toBe(false);
    if (!odd.ok) {
      expect(odd.error).toBeInstanceOf(ByteConversionError);
      expect(odd.error).toBeInstanceOf(RangeError);
      expect(odd.error.code).toBe("oddLength");
      expect(isByteConversionError(odd.error)).toBe(true);
    }

    const spelling = tryFromHex("0xzz");
    expect(spelling.ok).toBe(false);
    if (!spelling.ok) expect(spelling.error.code).toBe("invalidHex");

    const partialSpelling = tryFromHex("0x0g");
    expect(partialSpelling.ok).toBe(false);
    if (!partialSpelling.ok) expect(partialSpelling.error.code).toBe("invalidHex");

    const partialLength = tryFromHexLength("0x0g");
    expect(partialLength.ok).toBe(false);
    if (!partialLength.ok) expect(partialLength.error.code).toBe("invalidHex");

    const overBudget = tryFromHex("0x0102", 1);
    expect(overBudget.ok).toBe(false);
    if (!overBudget.ok) expect(overBudget.error.code).toBe("limitExceeded");

    const badLimit = tryFromHex("0x0102", -1);
    expect(badLimit.ok).toBe(false);
    if (!badLimit.ok) expect(badLimit.error.code).toBe("invalidLimit");

    const overflowingLength = tryToHexLength(Number.MAX_SAFE_INTEGER);
    expect(overflowingLength.ok).toBe(false);
    if (!overflowingLength.ok) expect(overflowingLength.error.code).toBe("lengthOverflow");

    const badWidth = tryBigIntToBytes(1n, 1.5);
    expect(badWidth.ok).toBe(false);
    if (!badWidth.ok) expect(badWidth.error.code).toBe("invalidWidth");

    const negative = tryBigIntToBytes(-1n, 4);
    expect(negative.ok).toBe(false);
    if (!negative.ok) expect(negative.error.code).toBe("negativeValue");

    const overflow = tryBigIntToBytesLength(256n, 1);
    expect(overflow.ok).toBe(false);
    if (!overflow.ok) expect(overflow.error.code).toBe("overflow");

    const notAscii = tryAsciiToBytes("café");
    expect(notAscii.ok).toBe(false);
    if (!notAscii.ok) expect(notAscii.error.code).toBe("notAscii");

    const badSlice = trySlice(new Uint8Array([1, 2]), 0, 5);
    expect(badSlice.ok).toBe(false);
    if (!badSlice.ok) expect(badSlice.error.code).toBe("sliceOutOfBounds");
  });

  it("keeps the existing throwing functions throw-compatible", () => {
    for (const run of [
      () => fromHex("0xabc"),
      () => fromHex("0xzz"),
      () => fromHex("0x0102", 1),
      () => bigIntToBytes(256n, 1),
      () => asciiToBytes("café"),
      () => slice(new Uint8Array([1, 2]), 0, 5),
    ]) {
      expect(run).toThrow(RangeError);
      expect(run).toThrow(ByteConversionError);
    }
    expect(() => fromHex("0xabc")).toThrow("hex needs an even number of digits, got 3");
    expect(() => bigIntToBytes(256n, 1)).toThrow("256 does not fit in 1 bytes");
  });
});
