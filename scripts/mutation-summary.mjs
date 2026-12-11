// Prints a Markdown table of mutant statuses per file from Stryker's JSON report.
// Usage: node scripts/mutation-summary.mjs [reports/mutation/mutation.json]
import { readFileSync } from "node:fs";

const path = process.argv[2] ?? "reports/mutation/mutation.json";
const report = JSON.parse(readFileSync(path, "utf8"));

const STATUSES = ["Killed", "Survived", "NoCoverage", "Timeout", "CompileError", "RuntimeError", "Ignored"];
const zero = () => Object.fromEntries(STATUSES.map((s) => [s, 0]));
const score = (c) => {
  const detected = c.Killed + c.Timeout;
  const valid = detected + c.Survived + c.NoCoverage;
  return valid === 0 ? "n/a" : `${((100 * detected) / valid).toFixed(1)}%`;
};

const total = zero();
const rows = [];
for (const [file, { mutants }] of Object.entries(report.files).sort(([a], [b]) => a.localeCompare(b))) {
  const counts = zero();
  for (const m of mutants) {
    counts[m.status] = (counts[m.status] ?? 0) + 1;
    total[m.status] = (total[m.status] ?? 0) + 1;
  }
  rows.push(`| ${file} | ${score(counts)} | ${counts.Killed} | ${counts.Survived} | ${counts.NoCoverage} | ${counts.Timeout} |`);
}

const lines = [
  `Mutation score: **${score(total)}** (high 80, low 60)`,
  "",
  "| File | Score | Killed | Survived | No coverage | Timeout |",
  "|---|---|---|---|---|---|",
  ...rows,
  `| **All** | **${score(total)}** | ${total.Killed} | ${total.Survived} | ${total.NoCoverage} | ${total.Timeout} |`,
];
process.stdout.write(lines.join("\n") + "\n");
