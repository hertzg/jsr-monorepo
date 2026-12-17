/**
 * Runs every JSDoc `@example` code block as a program, so an example that
 * throws or no longer compiles fails the build.
 *
 * Usage: `bun _tools/doctest.ts [path ...]` - paths are files or directories,
 * default `packages`. A block fenced as `ts ignore` is skipped.
 *
 * Each block is written to `node_modules/.cache/doctest/` with its relative
 * imports rewritten to absolute paths, then run in its own process.
 */
import { mkdir, rm } from "node:fs/promises";
import { availableParallelism } from "node:os";
import { dirname, join, resolve } from "node:path";
import {
  type Example,
  extractExamples,
  listSourceFiles,
  rewriteRelativeImports,
} from "./examples.ts";
import { ROOT_DIR } from "./utils.ts";

interface Failure {
  example: Example;
  output: string;
}

async function runExample(
  example: Example,
  scriptFile: string,
): Promise<Failure | undefined> {
  const fromDir = dirname(resolve(example.sourceFile));
  await Bun.write(
    scriptFile,
    rewriteRelativeImports(
      example.code,
      (specifier) => resolve(fromDir, specifier),
    ),
  );
  const child = Bun.spawn([process.execPath, scriptFile], {
    stdout: "ignore",
    stderr: "pipe",
  });
  const [exitCode, output] = await Promise.all([
    child.exited,
    new Response(child.stderr).text(),
  ]);
  return exitCode === 0 ? undefined : { example, output };
}

async function main(paths: string[]): Promise<void> {
  // Always under the root, whatever the cwd: that is where an example's bare
  // imports resolve from.
  const cacheDir = join(ROOT_DIR, "node_modules/.cache/doctest");
  await rm(cacheDir, { recursive: true, force: true });
  await mkdir(cacheDir, { recursive: true });

  const examples: Example[] = [];
  for (const path of paths.length ? paths : ["packages"]) {
    for (const file of await listSourceFiles(path)) {
      examples.push(...extractExamples(file, await Bun.file(file).text()));
    }
  }

  const failures: Failure[] = [];
  let nextIndex = 0;
  const worker = async () => {
    while (nextIndex < examples.length) {
      const index = nextIndex++;
      const failure = await runExample(
        examples[index],
        join(cacheDir, `${index}.ts`),
      );
      if (failure) failures.push(failure);
    }
  };
  await Promise.all(
    Array.from({ length: availableParallelism() }, () => worker()),
  );

  for (const { example, output } of failures) {
    console.error(`\nFAIL ${example.sourceFile}:${example.sourceLine}`);
    console.error(output.trimEnd());
  }
  console.log(
    `\n${examples.length - failures.length} pass, ${failures.length} fail, ` +
      `${examples.length} examples`,
  );
  if (failures.length) process.exit(1);
}

await main(process.argv.slice(2));
