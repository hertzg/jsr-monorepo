/**
 * Compares two sets of `bun _tools/bench.ts --json` runs and generates a
 * markdown diff report.
 *
 * Usage: bun _tools/bench_diff.ts <base.jsonl> <pr.jsonl>
 *
 * Each file holds the output of many runs, taken in turns: base, PR, base, PR.
 * One run is one sample. A benchmark counts as changed only when its base and
 * PR runs are spread differently (two-sample Kolmogorov-Smirnov test) and the
 * typical change is also large enough. The spread inside one run is not used:
 * it says nothing about how much two runs of the same code differ.
 *
 * The test fits because run times come in groups, one per JIT tier that the
 * code can end up in. A slowdown moves every group, and the test sees that
 * even when the groups themselves are far apart.
 */
import type { BenchReport } from "./bench.ts";

/**
 * How often an unchanged benchmark may look changed: once in 5000 comparisons.
 * Fewer than 10 runs per side can never be that certain.
 */
const MAX_FALSE_ALARM_RATE = 1 / 5000;

/** Smaller changes are not reported, however consistent. */
const MIN_CHANGE = 0.05;

interface ParsedBenchmark {
  name: string;
  origin: string;
  /** One time per run, in nanoseconds per call. */
  times: number[];
}

/** Reads the output of many `bench.ts --json` runs, one report per line. */
export function parseBenchmarkRuns(
  content: string,
): Map<string, ParsedBenchmark> {
  // Not `JSONL.parse`: it returns what came before a bad line as if that
  // were everything.
  const { values, done, error } = Bun.JSONL.parseChunk(content);
  if (error) throw error;
  if (!done) throw new Error("Benchmark output stops in the middle of a line");

  const benchmarks = new Map<string, ParsedBenchmark>();
  for (const { benches } of values as BenchReport[]) {
    for (const { origin, name, time } of benches) {
      const key = `${origin}::${name}`;
      const benchmark = benchmarks.get(key) ?? { name, origin, times: [] };
      benchmark.times.push(time);
      benchmarks.set(key, benchmark);
    }
  }

  return benchmarks;
}

function median(values: number[]): number {
  return values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)];
}

/**
 * Pairs the runs of both sides by rank, fastest with fastest and so on, and
 * returns the pair with the middle ratio. Its ratio is the size of the change,
 * and its times are what the report shows, so a row always adds up.
 *
 * Comparing the medians instead would mostly measure luck: when about half the
 * runs got the slow JIT tier, the median lands in either group. The price: a PR
 * that only makes the slow tier more likely shows once over half the runs move.
 */
function typicalPair(
  baseTimes: number[],
  prTimes: number[],
): { baseTime: number; prTime: number } {
  const base = baseTimes.toSorted((a, b) => a - b);
  const pairs = prTimes.toSorted((a, b) => a - b).map((prTime, rank) => ({
    // The run at the same relative rank, in case one side has fewer runs.
    baseTime: base[Math.floor((rank + 0.5) * base.length / prTimes.length)],
    prTime,
  }));
  pairs.sort((a, b) => a.prTime / a.baseTime - b.prTime / b.baseTime);
  return pairs[Math.floor(pairs.length / 2)];
}

/** Share of the runs that took at most `time`, from 0 to 1. */
function shareWithin(times: number[], time: number): number {
  return times.filter((other) => other <= time).length / times.length;
}

/**
 * Kolmogorov-Smirnov statistic for one direction: the widest lead `fast` has
 * over `slow` in the share of runs that finish within some time. 1 when every
 * run of `fast` beats every run of `slow`.
 */
function widestLead(fast: number[], slow: number[]): number {
  return Math.max(
    ...fast.map((time) => shareWithin(fast, time) - shareWithin(slow, time)),
  );
}

function classifyChange(
  baseTimes: number[],
  prTimes: number[],
): "improved" | "regressed" | "unchanged" {
  // The lead that two sets of runs of the same code reach by chance.
  const chanceLead = Math.sqrt(
    -Math.log(MAX_FALSE_ALARM_RATE / 2) / 2 *
      (1 / baseTimes.length + 1 / prTimes.length),
  );
  const { baseTime, prTime } = typicalPair(baseTimes, prTimes);
  const ratio = prTime / baseTime;
  if (
    ratio > 1 + MIN_CHANGE && widestLead(baseTimes, prTimes) > chanceLead
  ) {
    return "regressed";
  }
  if (
    ratio < 1 - MIN_CHANGE && widestLead(prTimes, baseTimes) > chanceLead
  ) {
    return "improved";
  }

  return "unchanged";
}

function formatDuration(ns: number): string {
  if (ns < 1000) {
    return `${ns.toFixed(2)} ns`;
  } else if (ns < 1_000_000) {
    return `${(ns / 1000).toFixed(2)} µs`;
  } else if (ns < 1_000_000_000) {
    return `${(ns / 1_000_000).toFixed(2)} ms`;
  } else {
    return `${(ns / 1_000_000_000).toFixed(2)} s`;
  }
}

function formatChange(baseTime: number, prTime: number): string {
  const diff = ((prTime - baseTime) / baseTime) * 100;
  return diff > 0 ? `🔴 +${diff.toFixed(2)}%` : `🟢 ${diff.toFixed(2)}%`;
}

function formatSpeedChange(baseTime: number, prTime: number): string {
  const ratio = baseTime / prTime;
  if (ratio >= 1) {
    return `${ratio.toFixed(2)}x faster`;
  } else {
    return `${(1 / ratio).toFixed(2)}x slower`;
  }
}

/** Writes the markdown report that the workflow posts on the pull request. */
export function generateReport(
  baseBenchmarks: Map<string, ParsedBenchmark>,
  prBenchmarks: Map<string, ParsedBenchmark>,
): string {
  const lines: string[] = [];

  lines.push("## Benchmark Results\n");

  // Group benchmarks by origin file
  const groupedBase = new Map<string, ParsedBenchmark[]>();
  const groupedPr = new Map<string, ParsedBenchmark[]>();

  for (const [, bench] of baseBenchmarks) {
    const group = groupedBase.get(bench.origin) || [];
    group.push(bench);
    groupedBase.set(bench.origin, group);
  }

  for (const [, bench] of prBenchmarks) {
    const group = groupedPr.get(bench.origin) || [];
    group.push(bench);
    groupedPr.set(bench.origin, group);
  }

  // Get all unique origins
  const allOrigins = new Set([...groupedBase.keys(), ...groupedPr.keys()]);

  if (allOrigins.size === 0) {
    lines.push("No benchmarks found.\n");
    return lines.join("\n");
  }

  // Summary statistics
  let totalImproved = 0;
  let totalRegressed = 0;
  let totalUnchanged = 0;
  let totalNew = 0;
  let totalRemoved = 0;

  const significantResults: Array<{
    key: string;
    name: string;
    origin: string;
    baseTime?: number;
    prTime?: number;
    type: "improved" | "regressed" | "new" | "removed";
  }> = [];

  for (const origin of allOrigins) {
    const baseBenches = groupedBase.get(origin) || [];
    const prBenches = groupedPr.get(origin) || [];

    const baseByName = new Map(baseBenches.map((b) => [b.name, b]));
    const prByName = new Map(prBenches.map((b) => [b.name, b]));

    const allNames = new Set([...baseByName.keys(), ...prByName.keys()]);

    for (const name of allNames) {
      const base = baseByName.get(name);
      const pr = prByName.get(name);
      const key = `${origin}::${name}`;

      if (base && pr) {
        const type = classifyChange(base.times, pr.times);
        if (type === "unchanged") {
          totalUnchanged++;
          continue;
        }
        if (type === "regressed") totalRegressed++;
        if (type === "improved") totalImproved++;
        significantResults.push({
          key,
          name,
          origin,
          ...typicalPair(base.times, pr.times),
          type,
        });
      } else if (pr && !base) {
        significantResults.push({
          key,
          name,
          origin,
          prTime: median(pr.times),
          type: "new",
        });
        totalNew++;
      } else if (base && !pr) {
        significantResults.push({
          key,
          name,
          origin,
          baseTime: median(base.times),
          type: "removed",
        });
        totalRemoved++;
      }
    }
  }

  const hasSignificantChanges = significantResults.length > 0;

  if (!hasSignificantChanges) {
    lines.push(
      `No significant changes detected. ${totalUnchanged} benchmark(s) compared.\n`,
    );
    return lines.join("\n");
  }

  // Summary
  lines.push("| Category | Count |");
  lines.push("|----------|-------|");
  if (totalImproved > 0) {
    lines.push(`| 🟢 Improved | ${totalImproved} |`);
  }
  if (totalRegressed > 0) {
    lines.push(`| 🔴 Regressed | ${totalRegressed} |`);
  }
  if (totalNew > 0) lines.push(`| 🆕 New | ${totalNew} |`);
  if (totalRemoved > 0) lines.push(`| 🗑️ Removed | ${totalRemoved} |`);
  if (totalUnchanged > 0) {
    lines.push(`| ⚪ Unchanged | ${totalUnchanged} |`);
  }
  lines.push("");

  // Detailed results by origin (only significant changes)
  const originsWithChanges = [
    ...new Set(significantResults.map((r) => r.origin)),
  ].sort();

  for (const origin of originsWithChanges) {
    const originResults = significantResults.filter((r) => r.origin === origin);
    if (originResults.length === 0) continue;

    lines.push(`### \`${origin}\`\n`);

    lines.push("| Benchmark | Base | PR | Change |");
    lines.push("|-----------|------|-------|--------|");

    for (
      const result of originResults.sort((a, b) => a.name.localeCompare(b.name))
    ) {
      if (result.baseTime !== undefined && result.prTime !== undefined) {
        const change = formatChange(result.baseTime, result.prTime);
        const speed = formatSpeedChange(result.baseTime, result.prTime);
        lines.push(
          `| ${result.name} | ${formatDuration(result.baseTime)} | ${
            formatDuration(result.prTime)
          } | ${change} (${speed}) |`,
        );
      } else if (result.prTime !== undefined) {
        lines.push(
          `| ${result.name} | - | ${formatDuration(result.prTime)} | 🆕 New |`,
        );
      } else if (result.baseTime !== undefined) {
        lines.push(
          `| ${result.name} | ${
            formatDuration(result.baseTime)
          } | - | 🗑️ Removed |`,
        );
      }
    }

    lines.push("");
  }

  lines.push(
    "<sub>Benchmark comparison generated automatically. Results may vary between runs.</sub>",
  );

  return lines.join("\n");
}

async function main() {
  const args = process.argv.slice(2);

  if (args.length !== 2) {
    console.error("Usage: bench_diff.ts <base.jsonl> <pr.jsonl>");
    process.exit(1);
  }

  const [baseRuns, prRuns] = await Promise.all(
    args.map(async (file) => parseBenchmarkRuns(await Bun.file(file).text())),
  );
  console.log(generateReport(baseRuns, prRuns));
}

if (import.meta.main) await main();
