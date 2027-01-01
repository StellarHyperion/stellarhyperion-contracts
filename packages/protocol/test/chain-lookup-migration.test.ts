/**
 * Compile-checked examples for docs/SDK_CHAIN_LOOKUP_MIGRATION.md.
 *
 * The TypeScript blocks are read from the guide itself. Each block is type-checked with tsc and
 * executed against the real package exports, so the guide and its checked examples cannot drift
 * apart.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createContext, Script } from "node:vm";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import * as protocol from "../src/index.js";

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const guidePath = resolve(packageRoot, "..", "..", "docs", "SDK_CHAIN_LOOKUP_MIGRATION.md");
const tscBin = join(packageRoot, "node_modules", "typescript7", "bin", "tsc");

function extractTypescriptBlocks(markdown: string): string[] {
  const blocks: string[] = [];
  const pattern = /```ts\r?\n([\s\S]*?)```/g;
  for (const match of markdown.matchAll(pattern)) {
    const source = match[1];
    if (source !== undefined && source.trim().length > 0) blocks.push(source);
  }
  return blocks;
}

function guideExamples(): string[] {
  const blocks = extractTypescriptBlocks(readFileSync(guidePath, "utf8"));
  expect(blocks.length).toBeGreaterThan(0);
  for (const block of blocks) {
    expect(block).toContain('from "@hyperion/protocol"');
  }
  return blocks;
}

describe("environment-aware chain lookup migration guide", () => {
  it("typechecks every TypeScript example extracted from the guide", () => {
    const blocks = guideExamples();
    const tempRoot = mkdtempSync(join(tmpdir(), "hyperion-chain-guide-tsc-"));
    try {
      writeFileSync(
        join(tempRoot, "package.json"),
        `${JSON.stringify({ name: "chain-guide-fixture", private: true, type: "module" })}\n`,
      );

      const include: string[] = [];
      blocks.forEach((source, index) => {
        const filename = `example-${String(index)}.ts`;
        writeFileSync(join(tempRoot, filename), source);
        include.push(filename);
      });

      writeFileSync(
        join(tempRoot, "tsconfig.json"),
        `${JSON.stringify({
          compilerOptions: {
            target: "ES2023",
            lib: ["ES2023"],
            module: "NodeNext",
            moduleResolution: "NodeNext",
            strict: true,
            noUncheckedIndexedAccess: true,
            noImplicitOverride: true,
            noFallthroughCasesInSwitch: true,
            exactOptionalPropertyTypes: true,
            isolatedModules: true,
            verbatimModuleSyntax: true,
            forceConsistentCasingInFileNames: true,
            skipLibCheck: true,
            noEmit: true,
            types: ["node"],
            typeRoots: [join(packageRoot, "node_modules", "@types")],
            paths: {
              "@hyperion/protocol": [resolve(packageRoot, "src", "index.ts")],
            },
          },
          include,
        })}\n`,
      );

      try {
        execFileSync(process.execPath, [tscBin, "-p", "tsconfig.json"], {
          cwd: tempRoot,
          encoding: "utf8",
        });
      } catch (error) {
        const output =
          error !== null && typeof error === "object" && "stdout" in error
            ? String(error.stdout)
            : String(error);
        throw new Error(`tsc rejected the guide examples:\n${output}`);
      }
    } finally {
      rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  it("runs every TypeScript example extracted from the guide", () => {
    const blocks = guideExamples();
    for (const [index, source] of blocks.entries()) {
      const transpiled = ts.transpileModule(source, {
        compilerOptions: {
          target: ts.ScriptTarget.ES2023,
          module: ts.ModuleKind.CommonJS,
          isolatedModules: true,
        },
        reportDiagnostics: true,
        fileName: `example-${String(index)}.ts`,
      });
      const diagnostics = transpiled.diagnostics ?? [];
      expect(diagnostics.map((diagnostic) => diagnostic.messageText)).toEqual([]);

      const context = createContext({
        exports: {},
        module: { exports: {} },
        require: (specifier: string): unknown => {
          if (specifier === "@hyperion/protocol") return protocol;
          throw new Error(`unexpected import in guide example: ${specifier}`);
        },
        console: {
          log: console.log,
          warn: (): undefined => undefined,
          error: console.error,
        },
      });
      const script = new Script(transpiled.outputText, {
        filename: `example-${String(index)}.ts`,
      });
      script.runInContext(context, { timeout: 5_000 });
    }
  });
});
