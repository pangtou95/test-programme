import { expect, test } from "@playwright/test";
import { expandEnvironment, readQualityConfig, valueAtPath } from "../config";

const config = readQualityConfig();

test.describe("API Contracts", () => {
  for (const endpoint of config.api.endpoints || []) {
    test(`@api ${endpoint.method} ${endpoint.name}`, async ({ request }, testInfo) => {
      test.skip(!config.api.enabled, "API target is disabled");

      const url = new URL(endpoint.path, config.api.baseURL).toString();
      const startedAt = performance.now();
      const response = await request.fetch(url, {
        method: endpoint.method,
        headers: expandEnvironment({
          ...(config.api.defaultHeaders || {}),
          ...(endpoint.headers || {}),
        }),
        data: endpoint.body === undefined ? undefined : expandEnvironment(endpoint.body),
      });
      const durationMs = performance.now() - startedAt;
      const responseBody = await response.text();
      const expectedStatuses = endpoint.expectedStatuses || [endpoint.expectedStatus || 200];

      await testInfo.attach(`${endpoint.name}-response.txt`, {
        body: responseBody.slice(0, 100_000),
        contentType: response.headers()["content-type"] || "text/plain",
      });

      expect(expectedStatuses, `Unexpected status ${response.status()} from ${url}`).toContain(response.status());
      if (endpoint.maxDurationMs) {
        expect(durationMs, `${endpoint.name} took ${durationMs.toFixed(1)}ms`).toBeLessThanOrEqual(endpoint.maxDurationMs);
      }
      if (endpoint.expect?.bodyContains) {
        expect(responseBody).toContain(endpoint.expect.bodyContains);
      }
      for (const [header, expected] of Object.entries(endpoint.expect?.headers || {})) {
        expect(response.headers()[header.toLowerCase()]).toContain(expandEnvironment(expected));
      }
      if (endpoint.expect?.json) {
        const json = JSON.parse(responseBody) as unknown;
        for (const [jsonPath, expected] of Object.entries(endpoint.expect.json)) {
          expect(valueAtPath(json, jsonPath), `JSON path ${jsonPath}`).toEqual(expandEnvironment(expected));
        }
      }
    });
  }
});
