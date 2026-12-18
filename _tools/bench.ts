/**
 * Runs benchmark files with mitata.
 *
 * Usage: `bun _tools/bench.ts [--json] [path ...]` - paths are files or
 * directories, default `packages`.
 *
 * A benchmark file registers its cases with `bench()` from `mitata` and does
 * not call `run()` itself: this script imports one file at a time and runs
 * what it registered, which is how every result gets tagged with its file.
 *
 * `_bench/` directories hold comparisons against third-party packages. A
 * directory scan skips them, because `_tools/bench_diff.ts` compares base
 * against head and the comparison library numbers are the same on both sides.
 * Name one explicitly to run it:
 * `bun _tools/bench.ts packages/@hertzg/ip/_bench`.
 *
 * `--json` prints one `BenchReport` per file, one per line. It is a single
 * quick sample, meant to be run many times and fed to `bench_diff.ts`. Every
 * file gets its own process, because code that an earlier file made hot
 * changes how fast a later file runs.
 *
 * `--json` takes only plain `bench(name, fn)`, without chained calls such as
 * `.baseline()`. It does not see a slowdown that hits fewer than about 1 in 64
 * calls: a sample is 64 calls and only a fast sample is kept, so the samples
 * without a slow call win.
 */
import { $, Glob, plugin } from "bun";
import * as mitata from "mitata";
import { stat } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { ROOT_DIR } from "./utils.ts";

/**
 * Time given to one case with `--json`. How fast JavaScriptCore makes a
 * function is partly luck, and the luck holds for the whole process: the same
 * AES code can run 5x slower in one process than in the next. Many short
 * processes average that out, one long process cannot.
 */
const CASE_TIME_MS = 20;

/** Calls per timed sample with `--json`. mitata's 4096 do not fit the time. */
const CALLS_PER_SAMPLE = 64;

/** One benchmark case, measured in one process. */
export interface BenchResult {
  /** Benchmark file, relative to the working directory. */
  origin: string;
  name: string;
  /**
   * One of the fastest samples, in nanoseconds per call. Above 12 samples
   * mitata drops the two fastest, so it is the third fastest.
   */
  time: number;
}

export interface BenchReport {
  benches: BenchResult[];
}

async function listBenchFiles(path: string): Promise<string[]> {
  if ((await stat(path)).isFile()) return [path];
  const files: string[] = [];
  for await (const file of new Glob("**/*{.,_}bench.ts").scan(path)) {
    if (/(^|\/)(node_modules|dist|_bench)\//.test(file)) continue;
    files.push(join(path, file));
  }
  return files.sort();
}

async function importBenchFile(file: string): Promise<void> {
  await import(pathToFileURL(resolve(file)).href);
}

/**
 * Measures one file with mitata's `measure()`. `run()` has no setting for the
 * time per case and needs about 40 s for what this does in 1 s. `measure()`
 * takes the function itself, so `bench()` is replaced to collect it.
 */
async function measureBenchFile(file: string): Promise<BenchReport> {
  const cases: { name: string; fn: () => unknown }[] = [];
  const bench = (name: string, fn: () => unknown) => {
    cases.push({ name, fn });
  };
  plugin({
    name: "collect-benchmarks",
    setup(build) {
      build.module("mitata", () => ({
        loader: "object",
        exports: { ...mitata, bench },
      }));
    },
  });
  await importBenchFile(file);

  const origin = relative(process.cwd(), resolve(file));
  const benches: BenchResult[] = [];
  for (const { name, fn } of cases) {
    const { min } = await mitata.measure(fn, {
      min_cpu_time: CASE_TIME_MS * 1e6,
      batch_samples: CALLS_PER_SAMPLE,
      // Without these, mitata times single calls when the first ones are slow,
      // which differs from process to process. A fast single call would hide
      // any slowdown that does not hit every call, not just the rare ones.
      batch_threshold: Infinity,
      warmup_threshold: Infinity,
    });
    benches.push({ origin, name, time: min });
  }
  return { benches };
}

async function main(args: string[]): Promise<void> {
  const isJson = args.includes("--json");
  const paths = args.filter((arg) => arg !== "--json");

  const files: string[] = [];
  for (const path of paths.length ? paths : [join(ROOT_DIR, "packages")]) {
    files.push(...await listBenchFiles(path));
  }

  if (!isJson) {
    for (const file of files) {
      console.log(`\n${relative(ROOT_DIR, resolve(file))}`);
      await importBenchFile(file);
      await mitata.run({ throw: true });
    }
    return;
  }

  if (files.length === 1) {
    console.log(JSON.stringify(await measureBenchFile(files[0])));
    return;
  }

  for (const file of files) {
    await $`${process.execPath} ${import.meta.path} --json ${file}`;
  }
}

await main(process.argv.slice(2));
