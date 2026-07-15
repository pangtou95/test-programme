import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const qualityRoot = path.resolve(__dirname, "..");
export const workspaceRoot = path.resolve(qualityRoot, "..");
export const configPath = path.join(qualityRoot, "quality-test.config.json");

export class ConfigValidationError extends Error {
  constructor(issues) {
    super(`Invalid quality-test.config.json:\n${issues.map((issue) => `- ${issue.path}: ${issue.message}`).join("\n")}`);
    this.name = "ConfigValidationError";
    this.issues = issues;
  }
}

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isHttpUrl(value) {
  try {
    return ["http:", "https:"].includes(new URL(value).protocol);
  } catch {
    return false;
  }
}

function pushType(issues, value, type, configPath) {
  if (typeof value !== type) {
    issues.push({ path: configPath, message: `must be a ${type}` });
    return false;
  }
  return true;
}

function positiveNumber(issues, value, configPath, { allowZero = false } = {}) {
  const minimum = allowZero ? 0 : Number.EPSILON;
  if (typeof value !== "number" || !Number.isFinite(value) || value < minimum) {
    issues.push({ path: configPath, message: `must be a finite number ${allowZero ? ">= 0" : "> 0"}` });
  }
}

function validateWeb(config, issues) {
  if (!isObject(config.web)) {
    issues.push({ path: "web", message: "must be an object" });
    return;
  }
  pushType(issues, config.web.enabled, "boolean", "web.enabled");
  if (config.web.enabled && !isHttpUrl(config.web.baseURL)) {
    issues.push({ path: "web.baseURL", message: "must be an absolute http(s) URL when web testing is enabled" });
  }
  if (config.web.pages !== undefined) {
    if (!Array.isArray(config.web.pages) || (config.web.enabled && config.web.pages.length === 0)) {
      issues.push({ path: "web.pages", message: "must be a non-empty array when web testing is enabled" });
    } else {
      config.web.pages.forEach((page, index) => {
        if (!isObject(page)) {
          issues.push({ path: `web.pages[${index}]`, message: "must be an object" });
          return;
        }
        if (typeof page.name !== "string" || !page.name.trim()) {
          issues.push({ path: `web.pages[${index}].name`, message: "must be a non-empty string" });
        }
        if (typeof page.path !== "string" || !page.path.trim()) {
          issues.push({ path: `web.pages[${index}].path`, message: "must be a non-empty string" });
        }
      });
    }
  }
  for (const key of ["maxConsoleErrors", "maxFailedRequests", "maxHorizontalOverflowPx"]) {
    if (config.web[key] !== undefined) {
      positiveNumber(issues, config.web[key], `web.${key}`, { allowZero: true });
    }
  }
  if (config.web.budgets !== undefined) {
    if (!isObject(config.web.budgets)) {
      issues.push({ path: "web.budgets", message: "must be an object" });
    } else {
      for (const [key, value] of Object.entries(config.web.budgets)) {
        positiveNumber(issues, value, `web.budgets.${key}`, { allowZero: key === "resourceCount" });
      }
    }
  }
}

function validateApi(config, issues) {
  if (!isObject(config.api)) {
    issues.push({ path: "api", message: "must be an object" });
    return;
  }
  pushType(issues, config.api.enabled, "boolean", "api.enabled");
  if (config.api.enabled && !isHttpUrl(config.api.baseURL)) {
    issues.push({ path: "api.baseURL", message: "must be an absolute http(s) URL when API testing is enabled" });
  }
  if (!Array.isArray(config.api.endpoints)) {
    issues.push({ path: "api.endpoints", message: "must be an array" });
    return;
  }
  if (config.api.enabled && config.api.endpoints.length === 0) {
    issues.push({ path: "api.endpoints", message: "must contain at least one endpoint when API testing is enabled" });
  }
  const methods = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);
  config.api.endpoints.forEach((endpoint, index) => {
    const prefix = `api.endpoints[${index}]`;
    if (!isObject(endpoint)) {
      issues.push({ path: prefix, message: "must be an object" });
      return;
    }
    if (typeof endpoint.name !== "string" || !endpoint.name.trim()) {
      issues.push({ path: `${prefix}.name`, message: "must be a non-empty string" });
    }
    if (!methods.has(String(endpoint.method || "").toUpperCase())) {
      issues.push({ path: `${prefix}.method`, message: `must be one of ${[...methods].join(", ")}` });
    }
    if (typeof endpoint.path !== "string" || !endpoint.path.trim()) {
      issues.push({ path: `${prefix}.path`, message: "must be a non-empty string" });
    }
    const statuses = endpoint.expectedStatuses || (endpoint.expectedStatus ? [endpoint.expectedStatus] : []);
    if (!Array.isArray(statuses) || (statuses.length === 0 && (endpoint.expectedStatuses !== undefined || endpoint.expectedStatus !== undefined)) || statuses.some((status) => !Number.isInteger(status) || status < 100 || status > 599)) {
      issues.push({ path: `${prefix}.expectedStatuses`, message: "must contain valid HTTP status codes" });
    }
    if (endpoint.maxDurationMs !== undefined) {
      positiveNumber(issues, endpoint.maxDurationMs, `${prefix}.maxDurationMs`);
    }
  });
}

function validateApp(config, issues) {
  if (!isObject(config.app)) {
    issues.push({ path: "app", message: "must be an object" });
    return;
  }
  pushType(issues, config.app.enabled, "boolean", "app.enabled");
  if (!Array.isArray(config.app.targets)) {
    issues.push({ path: "app.targets", message: "must be an array" });
    return;
  }
  if (config.app.enabled && config.app.targets.length === 0) {
    issues.push({ path: "app.targets", message: "must contain at least one target when app testing is enabled" });
  }
  config.app.targets.forEach((target, index) => {
    const prefix = `app.targets[${index}]`;
    if (!isObject(target)) {
      issues.push({ path: prefix, message: "must be an object" });
      return;
    }
    for (const key of ["name", "platform", "driver"]) {
      if (typeof target[key] !== "string" || !target[key].trim()) {
        issues.push({ path: `${prefix}.${key}`, message: "must be a non-empty string" });
      }
    }
    if (config.app.enabled && (typeof target.testCommand !== "string" || !target.testCommand.trim())) {
      issues.push({ path: `${prefix}.testCommand`, message: "must be set when app testing is enabled" });
    }
  });
}

function validateLoad(config, issues) {
  if (!isObject(config.load)) {
    issues.push({ path: "load", message: "must be an object" });
    return;
  }
  pushType(issues, config.load.enabled, "boolean", "load.enabled");
  if (config.load.enabled && !isHttpUrl(config.load.baseUrl)) {
    issues.push({ path: "load.baseUrl", message: "must be an absolute http(s) URL when load testing is enabled" });
  }
  if (!Array.isArray(config.load.endpoints)) {
    issues.push({ path: "load.endpoints", message: "must be an array" });
  } else {
    if (config.load.enabled && config.load.endpoints.length === 0) {
      issues.push({ path: "load.endpoints", message: "must contain at least one endpoint when load testing is enabled" });
    }
    config.load.endpoints.forEach((endpoint, index) => {
      const prefix = `load.endpoints[${index}]`;
      if (!isObject(endpoint)) {
        issues.push({ path: prefix, message: "must be an object" });
        return;
      }
      for (const key of ["name", "method", "path"]) {
        if (typeof endpoint[key] !== "string" || !endpoint[key].trim()) {
          issues.push({ path: `${prefix}.${key}`, message: "must be a non-empty string" });
        }
      }
      positiveNumber(issues, endpoint.weight, `${prefix}.weight`);
      if (endpoint.expectedStatuses !== undefined && (!Array.isArray(endpoint.expectedStatuses) || endpoint.expectedStatuses.length === 0 || endpoint.expectedStatuses.some((status) => !Number.isInteger(status) || status < 100 || status > 599))) {
        issues.push({ path: `${prefix}.expectedStatuses`, message: "must contain valid HTTP status codes" });
      }
    });
  }
  if (!isObject(config.load.profiles) || Object.keys(config.load.profiles).length === 0) {
    issues.push({ path: "load.profiles", message: "must contain at least one profile" });
    return;
  }
  for (const [name, profile] of Object.entries(config.load.profiles)) {
    const prefix = `load.profiles.${name}`;
    if (!isObject(profile)) {
      issues.push({ path: prefix, message: "must be an object" });
      continue;
    }
    for (const key of ["durationSeconds", "concurrency", "requestTimeoutMs"]) {
      positiveNumber(issues, profile[key], `${prefix}.${key}`);
    }
    positiveNumber(issues, profile.paceMs, `${prefix}.paceMs`, { allowZero: true });
    if (!isObject(profile.thresholds)) {
      issues.push({ path: `${prefix}.thresholds`, message: "must be an object" });
    } else {
      positiveNumber(issues, profile.thresholds.minRequests, `${prefix}.thresholds.minRequests`);
      if (profile.thresholds.minRps !== undefined) {
        positiveNumber(issues, profile.thresholds.minRps, `${prefix}.thresholds.minRps`, { allowZero: true });
      }
      for (const key of ["successRate", "maxErrorRate"]) {
        const value = profile.thresholds[key];
        if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1) {
          issues.push({ path: `${prefix}.thresholds.${key}`, message: "must be a number between 0 and 1" });
        }
      }
      for (const key of ["p95Ms", "p99Ms"]) {
        positiveNumber(issues, profile.thresholds[key], `${prefix}.thresholds.${key}`);
      }
    }
  }
}

export function validateConfig(config) {
  const issues = [];
  if (!isObject(config)) {
    return [{ path: "$", message: "must be a JSON object" }];
  }
  if (!isObject(config.project)) {
    issues.push({ path: "project", message: "must be an object" });
  } else {
    for (const key of ["name", "artifactsDir"]) {
      if (typeof config.project[key] !== "string" || !config.project[key].trim()) {
        issues.push({ path: `project.${key}`, message: "must be a non-empty string" });
      }
    }
  }
  validateWeb(config, issues);
  validateApi(config, issues);
  validateApp(config, issues);
  validateLoad(config, issues);
  return issues;
}

export function normalizeConfig(config) {
  if (!isObject(config)) return config;
  config.web ??= { enabled: false, baseURL: "http://127.0.0.1:3000" };
  config.web.pages ??= [{ name: "home", path: "/", requiredText: config.web.requiredText || "" }];
  config.api ??= {
    enabled: false,
    baseURL: config.web.baseURL || "http://127.0.0.1:3000",
    defaultHeaders: {},
    endpoints: [],
  };
  if (config.load) config.load.enabled ??= true;
  config.system ??= { failFast: false };
  return config;
}

export async function readConfig() {
  if (!existsSync(configPath)) {
    throw new Error(`Missing config: ${configPath}`);
  }
  let config;
  try {
    config = normalizeConfig(JSON.parse(await readFile(configPath, "utf8")));
  } catch (error) {
    throw new Error(`Cannot parse ${configPath}: ${error.message}`);
  }
  const issues = validateConfig(config);
  if (issues.length) {
    throw new ConfigValidationError(issues);
  }
  return config;
}

export function artifactsDir(config) {
  return path.resolve(workspaceRoot, config.project?.artifactsDir || "quality_test/artifacts");
}

export function expandEnvironment(value) {
  if (Array.isArray(value)) {
    return value.map(expandEnvironment);
  }
  if (isObject(value)) {
    return Object.fromEntries(Object.entries(value).map(([key, nested]) => [key, expandEnvironment(nested)]));
  }
  if (typeof value !== "string") {
    return value;
  }
  return value.replace(/\$\{([A-Z_][A-Z0-9_]*)(?::-([^}]*))?\}/g, (_, name, fallback) => {
    const resolved = process.env[name] ?? fallback;
    if (resolved === undefined) {
      throw new Error(`Missing environment variable ${name}`);
    }
    return resolved;
  });
}

export function isLocalUrl(value) {
  const hostname = new URL(value).hostname.toLowerCase();
  return hostname === "localhost" || hostname === "::1" || hostname === "0.0.0.0" || hostname.startsWith("127.");
}
