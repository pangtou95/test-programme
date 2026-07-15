import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cli = path.join(repositoryRoot, "bin", "quality-test.mjs");

function run(args, cwd) {
  return spawnSync(process.execPath, [cli, ...args], { cwd, encoding: "utf8" });
}

test("init creates a validated, runnable quality workspace", async () => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), "test-programme-"));
  await writeFile(path.join(cwd, "package.json"), '{"name":"fixture","scripts":{}}\n', "utf8");

  const initialized = run(["init", "--dir", "qa"], cwd);
  assert.equal(initialized.status, 0, initialized.stderr);
  const packageJson = JSON.parse(await readFile(path.join(cwd, "package.json"), "utf8"));
  assert.equal(packageJson.scripts["quality:validate"], "test-programme validate --root qa");
  assert.equal(packageJson.scripts["quality:api"], "test-programme api --root qa");

  const validated = run(["validate", "--root", "qa"], cwd);
  assert.equal(validated.status, 0, validated.stderr);
  assert.match(validated.stdout, /Configuration is valid/);

  const configPath = path.join(cwd, "qa", "quality-test.config.json");
  const config = JSON.parse(await readFile(configPath, "utf8"));
  config.web.enabled = false;
  config.api.enabled = false;
  config.app.enabled = false;
  config.load.enabled = false;
  await writeFile(configPath, `${JSON.stringify(config, null, 2)}\n`, "utf8");

  const system = run(["system", "--root", "qa"], cwd);
  assert.equal(system.status, 0, system.stderr);
  assert.match(system.stdout, /SKIP Web\/browser E2E gate/);
  const result = JSON.parse(await readFile(path.join(cwd, "qa", "artifacts", "quality-system-results.json"), "utf8"));
  assert.equal(result.status, "passed");
  assert.ok(result.results.every((step) => step.status === "skipped"));
});

test("validate rejects invalid configuration with a useful path", async () => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), "test-programme-invalid-"));
  assert.equal(run(["init"], cwd).status, 0);
  const configPath = path.join(cwd, "quality_test", "quality-test.config.json");
  const config = JSON.parse(await readFile(configPath, "utf8"));
  config.web.baseURL = "invalid";
  await writeFile(configPath, `${JSON.stringify(config, null, 2)}\n`, "utf8");

  const result = run(["validate"], cwd);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /web\.baseURL/);
});

test("load testing refuses remote targets without explicit authorization", async () => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), "test-programme-remote-"));
  assert.equal(run(["init"], cwd).status, 0);
  const configPath = path.join(cwd, "quality_test", "quality-test.config.json");
  const config = JSON.parse(await readFile(configPath, "utf8"));
  config.load.baseUrl = "https://staging.example.com";
  await writeFile(configPath, `${JSON.stringify(config, null, 2)}\n`, "utf8");

  const result = run(["load"], cwd);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Refusing to load test remote target/);
  assert.match(result.stderr, /--allow-remote/);
});
