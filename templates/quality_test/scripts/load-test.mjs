import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { artifactsDir, expandEnvironment, isLocalUrl, readConfig, workspaceRoot } from "./config.mjs";

export function parseArgs(argv) {
  const parsed = {
    profile: "smoke",
    baseUrl: process.env.LOAD_TEST_BASE_URL || "",
    concurrency: Number(process.env.LOAD_TEST_CONCURRENCY || 0),
    durationSeconds: Number(process.env.LOAD_TEST_DURATION || 0),
    allowRemote: process.env.LOAD_TEST_ALLOW_REMOTE === "1",
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--profile") {
      parsed.profile = argv[index + 1] || parsed.profile;
      index += 1;
    } else if (arg.startsWith("--profile=")) {
      parsed.profile = arg.slice("--profile=".length);
    } else if (arg === "--base-url") {
      parsed.baseUrl = argv[index + 1] || parsed.baseUrl;
      index += 1;
    } else if (arg.startsWith("--base-url=")) {
      parsed.baseUrl = arg.slice("--base-url=".length);
    } else if (arg === "--concurrency") {
      parsed.concurrency = Number(argv[index + 1] || 0);
      index += 1;
    } else if (arg.startsWith("--concurrency=")) {
      parsed.concurrency = Number(arg.slice("--concurrency=".length));
    } else if (arg === "--duration") {
      parsed.durationSeconds = Number(argv[index + 1] || 0);
      index += 1;
    } else if (arg.startsWith("--duration=")) {
      parsed.durationSeconds = Number(arg.slice("--duration=".length));
    } else if (arg === "--allow-remote") {
      parsed.allowRemote = true;
    }
  }
  return parsed;
}

export function percentile(values, percentileValue) {
  if (!values.length) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  const index = Math.min(sorted.length - 1, Math.ceil((percentileValue / 100) * sorted.length) - 1);
  return sorted[index];
}

export function chooseEndpoint(endpoints, random = Math.random) {
  const totalWeight = endpoints.reduce((sum, endpoint) => sum + endpoint.weight, 0);
  let cursor = random() * totalWeight;
  for (const endpoint of endpoints) {
    cursor -= endpoint.weight;
    if (cursor <= 0) return endpoint;
  }
  return endpoints[endpoints.length - 1];
}

async function waitForTarget(baseUrl, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(baseUrl, { signal: AbortSignal.timeout(1500) });
      if (response.status < 500) return;
      lastError = new Error(`HTTP ${response.status}`);
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Target did not become ready: ${baseUrl}. Last error: ${lastError?.message || "unknown"}`);
}

async function startServer(loadConfig, baseUrl, targetWasOverridden) {
  if (!loadConfig.startCommand || targetWasOverridden) {
    return null;
  }

  const child = spawn(loadConfig.startCommand, {
    cwd: workspaceRoot,
    shell: true,
    stdio: "inherit",
  });
  try {
    await waitForTarget(baseUrl);
    return child;
  } catch (error) {
    child.kill();
    throw error;
  }
}

function requestBody(endpoint, headers) {
  if (endpoint.body === undefined) return undefined;
  const body = expandEnvironment(endpoint.body);
  if (typeof body === "string" || body instanceof Uint8Array) return body;
  const hasContentType = Object.keys(headers).some((header) => header.toLowerCase() === "content-type");
  if (!hasContentType) headers["content-type"] = "application/json";
  return JSON.stringify(body);
}

export async function runRequest(baseUrl, endpoint, timeoutMs) {
  const startedAt = performance.now();
  const headers = expandEnvironment({ ...(endpoint.headers || {}) });
  const expectedStatuses = endpoint.expectedStatuses || (endpoint.expectedStatus ? [endpoint.expectedStatus] : null);
  try {
    const response = await fetch(new URL(endpoint.path, baseUrl), {
      method: endpoint.method,
      headers,
      body: requestBody(endpoint, headers),
      signal: AbortSignal.timeout(timeoutMs),
    });
    await response.arrayBuffer();
    const ok = expectedStatuses ? expectedStatuses.includes(response.status) : response.ok;
    return {
      endpoint: endpoint.name,
      ok,
      status: response.status,
      durationMs: performance.now() - startedAt,
      error: ok ? "" : `Unexpected HTTP ${response.status}`,
    };
  } catch (error) {
    return {
      endpoint: endpoint.name,
      ok: false,
      status: 0,
      durationMs: performance.now() - startedAt,
      error: error.message || "request failed",
    };
  }
}

async function runLoad({ baseUrl, endpoints, profile }) {
  const deadline = Date.now() + profile.durationSeconds * 1000;
  const results = [];
  async function worker() {
    while (Date.now() < deadline) {
      results.push(await runRequest(baseUrl, chooseEndpoint(endpoints), profile.requestTimeoutMs));
      if (profile.paceMs) {
        await new Promise((resolve) => setTimeout(resolve, profile.paceMs));
      }
    }
  }
  const startedAt = performance.now();
  await Promise.all(Array.from({ length: profile.concurrency }, () => worker()));
  return { durationMs: performance.now() - startedAt, results };
}

function metricsFor(results, durationMs) {
  const successful = results.filter((result) => result.ok);
  const durations = successful.map((result) => result.durationMs);
  const statusCodes = {};
  for (const result of results) {
    const key = String(result.status || "network-error");
    statusCodes[key] = (statusCodes[key] || 0) + 1;
  }
  return {
    totalRequests: results.length,
    successfulRequests: successful.length,
    failedRequests: results.length - successful.length,
    successRate: results.length ? successful.length / results.length : 0,
    errorRate: results.length ? (results.length - successful.length) / results.length : 1,
    requestsPerSecond: durationMs > 0 ? results.length / (durationMs / 1000) : 0,
    avgMs: durations.length ? durations.reduce((sum, value) => sum + value, 0) / durations.length : 0,
    p95Ms: percentile(durations, 95),
    p99Ms: percentile(durations, 99),
    statusCodes,
  };
}

export function summarize({ profileName, profile, baseUrl, durationMs, results }) {
  const metrics = {
    profile: profileName,
    baseUrl,
    ...metricsFor(results, durationMs),
  };
  const endpointMetrics = Object.fromEntries(
    [...new Set(results.map((result) => result.endpoint))].map((name) => [
      name,
      metricsFor(results.filter((result) => result.endpoint === name), durationMs),
    ])
  );
  const thresholds = [
    { name: "minRequests", actual: metrics.totalRequests, expected: profile.thresholds.minRequests, passed: metrics.totalRequests >= profile.thresholds.minRequests },
    ...(profile.thresholds.minRps === undefined
      ? []
      : [{ name: "minRps", actual: metrics.requestsPerSecond, expected: profile.thresholds.minRps, passed: metrics.requestsPerSecond >= profile.thresholds.minRps }]),
    { name: "successRate", actual: metrics.successRate, expected: profile.thresholds.successRate, passed: metrics.successRate >= profile.thresholds.successRate },
    { name: "maxErrorRate", actual: metrics.errorRate, expected: profile.thresholds.maxErrorRate, passed: metrics.errorRate <= profile.thresholds.maxErrorRate },
    { name: "p95Ms", actual: metrics.p95Ms, expected: profile.thresholds.p95Ms, passed: metrics.p95Ms <= profile.thresholds.p95Ms },
    { name: "p99Ms", actual: metrics.p99Ms, expected: profile.thresholds.p99Ms, passed: metrics.p99Ms <= profile.thresholds.p99Ms },
  ];
  return {
    generatedAt: new Date().toISOString(),
    status: thresholds.every((threshold) => threshold.passed) ? "passed" : "failed",
    metrics,
    endpointMetrics,
    thresholds,
  };
}

async function writeSummary(config, summary) {
  const dir = artifactsDir(config);
  const slug = summary.metrics.profile.replace(/[^a-z0-9_-]/gi, "-").toLowerCase();
  const endpointRows = Object.entries(summary.endpointMetrics).map(
    ([name, metrics]) => `| ${name} | ${metrics.totalRequests} | ${(metrics.successRate * 100).toFixed(2)}% | ${metrics.requestsPerSecond.toFixed(2)} | ${metrics.p95Ms.toFixed(1)} | ${metrics.p99Ms.toFixed(1)} |`
  );
  const lines = [
    "# Load Test Summary",
    "",
    `- Generated: ${summary.generatedAt}`,
    `- Status: ${summary.status}`,
    `- Profile: ${summary.metrics.profile}`,
    `- Target: ${summary.metrics.baseUrl}`,
    `- Total requests: ${summary.metrics.totalRequests}`,
    `- Success rate: ${(summary.metrics.successRate * 100).toFixed(2)}%`,
    `- Error rate: ${(summary.metrics.errorRate * 100).toFixed(2)}%`,
    `- RPS: ${summary.metrics.requestsPerSecond.toFixed(2)}`,
    `- Avg: ${summary.metrics.avgMs.toFixed(1)}ms`,
    `- P95: ${summary.metrics.p95Ms.toFixed(1)}ms`,
    `- P99: ${summary.metrics.p99Ms.toFixed(1)}ms`,
    "",
    "## Per-endpoint metrics",
    "",
    "| Endpoint | Requests | Success | RPS | P95 ms | P99 ms |",
    "| --- | ---: | ---: | ---: | ---: | ---: |",
    ...endpointRows,
    "",
    "## Thresholds",
    "",
    ...summary.thresholds.map((threshold) => `- ${threshold.passed ? "PASS" : "FAIL"} ${threshold.name}: actual=${Number(threshold.actual).toFixed(3)}, expected=${threshold.expected}`),
  ];

  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "load-summary.md"), `${lines.join("\n")}\n`, "utf8");
  await writeFile(path.join(dir, "load-results.json"), `${JSON.stringify(summary, null, 2)}\n`, "utf8");
  await writeFile(path.join(dir, `load-summary-${slug}.md`), `${lines.join("\n")}\n`, "utf8");
  await writeFile(path.join(dir, `load-results-${slug}.json`), `${JSON.stringify(summary, null, 2)}\n`, "utf8");
  console.log(lines.join("\n"));
}

async function main() {
  const config = await readConfig();
  if (!config.load.enabled) {
    console.log("[quality-test] Load testing is disabled.");
    return 0;
  }

  const args = parseArgs(process.argv.slice(2));
  const profile = config.load.profiles[args.profile];
  if (!profile) {
    throw new Error(`Unknown load profile "${args.profile}"`);
  }
  if (args.concurrency < 0 || args.durationSeconds < 0) {
    throw new Error("Concurrency and duration overrides must be positive numbers.");
  }

  const effectiveProfile = {
    ...profile,
    concurrency: args.concurrency || profile.concurrency,
    durationSeconds: args.durationSeconds || profile.durationSeconds,
  };
  const baseUrl = args.baseUrl || config.load.baseUrl;
  if (!isLocalUrl(baseUrl) && !args.allowRemote) {
    throw new Error(`Refusing to load test remote target ${baseUrl}. Re-run with --allow-remote or LOAD_TEST_ALLOW_REMOTE=1 only when you have authorization.`);
  }

  let server = null;
  try {
    server = await startServer(config.load, baseUrl, Boolean(args.baseUrl));
    await waitForTarget(baseUrl);
    const run = await runLoad({ baseUrl, endpoints: config.load.endpoints, profile: effectiveProfile });
    const summary = summarize({ profileName: args.profile, profile: effectiveProfile, baseUrl, ...run });
    await writeSummary(config, summary);
    return summary.status === "passed" ? 0 : 1;
  } finally {
    server?.kill();
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    process.exitCode = await main();
  } catch (error) {
    console.error(`[quality-test] ${error.message}`);
    process.exitCode = 1;
  }
}
