import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

type WebPage = {
  name: string;
  path: string;
  requiredText?: string;
};

export type ApiEndpoint = {
  name: string;
  method: string;
  path: string;
  headers?: Record<string, string>;
  body?: unknown;
  expectedStatus?: number;
  expectedStatuses?: number[];
  maxDurationMs?: number;
  expect?: {
    bodyContains?: string;
    headers?: Record<string, string>;
    json?: Record<string, unknown>;
  };
};

export type QualityConfig = {
  web: {
    enabled: boolean;
    baseURL: string;
    requiredText?: string;
    pages?: WebPage[];
    ignoreConsolePatterns?: string[];
    ignoreRequestPatterns?: string[];
    maxConsoleErrors?: number;
    maxFailedRequests?: number;
    maxHorizontalOverflowPx?: number;
    budgets?: {
      domContentLoadedMs?: number;
      loadCompleteMs?: number;
      resourceCount?: number;
    };
    securityHeaders?: {
      enabled: boolean;
      required: string[];
    };
  };
  api: {
    enabled: boolean;
    baseURL: string;
    defaultHeaders?: Record<string, string>;
    endpoints: ApiEndpoint[];
  };
};

export function readQualityConfig(): QualityConfig {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const configPath = path.resolve(__dirname, "..", "quality-test.config.json");
  if (!existsSync(configPath)) {
    throw new Error(`Missing quality-test.config.json at ${configPath}`);
  }
  const config = JSON.parse(readFileSync(configPath, "utf8")) as QualityConfig;
  config.api ??= {
    enabled: false,
    baseURL: config.web.baseURL,
    endpoints: [],
  };
  return config;
}

export function webPages(config: QualityConfig): WebPage[] {
  if (config.web.pages?.length) {
    return config.web.pages;
  }
  return [{ name: "home", path: "/", requiredText: config.web.requiredText }];
}

export function matchesPattern(value: string, patterns: string[] = []): boolean {
  return patterns.some((pattern) => {
    try {
      return new RegExp(pattern).test(value);
    } catch {
      return value.includes(pattern);
    }
  });
}

export function expandEnvironment<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map(expandEnvironment) as T;
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, nested]) => [key, expandEnvironment(nested)])
    ) as T;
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
  }) as T;
}

export function valueAtPath(value: unknown, dottedPath: string): unknown {
  return dottedPath.split(".").reduce<unknown>((current, segment) => {
    if (current === null || current === undefined || typeof current !== "object") {
      return undefined;
    }
    return (current as Record<string, unknown>)[segment];
  }, value);
}
