import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { normalizeConfig, validateConfig } from "../templates/quality_test/scripts/config.mjs";

const templateUrl = new URL("../templates/quality_test/quality-test.config.json", import.meta.url);

test("the distributed configuration template is valid", async () => {
  const config = JSON.parse(await readFile(templateUrl, "utf8"));
  assert.deepEqual(validateConfig(config), []);
});

test("configuration validation returns actionable property paths", async () => {
  const config = JSON.parse(await readFile(templateUrl, "utf8"));
  config.web.baseURL = "not-a-url";
  config.api.enabled = true;
  config.api.endpoints = [];
  config.app.enabled = true;
  config.app.targets[0].testCommand = "";
  config.load.profiles.smoke.thresholds.successRate = 2;

  const paths = validateConfig(config).map((issue) => issue.path);
  assert.ok(paths.includes("web.baseURL"));
  assert.ok(paths.includes("api.endpoints"));
  assert.ok(paths.includes("app.targets[0].testCommand"));
  assert.ok(paths.includes("load.profiles.smoke.thresholds.successRate"));
});

test("0.1 configurations receive backward-compatible defaults", () => {
  const legacy = {
    project: { name: "legacy", artifactsDir: "quality_test/artifacts" },
    web: { enabled: false, baseURL: "http://127.0.0.1:3000" },
    app: { enabled: false, targets: [] },
    load: {
      baseUrl: "http://127.0.0.1:3000",
      endpoints: [{ name: "home", method: "GET", path: "/", weight: 1 }],
      profiles: {
        smoke: {
          durationSeconds: 1,
          concurrency: 1,
          paceMs: 0,
          requestTimeoutMs: 1000,
          thresholds: {
            minRequests: 1,
            successRate: 1,
            p95Ms: 1000,
            p99Ms: 1000,
            maxErrorRate: 0,
          },
        },
      },
    },
  };

  normalizeConfig(legacy);
  assert.equal(legacy.api.enabled, false);
  assert.equal(legacy.load.enabled, true);
  assert.equal(legacy.web.pages[0].path, "/");
  assert.deepEqual(validateConfig(legacy), []);
});

test("the JSON schema itself remains parseable", async () => {
  const schemaUrl = new URL("../templates/quality_test/quality-test.schema.json", import.meta.url);
  const schema = JSON.parse(await readFile(schemaUrl, "utf8"));
  assert.equal(schema.$schema, "https://json-schema.org/draft/2020-12/schema");
});
