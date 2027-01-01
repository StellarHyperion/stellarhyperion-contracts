/**
 * Offline SDK compatibility report for a selected consumer version.
 *
 * Compares a caller-supplied, digest-pinned `@hyperion/protocol` release archive against a
 * documented minimum consumer interface without reading the filesystem, clock, or remote package
 * registries. Reports verified supported exports, missing or broken requirements, and absent or
 * gated optional capabilities cleanly as deterministic JSON-serializable data.
 *
 * Gated capabilities stay excluded from supported capabilities until explicitly activated: an
 * archive or capability entry marked `"gated"` is always reported in
 * `missingOptionalCapabilities`, never promoted to an active capability.
 */

/** Version of the consumer compatibility report format. */
export const CONSUMER_COMPAT_REPORT_VERSION = 1 as const;

export type ExportModuleFormat = "esm" | "cjs";
export type ArchiveCapabilityStatus = "active" | "gated";
export type MissingExportReason =
  | "missing-subpath"
  | "missing-symbols"
  | "missing-types"
  | "unsupported-module-format"
  | "missing-archive-file";
export type MissingCapabilityReason = "absent" | "gated" | "insufficient-sdk-version";
export type ConsumerCompatibilityStatus =
  "compatible" | "compatible-with-missing-optionals" | "incompatible";

export interface ArchiveExportEntry {
  readonly import?: string;
  readonly types?: string;
  readonly symbols?: readonly string[];
  readonly moduleFormats?: readonly ExportModuleFormat[];
}

export interface ArchiveCapabilityEntry {
  readonly id: string;
  readonly status: ArchiveCapabilityStatus;
  readonly sinceVersion?: string;
  readonly detail?: string;
}

export interface PinnedArchiveDescriptor {
  readonly packageName: string;
  readonly packageVersion: string;
  readonly archiveSha256: string;
  readonly sourceRevision?: string;
  readonly exports: Readonly<Record<string, ArchiveExportEntry>>;
  readonly files?: readonly string[];
  readonly capabilities?: readonly (string | ArchiveCapabilityEntry)[];
}

export interface ConsumerExportRequirement {
  readonly subpath: string;
  readonly symbols?: readonly string[];
  readonly moduleFormat?: ExportModuleFormat;
  readonly requireTypes?: boolean;
}

export interface ConsumerCapabilityRequirement {
  readonly id: string;
  readonly description?: string;
}

export interface MinimumConsumerInterface {
  readonly consumerName?: string;
  readonly consumerVersion: string;
  readonly expectedPackageName?: string;
  readonly minimumSdkVersion: string;
  readonly requiredExports: readonly ConsumerExportRequirement[];
  readonly optionalExports?: readonly ConsumerExportRequirement[];
  readonly optionalCapabilities?: readonly (string | ConsumerCapabilityRequirement)[];
}

export interface ParsedSemver {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
  readonly prerelease: readonly (number | string)[];
  readonly build: readonly string[];
}

export interface SupportedExportReport {
  readonly subpath: string;
  readonly requirement: "required" | "optional";
  readonly importTarget: string | null;
  readonly typesTarget: string | null;
  readonly moduleFormats: readonly ExportModuleFormat[];
  readonly matchedSymbols: readonly string[];
  readonly verifiedArchiveFiles: readonly string[];
}

export interface MissingExportReport {
  readonly subpath: string;
  readonly requirement: "required" | "optional";
  readonly reason: MissingExportReason;
  readonly missingSymbols: readonly string[];
  readonly missingFiles: readonly string[];
  readonly detail: string;
}

export interface SupportedCapabilityReport {
  readonly id: string;
  readonly status: "active";
  readonly sinceVersion: string | null;
  readonly description: string | null;
}

export interface MissingCapabilityReport {
  readonly id: string;
  readonly reason: MissingCapabilityReason;
  readonly description: string | null;
  readonly detail: string;
}

export interface ConsumerCompatibilityReport {
  readonly reportVersion: typeof CONSUMER_COMPAT_REPORT_VERSION;
  readonly offline: true;
  readonly consumerName: string | null;
  readonly consumerVersion: string;
  readonly expectedPackageName: string;
  readonly minimumSdkVersion: string;
  readonly archive: {
    readonly packageName: string;
    readonly packageVersion: string;
    readonly archiveSha256: string;
    readonly sourceRevision: string | null;
  };
  readonly packageIdentityMatches: boolean;
  readonly versionCompatible: boolean;
  readonly compatible: boolean;
  readonly status: ConsumerCompatibilityStatus;
  readonly availableArchiveExports: readonly string[];
  readonly supportedExports: readonly SupportedExportReport[];
  readonly missingRequiredExports: readonly MissingExportReport[];
  readonly missingOptionalExports: readonly MissingExportReport[];
  readonly supportedOptionalCapabilities: readonly SupportedCapabilityReport[];
  readonly missingOptionalCapabilities: readonly MissingCapabilityReport[];
}

/** Thrown when a pinned archive descriptor or consumer interface fails offline validation. */
export class ConsumerCompatibilityError extends Error {
  constructor(
    readonly path: string,
    reason: string,
  ) {
    super(`consumer compatibility input invalid at ${path}: ${reason}`);
    this.name = "ConsumerCompatibilityError";
  }
}

const DEFAULT_PACKAGE_NAME = "@hyperion/protocol";
const MAX_COLLECTION_ENTRIES = 1024;
const SEMVER_PATTERN =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;
const SHA256_PATTERN = /^[0-9a-f]{64}$/i;
const REVISION_PATTERN = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i;
const REMOTE_HINT_PATTERN = /^(?:https?:\/\/|git\+|npm:|jsr:|file:|ssh:\/\/|git@)/i;

function isPlainObject(value: unknown): boolean {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function fail(path: string, reason: string): never {
  throw new ConsumerCompatibilityError(path, reason);
}

function asNonEmptyString(value: unknown, path: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    fail(path, "expected a non-empty string");
  }
  return value.trim();
}

function assertOfflineValue(value: string, path: string): string {
  if (REMOTE_HINT_PATTERN.test(value)) {
    fail(path, "remote URLs and registry specifiers are not permitted in offline checks");
  }
  return value;
}

function assertBoundedLength(entries: readonly unknown[], path: string): void {
  if (entries.length > MAX_COLLECTION_ENTRIES) {
    fail(path, `exceeds limit of ${String(MAX_COLLECTION_ENTRIES)} entries`);
  }
}

function sortStrings(values: Iterable<string>): readonly string[] {
  return [...values].sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
}

function uniqueStrings(values: readonly string[], path: string): readonly string[] {
  assertBoundedLength(values, path);
  const seen = new Set<string>();
  const out: string[] = [];
  for (let index = 0; index < values.length; index += 1) {
    const raw = values[index];
    const item = asNonEmptyString(raw, `${path}[${String(index)}]`);
    if (seen.has(item)) fail(`${path}[${String(index)}]`, `duplicate entry "${item}"`);
    seen.add(item);
    out.push(item);
  }
  return out;
}

/** Parse and validate an exact pinned SemVer string (rejects ranges, wildcards, and URLs). */
export function parseSemver(version: string, path = "version"): ParsedSemver {
  if (typeof version !== "string" || version.trim().length === 0) {
    fail(path, "expected a non-empty SemVer string");
  }
  const trimmed = version.trim();
  assertOfflineValue(trimmed, path);
  if (/^[v^~*<>=xX]/.test(trimmed) || trimmed.toLowerCase() === "latest") {
    fail(path, `expected an exact pinned SemVer version, got "${trimmed}"`);
  }
  const match = SEMVER_PATTERN.exec(trimmed);
  if (!match) {
    fail(path, `invalid SemVer version "${trimmed}"`);
  }
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  if (
    !Number.isSafeInteger(major) ||
    !Number.isSafeInteger(minor) ||
    !Number.isSafeInteger(patch)
  ) {
    fail(path, `SemVer numeric component exceeds safe integer bounds in "${trimmed}"`);
  }

  const prereleaseRaw = match[4];
  const prerelease: (number | string)[] = [];
  if (prereleaseRaw !== undefined) {
    for (const part of prereleaseRaw.split(".")) {
      if (/^\d+$/.test(part)) {
        if (part.length > 1 && part.startsWith("0")) {
          fail(path, `numeric prerelease identifier "${part}" must not have leading zeroes`);
        }
        const numeric = Number(part);
        if (!Number.isSafeInteger(numeric)) {
          fail(path, `numeric prerelease identifier "${part}" exceeds safe integer bounds`);
        }
        prerelease.push(numeric);
      } else {
        prerelease.push(part);
      }
    }
  }

  const buildRaw = match[5];
  const build = buildRaw === undefined ? [] : buildRaw.split(".");
  return { major, minor, patch, prerelease, build };
}

/** Compare two exact SemVer strings according to SemVer 2.0.0 precedence rules. */
export function compareSemver(left: string, right: string): -1 | 0 | 1 {
  const a = parseSemver(left, "leftVersion");
  const b = parseSemver(right, "rightVersion");

  for (const [lhs, rhs] of [
    [a.major, b.major],
    [a.minor, b.minor],
    [a.patch, b.patch],
  ] as const) {
    if (lhs < rhs) return -1;
    if (lhs > rhs) return 1;
  }

  const aPre = a.prerelease;
  const bPre = b.prerelease;
  if (aPre.length === 0 && bPre.length === 0) return 0;
  if (aPre.length === 0) return 1;
  if (bPre.length === 0) return -1;

  const limit = Math.max(aPre.length, bPre.length);
  for (let index = 0; index < limit; index += 1) {
    const lhs = aPre[index];
    const rhs = bPre[index];
    if (lhs === undefined) return -1;
    if (rhs === undefined) return 1;
    if (lhs === rhs) continue;

    const lhsIsNum = typeof lhs === "number";
    const rhsIsNum = typeof rhs === "number";
    if (lhsIsNum && rhsIsNum) return lhs < rhs ? -1 : 1;
    if (lhsIsNum) return -1;
    if (rhsIsNum) return 1;
    return lhs < rhs ? -1 : 1;
  }
  return 0;
}

function normalizeSubpath(subpath: string, path: string): string {
  const value = assertOfflineValue(asNonEmptyString(subpath, path), path);
  if (value === ".") return value;
  if (
    !value.startsWith("./") ||
    value.includes("\\") ||
    value.split("/").some((segment, index) => (index > 0 && segment === "") || segment === "..")
  ) {
    fail(path, `invalid package export subpath "${value}"`);
  }
  return value;
}

function normalizeRelativeTarget(target: string, path: string): string {
  const value = assertOfflineValue(asNonEmptyString(target, path), path);
  if (value.startsWith("/") || /^[A-Za-z]:/.test(value) || value.includes("\\")) {
    fail(path, `expected relative archive target path, got "${value}"`);
  }
  const stripped = value.startsWith("./") ? value.slice(2) : value;
  const segments = stripped.split("/");
  if (
    stripped.length === 0 ||
    segments.some((segment) => segment === "" || segment === "." || segment === "..")
  ) {
    fail(path, `unsafe relative archive target path "${value}"`);
  }
  return stripped;
}

function normalizeArchiveFiles(files: readonly string[] | undefined): ReadonlySet<string> | null {
  if (files === undefined) return null;
  assertBoundedLength(files, "archive.files");
  const normalized = new Set<string>();
  const folded = new Set<string>();
  for (let index = 0; index < files.length; index += 1) {
    const entry = files[index];
    const clean = normalizeRelativeTarget(entry ?? "", `archive.files[${String(index)}]`);
    const lower = clean.toLowerCase();
    if (folded.has(lower)) {
      fail(`archive.files[${String(index)}]`, `duplicate archive file "${clean}"`);
    }
    folded.add(lower);
    normalized.add(clean);
  }
  return normalized;
}

interface NormalizedExportEntry {
  readonly importTarget: string | null;
  readonly importArchivePath: string | null;
  readonly typesTarget: string | null;
  readonly typesArchivePath: string | null;
  readonly moduleFormats: readonly ExportModuleFormat[];
  readonly symbols: ReadonlySet<string> | null;
}

function parseModuleFormat(value: unknown, path: string): ExportModuleFormat {
  if (value !== "esm" && value !== "cjs") {
    fail(path, `expected "esm" or "cjs", got "${String(value)}"`);
  }
  return value;
}

function parseCapabilityStatus(value: unknown, path: string): ArchiveCapabilityStatus {
  if (value !== "active" && value !== "gated") {
    fail(path, 'expected "active" or "gated"');
  }
  return value;
}

function validateModuleFormats(
  formats: readonly ExportModuleFormat[] | undefined,
  path: string,
): readonly ExportModuleFormat[] {
  if (formats === undefined) return ["esm"];
  if (formats.length === 0) fail(path, "expected at least one module format");
  const seen = new Set<ExportModuleFormat>();
  const out: ExportModuleFormat[] = [];
  for (let index = 0; index < formats.length; index += 1) {
    const format = parseModuleFormat(formats[index], `${path}[${String(index)}]`);
    if (!seen.has(format)) {
      seen.add(format);
      out.push(format);
    }
  }
  return out;
}

function normalizeArchiveExports(
  rawExports: Readonly<Record<string, ArchiveExportEntry>>,
): ReadonlyMap<string, NormalizedExportEntry> {
  if (!isPlainObject(rawExports)) {
    fail("archive.exports", "expected an export map object");
  }
  const keys = Object.keys(rawExports);
  assertBoundedLength(keys, "archive.exports");
  if (keys.length === 0) fail("archive.exports", "expected at least one exported subpath");

  const normalized = new Map<string, NormalizedExportEntry>();
  for (const rawKey of keys) {
    const subpath = normalizeSubpath(rawKey, `archive.exports[${JSON.stringify(rawKey)}]`);
    const entry = rawExports[rawKey];
    if (!isPlainObject(entry) || entry === undefined) {
      fail(`archive.exports[${JSON.stringify(rawKey)}]`, "expected an export entry object");
    }
    const importTarget =
      entry.import === undefined
        ? null
        : asNonEmptyString(entry.import, `archive.exports[${JSON.stringify(rawKey)}].import`);
    const importArchivePath =
      importTarget === null
        ? null
        : normalizeRelativeTarget(
            importTarget,
            `archive.exports[${JSON.stringify(rawKey)}].import`,
          );
    const typesTarget =
      entry.types === undefined
        ? null
        : asNonEmptyString(entry.types, `archive.exports[${JSON.stringify(rawKey)}].types`);
    const typesArchivePath =
      typesTarget === null
        ? null
        : normalizeRelativeTarget(typesTarget, `archive.exports[${JSON.stringify(rawKey)}].types`);
    if (importTarget === null && typesTarget === null) {
      fail(
        `archive.exports[${JSON.stringify(rawKey)}]`,
        "export entry must specify import and/or types",
      );
    }
    const moduleFormats = validateModuleFormats(
      entry.moduleFormats,
      `archive.exports[${JSON.stringify(rawKey)}].moduleFormats`,
    );
    const symbols =
      entry.symbols === undefined
        ? null
        : new Set(
            uniqueStrings(entry.symbols, `archive.exports[${JSON.stringify(rawKey)}].symbols`),
          );

    if (normalized.has(subpath)) {
      fail(`archive.exports[${JSON.stringify(rawKey)}]`, `duplicate export subpath "${subpath}"`);
    }
    normalized.set(subpath, {
      importTarget,
      importArchivePath,
      typesTarget,
      typesArchivePath,
      moduleFormats,
      symbols,
    });
  }
  return normalized;
}

interface NormalizedArchiveCapability {
  readonly id: string;
  readonly status: ArchiveCapabilityStatus;
  readonly sinceVersion: string | null;
  readonly detail: string | null;
}

function normalizeArchiveCapabilities(
  capabilities: readonly (string | ArchiveCapabilityEntry)[] | undefined,
): ReadonlyMap<string, NormalizedArchiveCapability> {
  const out = new Map<string, NormalizedArchiveCapability>();
  if (capabilities === undefined) return out;
  assertBoundedLength(capabilities, "archive.capabilities");

  for (let index = 0; index < capabilities.length; index += 1) {
    const path = `archive.capabilities[${String(index)}]`;
    const raw = capabilities[index];
    if (typeof raw === "string") {
      const id = assertOfflineValue(asNonEmptyString(raw, path), path);
      if (out.has(id)) fail(path, `duplicate capability "${id}"`);
      out.set(id, { id, status: "active", sinceVersion: null, detail: null });
      continue;
    }
    if (!isPlainObject(raw) || raw === undefined) {
      fail(path, "expected a capability id string or entry object");
    }
    const id = assertOfflineValue(asNonEmptyString(raw.id, `${path}.id`), `${path}.id`);
    const status = parseCapabilityStatus(raw.status, `${path}.status`);
    const sinceVersion =
      raw.sinceVersion === undefined
        ? null
        : (() => {
            const parsed = asNonEmptyString(raw.sinceVersion, `${path}.sinceVersion`);
            parseSemver(parsed, `${path}.sinceVersion`);
            return parsed;
          })();
    const detail = raw.detail === undefined ? null : asNonEmptyString(raw.detail, `${path}.detail`);
    if (out.has(id)) fail(path, `duplicate capability "${id}"`);
    out.set(id, { id, status, sinceVersion, detail });
  }
  return out;
}

function normalizeConsumerExports(
  entries: readonly ConsumerExportRequirement[] | undefined,
  path: string,
): readonly {
  readonly subpath: string;
  readonly symbols: readonly string[];
  readonly moduleFormat: ExportModuleFormat | null;
  readonly requireTypes: boolean;
}[] {
  if (entries === undefined) return [];
  assertBoundedLength(entries, path);
  const seen = new Set<string>();
  const out: {
    readonly subpath: string;
    readonly symbols: readonly string[];
    readonly moduleFormat: ExportModuleFormat | null;
    readonly requireTypes: boolean;
  }[] = [];
  for (let index = 0; index < entries.length; index += 1) {
    const entryPath = `${path}[${String(index)}]`;
    const entry = entries[index];
    if (!isPlainObject(entry) || entry === undefined) {
      fail(entryPath, "expected an export requirement object");
    }
    const subpath = normalizeSubpath(entry.subpath, `${entryPath}.subpath`);
    if (seen.has(subpath)) fail(`${entryPath}.subpath`, `duplicate subpath "${subpath}"`);
    seen.add(subpath);

    const symbols =
      entry.symbols === undefined ? [] : uniqueStrings(entry.symbols, `${entryPath}.symbols`);
    const moduleFormat =
      entry.moduleFormat === undefined
        ? null
        : parseModuleFormat(entry.moduleFormat, `${entryPath}.moduleFormat`);
    const requireTypes = entry.requireTypes ?? false;
    out.push({ subpath, symbols, moduleFormat, requireTypes });
  }
  return out.sort((left, right) =>
    left.subpath < right.subpath ? -1 : left.subpath > right.subpath ? 1 : 0,
  );
}

function normalizeOptionalCapabilities(
  entries: readonly (string | ConsumerCapabilityRequirement)[] | undefined,
): readonly { readonly id: string; readonly description: string | null }[] {
  if (entries === undefined) return [];
  assertBoundedLength(entries, "consumer.optionalCapabilities");
  const seen = new Set<string>();
  const out: { readonly id: string; readonly description: string | null }[] = [];
  for (let index = 0; index < entries.length; index += 1) {
    const path = `consumer.optionalCapabilities[${String(index)}]`;
    const raw = entries[index];
    if (typeof raw === "string") {
      const id = assertOfflineValue(asNonEmptyString(raw, path), path);
      if (seen.has(id)) fail(path, `duplicate optional capability "${id}"`);
      seen.add(id);
      out.push({ id, description: null });
      continue;
    }
    if (!isPlainObject(raw) || raw === undefined) {
      fail(path, "expected a capability id string or requirement object");
    }
    const id = assertOfflineValue(asNonEmptyString(raw.id, `${path}.id`), `${path}.id`);
    if (seen.has(id)) fail(path, `duplicate optional capability "${id}"`);
    seen.add(id);
    const description =
      raw.description === undefined
        ? null
        : asNonEmptyString(raw.description, `${path}.description`);
    out.push({ id, description });
  }
  return out.sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
}

function rejectRegistryHints(input: object, path: string): void {
  const record = input as Record<string, unknown>;
  for (const forbidden of ["registryUrl", "registry", "npmRegistry", "remoteUrl"]) {
    if (Object.hasOwn(record, forbidden) && record[forbidden] !== undefined) {
      fail(
        `${path}.${forbidden}`,
        "registry lookups are prohibited in offline compatibility checks",
      );
    }
  }
}

function evaluateExportRequirement(
  req: {
    readonly subpath: string;
    readonly symbols: readonly string[];
    readonly moduleFormat: ExportModuleFormat | null;
    readonly requireTypes: boolean;
  },
  requirement: "required" | "optional",
  archiveExports: ReadonlyMap<string, NormalizedExportEntry>,
  archiveFiles: ReadonlySet<string> | null,
): { readonly supported?: SupportedExportReport; readonly missing?: MissingExportReport } {
  const exported = archiveExports.get(req.subpath);
  if (exported === undefined) {
    return {
      missing: {
        subpath: req.subpath,
        requirement,
        reason: "missing-subpath",
        missingSymbols: req.symbols,
        missingFiles: [],
        detail: `pinned archive does not export subpath "${req.subpath}"`,
      },
    };
  }

  if (req.moduleFormat !== null && !exported.moduleFormats.includes(req.moduleFormat)) {
    return {
      missing: {
        subpath: req.subpath,
        requirement,
        reason: "unsupported-module-format",
        missingSymbols: [],
        missingFiles: [],
        detail: `subpath "${req.subpath}" supports ${exported.moduleFormats.join(", ")}, not ${req.moduleFormat}`,
      },
    };
  }

  if (req.requireTypes && exported.typesTarget === null) {
    return {
      missing: {
        subpath: req.subpath,
        requirement,
        reason: "missing-types",
        missingSymbols: [],
        missingFiles: [],
        detail: `subpath "${req.subpath}" does not declare TypeScript declarations`,
      },
    };
  }

  const verifiedArchiveFiles: string[] = [];
  const missingFiles: string[] = [];
  for (const candidate of [exported.importArchivePath, exported.typesArchivePath]) {
    if (candidate === null) continue;
    if (archiveFiles !== null && !archiveFiles.has(candidate)) {
      missingFiles.push(candidate);
    } else if (archiveFiles !== null) {
      verifiedArchiveFiles.push(candidate);
    }
  }
  if (missingFiles.length > 0) {
    return {
      missing: {
        subpath: req.subpath,
        requirement,
        reason: "missing-archive-file",
        missingSymbols: [],
        missingFiles,
        detail: `pinned archive inventory is missing packaged target(s) for "${req.subpath}": ${missingFiles.join(", ")}`,
      },
    };
  }

  if (req.symbols.length > 0) {
    const missingSymbols =
      exported.symbols === null
        ? [...req.symbols]
        : req.symbols.filter((symbol) => !exported.symbols?.has(symbol));
    if (missingSymbols.length > 0) {
      return {
        missing: {
          subpath: req.subpath,
          requirement,
          reason: "missing-symbols",
          missingSymbols,
          missingFiles: [],
          detail:
            exported.symbols === null
              ? `pinned archive does not declare exported symbol inventory for "${req.subpath}"`
              : `subpath "${req.subpath}" is missing required symbol(s): ${missingSymbols.join(", ")}`,
        },
      };
    }
  }

  return {
    supported: {
      subpath: req.subpath,
      requirement,
      importTarget: exported.importTarget,
      typesTarget: exported.typesTarget,
      moduleFormats: exported.moduleFormats,
      matchedSymbols: req.symbols,
      verifiedArchiveFiles,
    },
  };
}

/**
 * Select the documented minimum interface for a specific consumer version from a catalog.
 *
 * Refuses ambiguous or duplicate consumerVersion entries and missing versions so tooling never
 * silently falls back to another consumer version.
 */
export function selectConsumerInterface(
  interfaces: readonly MinimumConsumerInterface[],
  consumerVersion: string,
): MinimumConsumerInterface {
  const rawInterfaces: unknown = interfaces;
  if (!Array.isArray(rawInterfaces) || interfaces.length === 0) {
    fail("interfaces", "expected a non-empty list of documented consumer interfaces");
  }
  const catalog: readonly (MinimumConsumerInterface | undefined)[] = interfaces;
  assertBoundedLength(catalog, "interfaces");
  const targetVersion = asNonEmptyString(consumerVersion, "consumerVersion");
  parseSemver(targetVersion, "consumerVersion");

  const seen = new Set<string>();
  let selected: MinimumConsumerInterface | null = null;
  for (let index = 0; index < catalog.length; index += 1) {
    const entry = catalog[index];
    if (!isPlainObject(entry) || entry === undefined) {
      fail(`interfaces[${String(index)}]`, "expected a consumer interface object");
    }
    const version = asNonEmptyString(
      entry.consumerVersion,
      `interfaces[${String(index)}].consumerVersion`,
    );
    parseSemver(version, `interfaces[${String(index)}].consumerVersion`);
    if (seen.has(version)) {
      fail(
        `interfaces[${String(index)}].consumerVersion`,
        `duplicate documented consumerVersion "${version}"`,
      );
    }
    seen.add(version);
    if (compareSemver(version, targetVersion) === 0 && version === targetVersion) {
      selected = entry;
    }
  }

  if (selected === null) {
    fail(
      "consumerVersion",
      `unknown consumerVersion "${targetVersion}"; documented versions are ${sortStrings(seen).join(", ")}`,
    );
  }
  return selected;
}

/**
 * Evaluate a pinned SDK archive against a documented minimum consumer interface strictly offline.
 *
 * Never reads files, environment variables, system clocks, or remote package registries. Reports
 * supported exports, missing/broken required exports, and absent or gated optional capabilities
 * deterministically.
 */
export function assessConsumerCompatibility(
  archive: PinnedArchiveDescriptor,
  consumer: MinimumConsumerInterface,
): ConsumerCompatibilityReport {
  if (!isPlainObject(archive)) {
    fail("archive", "expected a pinned archive descriptor object");
  }
  if (!isPlainObject(consumer)) {
    fail("consumer", "expected a minimum consumer interface object");
  }
  rejectRegistryHints(archive, "archive");
  rejectRegistryHints(consumer, "consumer");

  const packageName = assertOfflineValue(
    asNonEmptyString(archive.packageName, "archive.packageName"),
    "archive.packageName",
  );
  const packageVersion = asNonEmptyString(archive.packageVersion, "archive.packageVersion");
  parseSemver(packageVersion, "archive.packageVersion");

  const archiveSha256Raw = asNonEmptyString(archive.archiveSha256, "archive.archiveSha256");
  if (!SHA256_PATTERN.test(archiveSha256Raw)) {
    fail("archive.archiveSha256", "expected a 64-character hex SHA-256 archive digest");
  }
  const archiveSha256 = archiveSha256Raw.toLowerCase();

  let sourceRevision: string | null = null;
  if (archive.sourceRevision !== undefined) {
    const rev = assertOfflineValue(
      asNonEmptyString(archive.sourceRevision, "archive.sourceRevision"),
      "archive.sourceRevision",
    );
    if (!REVISION_PATTERN.test(rev)) {
      fail("archive.sourceRevision", "expected a 40- or 64-character hex commit revision");
    }
    sourceRevision = rev.toLowerCase();
  }

  const consumerName =
    consumer.consumerName === undefined
      ? null
      : assertOfflineValue(
          asNonEmptyString(consumer.consumerName, "consumer.consumerName"),
          "consumer.consumerName",
        );
  const consumerVersion = asNonEmptyString(consumer.consumerVersion, "consumer.consumerVersion");
  parseSemver(consumerVersion, "consumer.consumerVersion");

  const expectedPackageName =
    consumer.expectedPackageName === undefined
      ? DEFAULT_PACKAGE_NAME
      : assertOfflineValue(
          asNonEmptyString(consumer.expectedPackageName, "consumer.expectedPackageName"),
          "consumer.expectedPackageName",
        );
  const minimumSdkVersion = asNonEmptyString(
    consumer.minimumSdkVersion,
    "consumer.minimumSdkVersion",
  );
  parseSemver(minimumSdkVersion, "consumer.minimumSdkVersion");

  const archiveFiles = normalizeArchiveFiles(archive.files);
  const archiveExports = normalizeArchiveExports(archive.exports);
  const archiveCapabilities = normalizeArchiveCapabilities(archive.capabilities);

  const requiredExports = normalizeConsumerExports(
    consumer.requiredExports,
    "consumer.requiredExports",
  );
  const optionalExports = normalizeConsumerExports(
    consumer.optionalExports,
    "consumer.optionalExports",
  );
  const requiredSubpaths = new Set(requiredExports.map((entry) => entry.subpath));
  for (const optionalEntry of optionalExports) {
    if (requiredSubpaths.has(optionalEntry.subpath)) {
      fail(
        "consumer.optionalExports",
        `subpath "${optionalEntry.subpath}" cannot appear in both requiredExports and optionalExports`,
      );
    }
  }
  const optionalCapabilities = normalizeOptionalCapabilities(consumer.optionalCapabilities);

  const supportedExports: SupportedExportReport[] = [];
  const missingRequiredExports: MissingExportReport[] = [];
  const missingOptionalExports: MissingExportReport[] = [];

  for (const req of requiredExports) {
    const verdict = evaluateExportRequirement(req, "required", archiveExports, archiveFiles);
    if (verdict.supported !== undefined) supportedExports.push(verdict.supported);
    if (verdict.missing !== undefined) missingRequiredExports.push(verdict.missing);
  }
  for (const req of optionalExports) {
    const verdict = evaluateExportRequirement(req, "optional", archiveExports, archiveFiles);
    if (verdict.supported !== undefined) supportedExports.push(verdict.supported);
    if (verdict.missing !== undefined) missingOptionalExports.push(verdict.missing);
  }

  supportedExports.sort((left, right) =>
    left.subpath < right.subpath ? -1 : left.subpath > right.subpath ? 1 : 0,
  );

  const supportedOptionalCapabilities: SupportedCapabilityReport[] = [];
  const missingOptionalCapabilities: MissingCapabilityReport[] = [];
  for (const cap of optionalCapabilities) {
    const provided = archiveCapabilities.get(cap.id);
    if (provided === undefined) {
      missingOptionalCapabilities.push({
        id: cap.id,
        reason: "absent",
        description: cap.description,
        detail: `optional capability "${cap.id}" is absent from archive ${packageVersion}`,
      });
      continue;
    }
    if (provided.status === "gated") {
      missingOptionalCapabilities.push({
        id: cap.id,
        reason: "gated",
        description: cap.description,
        detail:
          provided.detail ??
          `optional capability "${cap.id}" is gated and cannot be treated as active`,
      });
      continue;
    }
    if (
      provided.sinceVersion !== null &&
      compareSemver(packageVersion, provided.sinceVersion) < 0
    ) {
      missingOptionalCapabilities.push({
        id: cap.id,
        reason: "insufficient-sdk-version",
        description: cap.description,
        detail: `optional capability "${cap.id}" requires SDK ${provided.sinceVersion}, archive is ${packageVersion}`,
      });
      continue;
    }
    supportedOptionalCapabilities.push({
      id: cap.id,
      status: "active",
      sinceVersion: provided.sinceVersion,
      description: cap.description,
    });
  }

  const packageIdentityMatches = packageName === expectedPackageName;
  const versionCompatible = compareSemver(packageVersion, minimumSdkVersion) >= 0;
  const compatible =
    packageIdentityMatches && versionCompatible && missingRequiredExports.length === 0;
  const hasMissingOptionals =
    missingOptionalExports.length > 0 || missingOptionalCapabilities.length > 0;
  const status: ConsumerCompatibilityStatus = !compatible
    ? "incompatible"
    : hasMissingOptionals
      ? "compatible-with-missing-optionals"
      : "compatible";

  return {
    reportVersion: CONSUMER_COMPAT_REPORT_VERSION,
    offline: true,
    consumerName,
    consumerVersion,
    expectedPackageName,
    minimumSdkVersion,
    archive: {
      packageName,
      packageVersion,
      archiveSha256,
      sourceRevision,
    },
    packageIdentityMatches,
    versionCompatible,
    compatible,
    status,
    availableArchiveExports: sortStrings(archiveExports.keys()),
    supportedExports,
    missingRequiredExports,
    missingOptionalExports,
    supportedOptionalCapabilities,
    missingOptionalCapabilities,
  };
}

/**
 * Select a documented consumer version interface and run the offline archive compatibility check.
 */
export function assessConsumerVersionCompatibility(
  archive: PinnedArchiveDescriptor,
  interfaces: readonly MinimumConsumerInterface[],
  consumerVersion: string,
): ConsumerCompatibilityReport {
  const selected = selectConsumerInterface(interfaces, consumerVersion);
  return assessConsumerCompatibility(archive, selected);
}

/**
 * Render a deterministic, single-line-per-entry compatibility report for CI logs or PR reviews.
 *
 * Values are JSON quoted so control characters or quotes inside user labels stay on one line.
 */
export function formatConsumerCompatibilityReport(report: ConsumerCompatibilityReport): string {
  const consumerLabel =
    report.consumerName === null
      ? JSON.stringify(report.consumerVersion)
      : `${JSON.stringify(report.consumerName)}@${JSON.stringify(report.consumerVersion)}`;
  const lines = [
    `sdk consumer compatibility: ${report.status} (offline=${String(report.offline)}, consumer=${consumerLabel}, minSdk=${JSON.stringify(report.minimumSdkVersion)}, archive=${JSON.stringify(report.archive.packageName)}@${JSON.stringify(report.archive.packageVersion)}, sha256=${report.archive.archiveSha256})`,
  ];

  if (!report.packageIdentityMatches) {
    lines.push(
      `  mismatch package: expected ${JSON.stringify(report.expectedPackageName)}, got ${JSON.stringify(report.archive.packageName)}`,
    );
  }
  if (!report.versionCompatible) {
    lines.push(
      `  mismatch version: archive ${JSON.stringify(report.archive.packageVersion)} < minimum ${JSON.stringify(report.minimumSdkVersion)}`,
    );
  }
  for (const entry of report.supportedExports) {
    const symbols =
      entry.matchedSymbols.length > 0 ? ` symbols=[${entry.matchedSymbols.join(", ")}]` : "";
    lines.push(
      `  supported export (${entry.requirement}): ${JSON.stringify(entry.subpath)} formats=[${entry.moduleFormats.join(", ")}]${symbols}`,
    );
  }
  for (const entry of report.missingRequiredExports) {
    lines.push(
      `  missing required export: ${JSON.stringify(entry.subpath)} (${entry.reason}) - ${JSON.stringify(entry.detail)}`,
    );
  }
  for (const entry of report.missingOptionalExports) {
    lines.push(
      `  missing optional export: ${JSON.stringify(entry.subpath)} (${entry.reason}) - ${JSON.stringify(entry.detail)}`,
    );
  }
  for (const capability of report.supportedOptionalCapabilities) {
    lines.push(`  supported optional capability: ${JSON.stringify(capability.id)}`);
  }
  for (const capability of report.missingOptionalCapabilities) {
    lines.push(
      `  missing optional capability: ${JSON.stringify(capability.id)} (${capability.reason}) - ${JSON.stringify(capability.detail)}`,
    );
  }
  return `${lines.join("\n")}\n`;
}
