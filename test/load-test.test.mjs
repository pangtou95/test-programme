import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import { chooseEndpoint, parseArgs, percentile, runRequest, summarize } from "../templates/quality_test/scripts/load-test.mjs";

test("load arguments accept explicit safe overrides", () => {
  const parsed = parseArgs([
    "--profile=stress",
    "--base-url",
    "https://staging.example.com",
    "--concurrency=12",
    "--duration",
    "5",
    "--allow-remote",
  ]);
  assert.deepEqual(parsed, {
    profile: "stress",
    baseUrl: "https://staging.example.com",
    concurrency: 12,
    durationSeconds: 5,
    allowRemote: true,
  });
});

test("weighted endpoint selection is deterministic at weight boundaries", () => {
  const endpoints = [
    { name: "common", weight: 3 },
    { name: "rare", weight: 1 },
  ];
  assert.equal(chooseEndpoint(endpoints, () => 0.1).name, "common");
  assert.equal(chooseEndpoint(endpoints, () => 0.99).name, "rare");
});

test("load requests support JSON bodies, headers, environment values, and expected statuses", async (t) => {
  const previousToken = process.env.TEST_PROGRAMME_FIXTURE_TOKEN;
  delete process.env.TEST_PROGRAMME_FIXTURE_TOKEN;
  t.after(() => {
    if (previousToken === undefined) delete process.env.TEST_PROGRAMME_FIXTURE_TOKEN;
    else process.env.TEST_PROGRAMME_FIXTURE_TOKEN = previousToken;
  });
  let received = null;
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => {
      body += chunk;
    });
    request.on("end", () => {
      received = {
        method: request.method,
        header: request.headers["x-quality-token"],
        contentType: request.headers["content-type"],
        body: JSON.parse(body),
      };
      response.writeHead(201, { "content-type": "application/json" });
      response.end('{"created":true}');
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const address = server.address();

  const result = await runRequest(
    `http://127.0.0.1:${address.port}`,
    {
      name: "create",
      method: "POST",
      path: "/items",
      weight: 1,
      headers: { "x-quality-token": "${TEST_PROGRAMME_FIXTURE_TOKEN:-fixture-token}" },
      body: { name: "fixture" },
      expectedStatuses: [201],
    },
    1000
  );

  assert.equal(result.ok, true);
  assert.equal(result.status, 201);
  assert.deepEqual(received, {
    method: "POST",
    header: "fixture-token",
    contentType: "application/json",
    body: { name: "fixture" },
  });
});

test("percentiles and per-endpoint load summaries are calculated", () => {
  assert.equal(percentile([10, 20, 30, 40], 95), 40);
  const profile = {
    thresholds: {
      minRequests: 3,
      minRps: 1,
      successRate: 0.75,
      maxErrorRate: 0.25,
      p95Ms: 100,
      p99Ms: 120,
    },
  };
  const summary = summarize({
    profileName: "test",
    profile,
    baseUrl: "http://127.0.0.1:3000",
    durationMs: 1000,
    results: [
      { endpoint: "home", ok: true, status: 200, durationMs: 20, error: "" },
      { endpoint: "home", ok: true, status: 200, durationMs: 30, error: "" },
      { endpoint: "health", ok: true, status: 200, durationMs: 40, error: "" },
      { endpoint: "health", ok: false, status: 500, durationMs: 10, error: "HTTP 500" },
    ],
  });

  assert.equal(summary.status, "passed");
  assert.equal(summary.metrics.requestsPerSecond, 4);
  assert.equal(summary.endpointMetrics.health.successRate, 0.5);
  assert.equal(summary.metrics.statusCodes["500"], 1);
});
