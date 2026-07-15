import { spawnSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { artifactsDir, qualityRoot, readConfig, workspaceRoot } from "./config.mjs";

const config = await readConfig();
const failFast = process.argv.includes("--fail-fast") || config.system?.failFast === true;
const steps = [
  {
    name: "Web/browser E2E gate",
    enabled: config.web.enabled,
    args: ["quality-gate.mjs", "--suite", "web"],
    summary: "quality-summary-web.md",
  },
  {
    name: "API contract gate",
    enabled: config.api.enabled,
    args: ["quality-gate.mjs", "--suite", "api"],
    summary: "quality-summary-api.md",
  },
  {
    name: "App adapter gate",
    enabled: config.app.enabled,
    args: ["app-test.mjs"],
    summary: "app-summary.md",
  },
  {
    name: "HTTP smoke load gate",
    enabled: config.load.enabled,
    args: ["load-test.mjs", "--profile", "smoke"],
    summary: "load-summary-smoke.md",
  },
];

const results = [];
let stopped = false;
for (const step of steps) {
  if (!step.enabled || stopped) {
    results.push({
      ...step,
      status: "skipped",
      exitCode: null,
      durationSeconds: 0,
      reason: stopped ? "fail-fast" : "disabled in configuration",
    });
    continue;
  }

  const startedAt = Date.now();
  const result = spawnSync("node", [path.join(qualityRoot, "scripts", ...step.args)], {
    cwd: workspaceRoot,
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  const exitCode = result.status ?? 1;
  results.push({
    ...step,
    status: exitCode === 0 ? "passed" : "failed",
    exitCode,
    durationSeconds: (Date.now() - startedAt) / 1000,
  });
  if (failFast && exitCode !== 0) {
    stopped = true;
  }
}

const status = results.some((result) => result.status === "failed") ? "failed" : "passed";
const generatedAt = new Date().toISOString();
const lines = [
  "# Quality System Summary",
  "",
  `- Generated: ${generatedAt}`,
  `- Status: ${status}`,
  `- Fail fast: ${failFast ? "enabled" : "disabled"}`,
  "",
  "## Steps",
  "",
  ...results.map((result) => {
    if (result.status === "skipped") {
      return `- SKIP ${result.name}: ${result.reason}`;
    }
    return `- ${result.status === "passed" ? "PASS" : "FAIL"} ${result.name}: exit=${result.exitCode}, duration=${result.durationSeconds.toFixed(1)}s`;
  }),
  "",
  "## Linked Summaries",
  "",
  ...results
    .filter((result) => result.status !== "skipped")
    .map((result) => `- \`${config.project.artifactsDir}/${result.summary}\``),
];

const dir = artifactsDir(config);
const machineSummary = { generatedAt, status, failFast, results };
await mkdir(dir, { recursive: true });
await writeFile(path.join(dir, "quality-system-summary.md"), `${lines.join("\n")}\n`, "utf8");
await writeFile(path.join(dir, "quality-system-results.json"), `${JSON.stringify(machineSummary, null, 2)}\n`, "utf8");
console.log(await readFile(path.join(dir, "quality-system-summary.md"), "utf8"));
process.exit(status === "passed" ? 0 : 1);
