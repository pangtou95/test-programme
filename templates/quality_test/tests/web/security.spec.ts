import { expect, test } from "@playwright/test";
import { readQualityConfig, webPages } from "../config";

const config = readQualityConfig();

test.describe("Web Security Headers", () => {
  test("@security returns the configured browser security headers", async ({ request }) => {
    test.skip(!config.web.enabled, "web target is disabled");
    test.skip(!config.web.securityHeaders?.enabled, "security header gate is disabled");

    const response = await request.get(webPages(config)[0]?.path || "/");
    expect(response.status()).toBeLessThan(400);
    const headers = response.headers();
    for (const header of config.web.securityHeaders?.required || []) {
      expect(headers[header.toLowerCase()], `Missing security header: ${header}`).toBeTruthy();
    }
  });
});
