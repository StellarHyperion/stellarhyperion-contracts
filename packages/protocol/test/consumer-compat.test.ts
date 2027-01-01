import { afterEach, describe, expect, it, vi } from "vitest";
import * as rootApi from "../src/index.js";
import {
  CONSUMER_COMPAT_REPORT_VERSION,
  ConsumerCompatibilityError,
  assessConsumerCompatibility,
  assessConsumerVersionCompatibility,
  compareSemver,
  formatConsumerCompatibilityReport,
  parseSemver,
  selectConsumerInterface,
  type MinimumConsumerInterface,
  type PinnedArchiveDescriptor,
} from "../src/chains.js";

const PINNED_DIGEST = "A".repeat(64);
const PINNED_REVISION = "0123456789abcdef0123456789abcdef01234567";

function pinnedArchive(overrides: Partial<PinnedArchiveDescriptor> = {}): PinnedArchiveDescriptor {
  return {
    packageName: "@hyperion/protocol",
    packageVersion: "0.2.0",
    archiveSha256: PINNED_DIGEST,
    sourceRevision: PINNED_REVISION,
    exports: {
      ".": {
        import: "./dist/index.js",
        types: "./dist/index.d.ts",
        moduleFormats: ["esm"],
        symbols: ["CHAIN_KEYS", "chainByKey", "parseUnits", "formatUnits", "routeCapabilityFor"],
      },
      "./abi": {
        import: "./dist/abi/index.js",
        types: "./dist/abi/index.d.ts",
        moduleFormats: ["esm"],
        symbols: ["hyperionRouterAbi", "erc20Abi"],
      },
    },
    files: [
      "package.json",
      "README.md",
      "dist/index.js",
      "dist/index.d.ts",
      "dist/abi/index.js",
      "dist/abi/index.d.ts",
    ],
    capabilities: [
      { id: "route-capabilities", status: "active", sinceVersion: "0.1.0" },
      { id: "quote-explanation", status: "active", sinceVersion: "0.2.0" },
      {
        id: "evm-execution",
        status: "gated",
        detail: "EVM routes remain gated until independently validated",
      },
    ],
    ...overrides,
  };
}

const DOCUMENTED_INTERFACES: readonly MinimumConsumerInterface[] = [
  {
    consumerName: "hyperion-app",
    consumerVersion: "1.0.0",
    minimumSdkVersion: "0.1.0",
    requiredExports: [
      {
        subpath: ".",
        symbols: ["CHAIN_KEYS", "chainByKey", "parseUnits"],
        moduleFormat: "esm",
        requireTypes: true,
      },
    ],
    optionalExports: [{ subpath: "./abi", symbols: ["hyperionRouterAbi"], requireTypes: true }],
    optionalCapabilities: [
      { id: "route-capabilities", description: "Separate route activation records" },
    ],
  },
  {
    consumerName: "hyperion-app",
    consumerVersion: "1.1.0",
    minimumSdkVersion: "0.2.0",
    requiredExports: [
      {
        subpath: ".",
        symbols: ["CHAIN_KEYS", "chainByKey", "routeCapabilityFor"],
        moduleFormat: "esm",
        requireTypes: true,
      },
      {
        subpath: "./abi",
        symbols: ["hyperionRouterAbi", "erc20Abi"],
        moduleFormat: "esm",
        requireTypes: true,
      },
    ],
    optionalCapabilities: [
      { id: "quote-explanation", description: "Machine-readable quote check tree" },
      { id: "evm-execution", description: "Validated EVM-source routing" },
    ],
  },
];

describe("offline consumer compatibility report", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("re-exports consumer compatibility helpers from chains.ts through the package barrel", () => {
    expect(rootApi.assessConsumerCompatibility).toBe(assessConsumerCompatibility);
    expect(rootApi.assessConsumerVersionCompatibility).toBe(assessConsumerVersionCompatibility);
    expect(rootApi.selectConsumerInterface).toBe(selectConsumerInterface);
    expect(rootApi.formatConsumerCompatibilityReport).toBe(formatConsumerCompatibilityReport);
    expect(rootApi.compareSemver).toBe(compareSemver);
    expect(rootApi.parseSemver).toBe(parseSemver);
  });

  it("evaluates compatibility without contacting any external registry", () => {
    const fetchSpy = vi.fn(() => {
      throw new Error("network registry lookup must never occur");
    });
    vi.stubGlobal("fetch", fetchSpy);

    const report = assessConsumerVersionCompatibility(
      pinnedArchive(),
      DOCUMENTED_INTERFACES,
      "1.0.0",
    );

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(report.reportVersion).toBe(CONSUMER_COMPAT_REPORT_VERSION);
    expect(report.offline).toBe(true);
    expect(report.compatible).toBe(true);
    expect(report.status).toBe("compatible");
    expect(report.archive.archiveSha256).toBe("a".repeat(64));
    expect(report.supportedExports.map((entry) => entry.subpath)).toEqual([".", "./abi"]);
    expect(report.supportedOptionalCapabilities.map((entry) => entry.id)).toEqual([
      "route-capabilities",
    ]);
    expect(report.missingRequiredExports).toEqual([]);
    expect(report.missingOptionalExports).toEqual([]);
    expect(report.missingOptionalCapabilities).toEqual([]);
    expect(JSON.parse(JSON.stringify(report)) as unknown).toEqual(report);
  });

  it("reports missing and gated optional capabilities without failing required compatibility", () => {
    const archive = pinnedArchive({
      capabilities: [
        { id: "route-capabilities", status: "active", sinceVersion: "0.1.0" },
        { id: "quote-explanation", status: "active", sinceVersion: "0.3.0" },
        { id: "evm-execution", status: "gated" },
      ],
    });
    const consumer: MinimumConsumerInterface = {
      consumerName: "hyperion-app",
      consumerVersion: "1.2.0",
      minimumSdkVersion: "0.2.0",
      requiredExports: [{ subpath: ".", symbols: ["CHAIN_KEYS"], requireTypes: true }],
      optionalExports: [
        { subpath: "./telemetry", symbols: ["traceQuote"] },
        { subpath: "./abi", symbols: ["hyperionRouterAbi"] },
      ],
      optionalCapabilities: [
        "route-capabilities",
        { id: "quote-explanation", description: "Quote explanation tree" },
        { id: "evm-execution", description: "Active EVM routing" },
        { id: "batch-settlement", description: "Optional settlement helper" },
      ],
    };

    const report = assessConsumerCompatibility(archive, consumer);
    expect(report.compatible).toBe(true);
    expect(report.status).toBe("compatible-with-missing-optionals");
    expect(report.supportedExports.map((entry) => entry.subpath)).toEqual([".", "./abi"]);
    expect(report.missingOptionalExports).toEqual([
      expect.objectContaining({ subpath: "./telemetry", reason: "missing-subpath" }),
    ]);
    expect(report.supportedOptionalCapabilities.map((entry) => entry.id)).toEqual([
      "route-capabilities",
    ]);
    expect(report.missingOptionalCapabilities).toEqual([
      expect.objectContaining({ id: "batch-settlement", reason: "absent" }),
      expect.objectContaining({ id: "evm-execution", reason: "gated" }),
      expect.objectContaining({ id: "quote-explanation", reason: "insufficient-sdk-version" }),
    ]);
  });

  it("marks compatibility false when version, package identity, or required exports fail", () => {
    const oldArchive = pinnedArchive({
      packageName: "@other/protocol",
      packageVersion: "0.1.0",
      exports: {
        ".": {
          import: "./dist/index.js",
          moduleFormats: ["esm"],
          symbols: ["CHAIN_KEYS"],
        },
        "./abi": {
          import: "./dist/abi/index.js",
          types: "./dist/abi/index.d.ts",
          moduleFormats: ["esm"],
          symbols: ["hyperionRouterAbi"],
        },
      },
      files: ["package.json", "dist/index.js", "dist/abi/index.d.ts"],
    });

    const selected = selectConsumerInterface(DOCUMENTED_INTERFACES, "1.1.0");
    const report = assessConsumerCompatibility(oldArchive, selected);

    expect(report.compatible).toBe(false);
    expect(report.status).toBe("incompatible");
    expect(report.packageIdentityMatches).toBe(false);
    expect(report.versionCompatible).toBe(false);
    expect(report.supportedExports).toEqual([]);
    expect(report.missingRequiredExports).toEqual([
      expect.objectContaining({ subpath: ".", reason: "missing-types" }),
      expect.objectContaining({
        subpath: "./abi",
        reason: "missing-archive-file",
        missingFiles: ["dist/abi/index.js"],
      }),
    ]);
  });

  it("detects missing symbols and unsupported module formats accurately", () => {
    const report = assessConsumerCompatibility(pinnedArchive(), {
      consumerVersion: "1.0.0",
      minimumSdkVersion: "0.2.0",
      requiredExports: [
        { subpath: ".", symbols: ["CHAIN_KEYS", "missingHelper"] },
        { subpath: "./abi", moduleFormat: "cjs" },
      ],
    });

    expect(report.compatible).toBe(false);
    expect(report.missingRequiredExports).toEqual([
      expect.objectContaining({
        subpath: ".",
        reason: "missing-symbols",
        missingSymbols: ["missingHelper"],
      }),
      expect.objectContaining({
        subpath: "./abi",
        reason: "unsupported-module-format",
      }),
    ]);
  });

  it("implements strict SemVer precedence including prerelease identifiers", () => {
    expect(compareSemver("0.2.0-alpha.1", "0.2.0-alpha.2")).toBe(-1);
    expect(compareSemver("0.2.0-alpha.2", "0.2.0-beta")).toBe(-1);
    expect(compareSemver("0.2.0-beta", "0.2.0")).toBe(-1);
    expect(compareSemver("0.2.0+build.1", "0.2.0+build.2")).toBe(0);
    expect(parseSemver("1.2.3-rc.1+meta")).toEqual({
      major: 1,
      minor: 2,
      patch: 3,
      prerelease: ["rc", 1],
      build: ["meta"],
    });
  });

  it("refuses unpinned inputs, registry URLs, traversal paths, and unknown consumer versions", () => {
    expect(() =>
      assessConsumerCompatibility(
        pinnedArchive({ packageVersion: "^0.2.0" }),
        DOCUMENTED_INTERFACES[0]!,
      ),
    ).toThrow(ConsumerCompatibilityError);
    expect(() =>
      assessConsumerCompatibility(
        pinnedArchive({ archiveSha256: "short" }),
        DOCUMENTED_INTERFACES[0]!,
      ),
    ).toThrow(ConsumerCompatibilityError);
    expect(() =>
      assessConsumerCompatibility(
        {
          ...pinnedArchive(),
          registryUrl: "https://registry.npmjs.org",
        } as PinnedArchiveDescriptor,
        DOCUMENTED_INTERFACES[0]!,
      ),
    ).toThrow(/registry lookups are prohibited/);
    expect(() =>
      assessConsumerCompatibility(
        pinnedArchive({ sourceRevision: "refs/heads/dev" }),
        DOCUMENTED_INTERFACES[0]!,
      ),
    ).toThrow(ConsumerCompatibilityError);
    expect(() =>
      assessConsumerCompatibility(
        pinnedArchive({ files: ["../outside.js"] }),
        DOCUMENTED_INTERFACES[0]!,
      ),
    ).toThrow(ConsumerCompatibilityError);
    expect(() => selectConsumerInterface(DOCUMENTED_INTERFACES, "9.9.9")).toThrow(
      /unknown consumerVersion/,
    );
    expect(() =>
      selectConsumerInterface([...DOCUMENTED_INTERFACES, DOCUMENTED_INTERFACES[0]!], "1.0.0"),
    ).toThrow(/duplicate documented consumerVersion/);
    expect(() =>
      assessConsumerCompatibility(
        null as unknown as PinnedArchiveDescriptor,
        DOCUMENTED_INTERFACES[0]!,
      ),
    ).toThrow(ConsumerCompatibilityError);
  });

  it("renders a single-line-per-entry report with JSON-quoted values", () => {
    const selected = selectConsumerInterface(DOCUMENTED_INTERFACES, "1.1.0");
    const report = assessConsumerCompatibility(pinnedArchive(), {
      ...selected,
      consumerName: 'app\n"injected"',
    });
    const rendered = formatConsumerCompatibilityReport(report);
    const lines = rendered.trimEnd().split("\n");

    expect(lines[0]).toContain('consumer="app\\n\\"injected\\""@"1.1.0"');
    expect(rendered).toContain('supported export (required): "."');
    expect(rendered).toContain('missing optional capability: "evm-execution" (gated)');
    expect(lines.length).toBeGreaterThanOrEqual(4);
  });
});
