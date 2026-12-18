import { assertEquals, assertStringIncludes, assertThrows } from "@std/assert";
import { describe, it } from "node:test";
import { generateReport, parseBenchmarkRuns } from "./bench_diff.ts";

/** Output of one `bench.ts --json` run per time. */
function formatRuns(times: number[], name = "aesDecrypt"): string {
  return times
    .map((time) =>
      JSON.stringify({ benches: [{ origin: "aes.bench.ts", name, time }] })
    )
    .join("\n");
}

function reportRuns(base: string, pr: string): string {
  return generateReport(parseBenchmarkRuns(base), parseBenchmarkRuns(pr));
}

describe("generateReport", () => {
  it("reports no change when chance gave the PR more slow runs", () => {
    const fast = [1000, 1010, 1020, 1030, 1040, 1050];
    const slow = [5000, 5010, 5020, 5030, 5040, 5050];
    const base = [...fast, ...fast, ...fast, ...slow];
    const pr = [...fast, ...slow, ...slow, ...slow];

    assertStringIncludes(
      reportRuns(formatRuns(base), formatRuns(pr)),
      "No significant changes detected. 1 benchmark(s) compared.",
    );
  });

  it("reports no change when every run takes the same time", () => {
    const times = Array.from({ length: 30 }, () => 0.5);

    assertStringIncludes(
      reportRuns(formatRuns(times), formatRuns(times)),
      "No significant changes detected.",
    );
  });

  it("reports a 10% slowdown that all runs agree on", () => {
    const base = Array.from({ length: 30 }, (_, run) => 1000 + run);
    const pr = Array.from({ length: 30 }, (_, run) => 1100 + run);

    assertStringIncludes(
      reportRuns(formatRuns(base), formatRuns(pr)),
      "| aesDecrypt | 1.01 µs | 1.11 µs | 🔴 +9.86% (1.10x slower) |",
    );
  });

  it("reports a slowdown that is small next to the gap between JIT tiers", () => {
    const base = Array.from(
      { length: 60 },
      (_, run) => (run % 2 ? 5000 : 1000) + run,
    );
    const pr = base.map((time) => time * 1.2);

    assertStringIncludes(
      reportRuns(formatRuns(base), formatRuns(pr)),
      "| 🔴 Regressed | 1 |",
    );
  });

  it("prints the real size when luck gave the PR more slow runs", () => {
    const base = [...Array(52).fill(1000), ...Array(48).fill(5000)];
    const pr = [...Array(48).fill(1100), ...Array(52).fill(5500)];

    assertStringIncludes(
      reportRuns(formatRuns(base), formatRuns(pr)),
      "| aesDecrypt | 5.00 µs | 5.50 µs | 🔴 +10.00% (1.10x slower) |",
    );
  });

  it("reports a slowdown when luck gave the PR more fast runs", () => {
    const base = [...Array(48).fill(1000), ...Array(52).fill(5000)];
    const pr = [...Array(52).fill(1500), ...Array(48).fill(7500)];

    assertStringIncludes(
      reportRuns(formatRuns(base), formatRuns(pr)),
      "🔴 +50.00% (1.50x slower)",
    );
  });

  it("reports a speedup", () => {
    const base = Array.from({ length: 30 }, (_, run) => 2000 + run);
    const pr = Array.from({ length: 30 }, (_, run) => 1000 + run);

    assertStringIncludes(
      reportRuns(formatRuns(base), formatRuns(pr)),
      "| aesDecrypt | 2.02 µs | 1.01 µs | 🟢 -49.63% (1.99x faster) |",
    );
  });

  it("reports a slowdown even when one base run was extremely slow", () => {
    const base = Array.from({ length: 30 }, (_, run) => 1000 + run);
    const pr = Array.from({ length: 30 }, (_, run) => 1200 + run);
    base[0] = 1_000_000;

    assertStringIncludes(
      reportRuns(formatRuns(base), formatRuns(pr)),
      "| 🔴 Regressed | 1 |",
    );
  });

  it("ignores a consistent slowdown below 5%", () => {
    const base = Array.from({ length: 30 }, (_, run) => 1000 + run);
    const pr = Array.from({ length: 30 }, (_, run) => 1040 + run);

    assertStringIncludes(
      reportRuns(formatRuns(base), formatRuns(pr)),
      "No significant changes detected.",
    );
  });

  it("lists a benchmark that only one side has", () => {
    const report = reportRuns(
      formatRuns([1000], "deleted case"),
      formatRuns([2000], "added case"),
    );

    assertStringIncludes(report, "| deleted case | 1.00 µs | - | 🗑️ Removed |");
    assertStringIncludes(report, "| added case | - | 2.00 µs | 🆕 New |");
  });
});

describe("parseBenchmarkRuns", () => {
  it("collects one time per run", () => {
    const [benchmark] = parseBenchmarkRuns(formatRuns([1000, 3000, 2000]))
      .values();

    assertEquals(benchmark.times, [1000, 3000, 2000]);
  });

  it("throws on a line that is not JSON", () => {
    assertThrows(
      () => parseBenchmarkRuns(`${formatRuns([1000])}\nnot json\n`),
      SyntaxError,
    );
  });

  it("throws when the last run is cut off", () => {
    assertThrows(
      () => parseBenchmarkRuns(`${formatRuns([1000])}\n{"benches":[`),
      Error,
      "stops in the middle of a line",
    );
  });
});
