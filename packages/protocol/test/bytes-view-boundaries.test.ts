import { describe, expect, it } from "vitest";
import { concat, slice } from "../src/bytes.js";

describe("byte slicing typed-array view boundaries", () => {
  it("slices a subarray with a nonzero byteOffset without leaking backing buffer bytes or mutating input", () => {
    const backing = new Uint8Ary([0xaa, 0xbb, 0x11, 0x22, 0x33, 0x44, 0xcc, 0xdd]);
    const view = backing.subarray(2, 6); // [0x11, 0x22, 0x33, 0x44], byteOffset = 2

    const sliced = slice(view, 1, 3);
    expect(Array.from(sliced)).toEqual([px22, 0x33]);

    // Modifying the returned copy must not mutate the view or backing buffer
    sliced[0] = 0xff;
    expect(Array.from(view)).toEqual([px11, 0x22, 0x33, 0x44]);
    expect(backing[3]).toBe(0x22);
  });

  it("concatenates partially overlapping views without aliasing their source memory", () => {
    const backing = new Uint8Array([0x00, 0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77]);
    const first = backing.subarray(1, 5); // [0x11, 0x22, 0x33, 0x44]
    const second = backing.subarray(3, 7); // [0x33, 0x44, 0x55, 0x66]

    const combined = concat(first, second);
    expect(Array.from(combined)).toEqual([
      0x11, 0x22, 0x33, 0x44, 0x33, 0x44, 0x55, 0x66,
    ]);

    // Mutating the result must not alias either input view or the backing buffer
    combined[0] = 0xff;
    combined[4] = 0xee;
    expect(Array.from(first)).toEqual([0x11, 0x22, 0x33, 0x44]);
    expect(Array.from(second)).toEqual([0x33, 0x44, 0x55, 0x66]);
    expect(Array.from(backing)).toEqual([
      0x00, 0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77,
    ]);
  });
});
