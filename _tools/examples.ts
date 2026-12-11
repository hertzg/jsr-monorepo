/**
 * Finds the runnable JSDoc `@example` blocks in the packages' sources.
 * Shared by `doctest.ts` (runs them on the workspace source) and
 * `verify_npm.ts` (runs them on the built, installed package).
 */
import { Glob } from "bun";
import { stat } from "node:fs/promises";
import { join } from "node:path";

export interface Example {
  sourceFile: string;
  sourceLine: number;
  code: string;
}

const RUNNABLE_LANGUAGES = ["ts", "typescript", "js", "javascript"];

function isDocumentedSource(file: string): boolean {
  return !/(\.test\.ts|_test\.ts|\.bench\.ts|\.d\.ts)$/.test(file) &&
    !/(^|\/)(node_modules|dist|adr|_bench)\//.test(file);
}

export async function listSourceFiles(path: string): Promise<string[]> {
  if ((await stat(path)).isFile()) return [path];
  const files: string[] = [];
  for await (const file of new Glob("**/*.ts").scan(path)) {
    if (isDocumentedSource(file)) files.push(join(path, file));
  }
  return files.sort();
}

function countLinesBefore(text: string, index: number): number {
  return text.slice(0, index).split("\n").length;
}

/** A block fenced as `ts ignore` is skipped. */
export function extractExamples(
  sourceFile: string,
  source: string,
): Example[] {
  const examples: Example[] = [];
  for (const comment of source.matchAll(/\/\*\*[\s\S]*?\*\//g)) {
    const body = comment[0]
      .split("\n")
      .map((line) => line.replace(/^\s*\*\s?/, ""))
      .join("\n");
    const fence = /^(`{3,})(\w*)([^\n]*)\n([\s\S]*?)^\1\s*$/gm;
    for (const block of body.matchAll(fence)) {
      const [, , language, attributes, code] = block;
      if (!RUNNABLE_LANGUAGES.includes(language)) continue;
      if (/\bignore\b/.test(attributes)) continue;
      examples.push({
        sourceFile,
        sourceLine: countLinesBefore(source, comment.index) +
          countLinesBefore(body, block.index),
        code,
      });
    }
  }
  return examples;
}

/** Replaces the specifier of every relative import in `code` with `rewrite(specifier)`. */
export function rewriteRelativeImports(
  code: string,
  rewrite: (specifier: string) => string,
): string {
  return code.replace(
    /(\bfrom\s+|\bimport\s*\(?\s*)"(\.{1,2}\/[^"]+)"/g,
    (_match, keyword: string, specifier: string) =>
      `${keyword}"${rewrite(specifier)}"`,
  );
}
