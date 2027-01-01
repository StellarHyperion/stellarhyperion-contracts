import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { C_ADDR, G_ADDR, M_ADDR } from "./fixtures.js";

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const viteBin = join(packageRoot, "node_modules", "vite", "bin", "vite.js");

describe("byte codecs in a browser-targeted SDK bundle", () => {
  it("round trips bytes and Stellar addresses without Node globals", () => {
    const tempRoot = mkdtempSync(join(tmpdir(), "hyperion-byte-browser-"));
    try {
      writeFileSync(
        join(tempRoot, "package.json"),
        `${JSON.stringify({ name: "byte-browser-fixture", private: true, type: "module" })}\n`,
      );
      writeFileSync(
        join(tempRoot, "browser-fixture.mjs"),
        [
          `import { toHex, fromHex, equalBytes, bytesToBigInt, bigIntToBytes, AddressKind, parseStellarAddress, encodeStellarAddress } from ${JSON.stringify(join(packageRoot, "src", "index.js"))};`,
          "if (typeof process !== 'undefined' || typeof Buffer !== 'undefined') {",
          "  throw new Error('Browser fixture must not expose Node globals');",
          "}",
          "if (typeof window === 'undefined') {",
          "  throw new Error('Browser fixture expects a window global');",
          "}",
          "const bytes = Uint8Array.from({ length: 256 }, (_, index) => index);",
          "const hex = toHex(bytes);",
          "const decodedBytes = fromHex(hex);",
          "const integerRoundTrip = bigIntToBytes(bytesToBigInt(bytes), bytes.length);",
          `const addresses = ${JSON.stringify([G_ADDR, C_ADDR, M_ADDR])};`,
          "const addressRoundTrips = addresses.map((address) => {",
          "  const parts = parseStellarAddress(address);",
          "  return encodeStellarAddress(parts.kind, parts.key, parts.muxedId) === address;",
          "});",
          "window.__HYPERION_BYTE_CODEC_RESULTS__ = JSON.stringify({",
          "  hex,",
          "  byteRoundTrip: equalBytes(bytes, decodedBytes),",
          "  integerRoundTrip: equalBytes(bytes, integerRoundTrip),",
          "  addressRoundTrips,",
          "  accountKind: parseStellarAddress(addresses[0]).kind === AddressKind.Account,",
          "});",
          "",
        ].join("\n"),
      );
      writeFileSync(
        join(tempRoot, "vite.config.mjs"),
        [
          "export default {",
          '  logLevel: "silent",',
          "  build: {",
          '    outDir: "dist",',
          "    emptyOutDir: true,",
          "    minify: false,",
          '    target: "es2022",',
          "    lib: {",
          '      entry: "browser-fixture.mjs",',
          '      formats: ["iife"],',
          '      name: "HyperionByteCodecFixture",',
          '      fileName: () => "browser-fixture.iife.js",',
          "    },",
          "  },",
          "};",
          "",
        ].join("\n"),
      );

      execFileSync(process.execPath, [viteBin, "build"], {
        cwd: tempRoot,
        encoding: "utf8",
      });

      const bundleCode = readFileSync(join(tempRoot, "dist", "browser-fixture.iife.js"), "utf8");
      const sandbox: Record<string, unknown> = {
        __HYPERION_BYTE_CODEC_RESULTS__: "",
      };
      sandbox.window = sandbox;
      sandbox.self = sandbox;
      sandbox.globalThis = sandbox;

      runInNewContext(bundleCode, sandbox, { timeout: 5000 });
      const rawBrowserJson = sandbox.__HYPERION_BYTE_CODEC_RESULTS__;
      expect(typeof rawBrowserJson).toBe("string");
      expect(JSON.parse(rawBrowserJson as string)).toEqual({
        hex: `0x${Array.from({ length: 256 }, (_, index) =>
          index.toString(16).padStart(2, "0"),
        ).join("")}`,
        byteRoundTrip: true,
        integerRoundTrip: true,
        addressRoundTrips: [true, true, true],
        accountKind: true,
      });
    } finally {
      rmSync(tempRoot, { recursive: true, force: true });
    }
  }, 30_000);
});
